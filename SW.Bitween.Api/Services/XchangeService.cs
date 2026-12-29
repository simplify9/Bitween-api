using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using SW.Bitween.Domain;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using SW.Bitween.Services;
using SW.Bitween.Services.Adapters;
using SW.Bus.RabbitMqExtensions;

namespace SW.Bitween;

public class XchangeService(BitweenOptions BitweenSettings, BitweenDbContext dbContext,
    FilterService filterService,
    ICloudFilesService cloudFiles, IServiceProvider serviceProvider,
    IPublishWithValues publish, ILogger<XchangeService> logger, IInfolinkCache BitweenCache,
    IAdapterInvoker adapterInvoker, NativeAdapterDiscoveryService nativeAdapterDiscovery,
    FileLinks fileLinks, StorageRetention storageRetention, NotificationChannelSender channelSender,
    LegacyEventQueues legacyEventQueues) :
    // IConsume<ApiXchangeCreatedEvent>,
    // IConsume<InternalXchangeCreatedEvent>,
    // IConsume<AggregateXchangeCreatedEvent>,
    // IConsume<ReceivingXchangeCreatedEvent>,
    // IConsume<XchangeResultCreatedEvent>,
    IConsume<SubscriptionUnpausedEvent>,
    IConsumeExtended

{
    public const string ResultQueueSuffix = "-Result";

    public async Task<string> SubmitSubscriptionXchange(int subscriptionId, XchangeFile file,
        string[] references = null, Partner gatewayPartner = null,
        GlobalAdapterValuesSet[] globalAdapterValuesSets = null)
    {
        var subscription = await BitweenCache.SubscriptionByIdAsync(subscriptionId);

        var duplicate = await new DuplicateArrivals(dbContext).CheckAsync(
            await BitweenCache.DocumentByIdAsync(subscription.DocumentId), gatewayPartner?.Id ?? subscription.PartnerId, file);
        if (duplicate?.Drop == true)
        {
            await dbContext.SaveChangesAsync();
            return duplicate.OriginalXchangeId;
        }

        var correlationId = Guid.NewGuid().ToString("N");
        var arrival = RecordArrival(ArrivalKind.ScheduledJob, subscription.Id, subscription.DocumentId,
            gatewayPartner?.Id ?? subscription.PartnerId, file, correlationId);
        var xchange = await CreateXchange(subscription, file, WithDuplicateReference(references, duplicate),
            correlationId, gatewayPartner, globalAdapterValuesSets, arrivalId: arrival.Id);
        await dbContext.SaveChangesAsync();
        return xchange.Id;
    }

    /// <summary>
    /// One item a scheduled job picked up, recorded as one arrival with an exchange for every route it
    /// is taken by, each run as that route's partner. Returns the exchanges it started; for a repeat
    /// the information type drops, the exchange it repeats.
    /// </summary>
    public async Task<IReadOnlyList<string>> SubmitJobItem(int jobId, int documentId,
        IReadOnlyList<(Domain.Gateway.Route Route, Subscription Subscription, Partner Partner)> taking, XchangeFile file)
    {
        // A repeat is one of the item, whichever routes take it: checked once, as the first route's partner.
        var firstPartner = taking.Select(t => t.Partner?.Id).FirstOrDefault(id => id != null);
        var duplicate = await new DuplicateArrivals(dbContext).CheckAsync(
            await BitweenCache.DocumentByIdAsync(documentId), firstPartner, file);
        if (duplicate?.Drop == true)
        {
            await dbContext.SaveChangesAsync();
            return [duplicate.OriginalXchangeId];
        }

        var correlationId = Guid.NewGuid().ToString("N");
        var arrival = RecordArrival(ArrivalKind.ScheduledJob, jobId, documentId, firstPartner, file, correlationId);
        var references = WithDuplicateReference(null, duplicate);
        var started = new List<string>();
        foreach (var (route, subscription, partner) in taking)
        {
            var xchange = await CreateXchange(subscription, file, references, correlationId, partner,
                arrivalId: arrival.Id, routeId: route.Id);
            started.Add(xchange.Id);
        }

        await dbContext.SaveChangesAsync();
        return started;
    }

    /// <summary>An item a scheduled job dropped because no route took it: an arrival with nothing under it.</summary>
    public async Task RecordUnroutedJobItem(int jobId, int documentId, XchangeFile file)
    {
        RecordArrival(ArrivalKind.ScheduledJob, jobId, documentId, null, file, Guid.NewGuid().ToString("N"));
        await dbContext.SaveChangesAsync();
    }

    public async Task SubmitFilterXchange(int documentId, XchangeFile file, string[] references = null,
        string correlationId = null, XchangeSource source = null,
        ArrivalKind arrivalKind = ArrivalKind.InternalBus, int? entryId = null, int? partnerId = null)
    {
        var document = await BitweenCache.DocumentByIdAsync(documentId);
        Xchange xchange;

        // A mirror's rehearsal sends the documents the one before it sent: never a duplicate of those.
        var duplicate = Services.Mirror.MirrorTraffic.IsRehearsal(BitweenSettings, correlationId)
            ? null
            : await new DuplicateArrivals(dbContext).CheckAsync(document, null, file);
        if (duplicate?.Drop == true)
        {
            await dbContext.SaveChangesAsync();
            return;
        }
        references = WithDuplicateReference(references, duplicate);
        var arrival = RecordArrival(arrivalKind, entryId, documentId, partnerId, file, correlationId);

        if (document?.DisregardsUnfilteredMessages ?? false)
        {
            // Never saved: only what the hits below are made from, under the arrival.
            xchange = new Xchange(documentId, null, file, references, SubscriptionType.Internal, correlationId,
                source);
            xchange.JoinArrival(arrival.Id);
            var result = await filterService.Filter(xchange.DocumentId, file,
                Services.Mirror.MirrorTraffic.IsRehearsal(BitweenSettings, correlationId),
                arrivalKind == ArrivalKind.Broker ? entryId : null);
            await CreateXchangesForHits(xchange, result, file);
        }
        else
        {
            xchange = await CreateXchange(document, null, file, references, correlationId, source, arrival.Id);
        }

        await dbContext.SaveChangesAsync();
    }

    /// <summary>
    /// Records what just came in, for the exchanges it leads to to carry. Saved with them, by the
    /// caller's save.
    /// </summary>
    public Arrival RecordArrival(ArrivalKind kind, int? entryId, int documentId, int? partnerId, XchangeFile file,
        string correlationId = null)
    {
        var arrival = new Arrival(kind, entryId, documentId, partnerId, file, correlationId);
        dbContext.Add(arrival);
        return arrival;
    }

    /// <summary>A duplicate let through carries a reference to the exchange it repeats.</summary>
    public static string[] WithDuplicateReference(string[] references, DuplicateVerdict duplicate) =>
        duplicate == null || !duplicate.FitsWith(references) ? references : [.. references ?? [], duplicate.Reference];

    public async Task CreateXchange(Xchange xchange, XchangeFile file, WorkGroup workGroup,
        bool manualRetry = false)
    {
        await EnsureNotAlreadyRetried(xchange.Id);
        if (xchange.DocumentId == Document.AggregationDocumentId) file = WithServedLinks(file);
        var newXchange = new Xchange(xchange, file, workGroup, manualRetry);
        AddInputFile(newXchange, file);
        dbContext.Add(newXchange);
        await AddPromotedProperties(newXchange, file);
        dbContext.Add(new XchangeRetryClaim(xchange.Id, newXchange.Id));
        MarkRetried(xchange);
    }

    public async Task CreateXchange(Subscription subscription, Xchange xchange, XchangeFile file,
        string[] references = null, Dictionary<string, int> groupAttemptCounts = null, bool manualRetry = false)
    {
        await EnsureNotAlreadyRetried(xchange.Id);
        if (xchange.DocumentId == Document.AggregationDocumentId) file = WithServedLinks(file);
        var partnerId = xchange.PartnerId ?? subscription.PartnerId;
        var partner = partnerId.HasValue ? await BitweenCache.PartnerByIdAsync(partnerId.Value) : null;
        var globalAdapterValuesSets = await BitweenCache.ListGlobalAdapterValuesSetsAsync();
        var newXchange = new Xchange(subscription, xchange, file, partner, globalAdapterValuesSets,
            groupAttemptCounts, manualRetry,
            partner is null ? null : await BitweenCache.PartnerMappingAsync(subscription.Id, partner.Id),
            await EveryPartnerFor(subscription));
        AddInputFile(newXchange, file);
        dbContext.Add(newXchange);
        await AddPromotedProperties(newXchange, file);
        dbContext.Add(new XchangeRetryClaim(xchange.Id, newXchange.Id));
        MarkRetried(xchange);
    }

    /// <summary>
    /// Marks the exchange being retried, in the same save as its retry. Bulk retry reads the
    /// original without tracking it, so it is attached first; only the flag is then written.
    /// </summary>
    private void MarkRetried(Xchange original)
    {
        if (dbContext.Entry(original).State == EntityState.Detached)
        {
            var tracked = dbContext.Set<Xchange>().Local.FirstOrDefault(x => x.Id == original.Id);
            if (tracked != null)
            {
                tracked.MarkRetried();
                return;
            }

            dbContext.Attach(original);
        }

        original.MarkRetried();
    }

    private static readonly Regex ExchangeFileKey = new("/[0-9a-f]{32}/(input|output|response)$");

    /// <summary>
    /// A roll-up made before Bitween served its own file links lists storage URLs, which stop opening once
    /// the bucket is private. Retrying one - with its old properties or reset ones - swaps each URL of an
    /// exchange file in Bitween's bucket for a link Bitween serves, so the handler reading it still gets
    /// every file. Anything else is left as it was.
    /// </summary>
    private XchangeFile WithServedLinks(XchangeFile rollUp)
    {
        List<string> urls;
        try
        {
            urls = JsonConvert.DeserializeObject<List<string>>(rollUp.Data);
        }
        catch (JsonException)
        {
            return rollUp;
        }

        // What the storage puts in front of a key differs by provider, so it's read off a URL of its own.
        const string marker = "bitween-key";
        var markerUrl = cloudFiles.GetUrl(marker);
        if (urls == null || !markerUrl.EndsWith(marker, StringComparison.Ordinal)) return rollUp;
        var storageBase = markerUrl[..^marker.Length];

        var swapped = false;
        for (var i = 0; i < urls.Count; i++)
        {
            if (urls[i]?.StartsWith(storageBase, StringComparison.Ordinal) != true) continue;
            var key = Uri.UnescapeDataString(urls[i][storageBase.Length..]);
            if (!ExchangeFileKey.IsMatch(key) || fileLinks.LinkTo(key, forAdapter: true) is not { } link) continue;
            urls[i] = link;
            swapped = true;
        }

        return swapped ? new XchangeFile(JsonConvert.SerializeObject(urls), rollUp.Filename, rollUp.BadData) : rollUp;
    }

    public async Task<Xchange> CreateXchange(Document document, WorkGroup workGroup, XchangeFile file,
        string[] references = null,
        string correlationId = null, XchangeSource source = null, string arrivalId = null)
    {
        var xchange = new Xchange(document.Id, workGroup, file, references, SubscriptionType.Internal, correlationId,
            source);
        xchange.JoinArrival(arrivalId);
        AddInputFile(xchange, file);
        dbContext.Add(xchange);
        await AddPromotedProperties(xchange, file);
        BitweenTelemetry.ExchangesCreated.Add(1, new KeyValuePair<string, object>("kind", "routing"));
        return xchange;
    }

    public async Task<Xchange> CreateXchange(Subscription subscription, XchangeFile file,
        string[] references = null, string correlationId = null, Partner gatewayPartner = null,
        GlobalAdapterValuesSet[] globalAdapterValuesSets = null, XchangeSource source = null, string arrivalId = null,
        int? routeId = null)
    {
        // Callers that have no partner/globals context of their own (scheduled receivers,
        // aggregation, manual "create exchange", plain internal subscription fan-out) leave
        // this null - resolve it here so {{globals.…}} always gets a chance to translate,
        // instead of silently no-op'ing for whichever caller forgot to load it.
        globalAdapterValuesSets ??= await BitweenCache.ListGlobalAdapterValuesSetsAsync();

        // And the same for the partner, for the same reason. Only a caller that learned the
        // partner from somewhere other than the subscription - a bus gateway route, a partner
        // calling an API gateway - has one to hand in; everyone else left it null and the
        // subscription's own partner went unused, so every {{partner.…}} in its adapters was
        // written out literally and the handler ran against the template. This is the value
        // the Xchange is attributed to either way (see PartnerId below), so filling from it
        // adds a resolution that was missing rather than changing whose exchange it is.
        gatewayPartner ??= subscription.PartnerId.HasValue
            ? await BitweenCache.PartnerByIdAsync(subscription.PartnerId.Value)
            : null;

        var xchange = new Xchange(subscription, file, references, correlationId, gatewayPartner,
            globalAdapterValuesSets, source,
            gatewayPartner is null ? null : await BitweenCache.PartnerMappingAsync(subscription.Id, gatewayPartner.Id),
            await EveryPartnerFor(subscription));
        xchange.JoinArrival(arrivalId);
        xchange.FromRoute(routeId);
        AddInputFile(xchange, file);
        dbContext.Add(xchange);
        await AddPromotedProperties(xchange, file);
        BitweenTelemetry.ExchangesCreated.Add(1, new KeyValuePair<string, object>("kind", "subscription"));
        return xchange;
    }

    /// <summary>The partners, for a handler with a <c>{{partners.KEY}}</c> in its properties; null for any other.</summary>
    private async Task<Partner[]> EveryPartnerFor(Subscription subscription) =>
        StartupValuesFiller.NamesEveryPartner(subscription.HandlerProperties?.ToDictionary()) ? await BitweenCache.ListPartnersAsync() : null;

    /// <summary>How much later a paused subscription's due retry is looked at again.</summary>
    public static readonly TimeSpan PausedRetryWait = TimeSpan.FromMinutes(5);

    /// <summary>
    /// Executes a due or manually-triggered <see cref="DelayedRetry"/>: resubmits the original
    /// failed Xchange and removes the DelayedRetry record. Used by both <c>RetryJob</c> (scheduled)
    /// and the <c>DelayedRetries/RunNow</c> endpoint (immediate).
    /// </summary>
    /// <param name="waitWhilePaused">
    /// The scheduled run's: a paused subscription's retry is moved <see cref="PausedRetryWait"/> later
    /// rather than sent, as the pause is there to stop sending. Someone running it by hand means it.
    /// </param>
    /// <returns><c>false</c> if the original Xchange or its Subscription no longer exist (the
    /// DelayedRetry record is removed as an orphan in that case); <c>true</c> on success, or when it waits.</returns>
    public async Task<bool> ExecuteDelayedRetry(DelayedRetry delayedRetry, bool waitWhilePaused = false)
    {
        var xchange = await dbContext.FindAsync<Xchange>(delayedRetry.Id);
        if (xchange == null)
        {
            dbContext.Remove(delayedRetry);
            return false;
        }

        var subscription = await dbContext.Subscriptions()
            .FirstOrDefaultAsync(s => s.Id == xchange.SubscriptionId);
        if (subscription == null)
        {
            // Recorded on the result like the unreadable-input case below, rather than only dropping
            // the schedule: the exchange is still there for someone to look at, so leaving it with no
            // reason means the retry simply stopped happening with nothing to explain it.
            dbContext.Remove(delayedRetry);

            var orphaned = await dbContext.FindAsync<XchangeResult>(xchange.Id);
            orphaned?.SetRetryBlocked(
                "The scheduled retry was dropped: the subscription it belonged to no longer exists.");
            return false;
        }

        if (waitWhilePaused && subscription.PausedOn != null)
        {
            delayedRetry.On = DateTime.UtcNow + PausedRetryWait;
            return true;
        }

        var alreadyRetried = await FindRetryOf(xchange.Id);
        if (alreadyRetried != null)
        {
            // Reached only if a manual retry got in first - the endpoint refuses that while a
            // retry is scheduled, so it takes a race to arrive here. Dropped like the cases below
            // rather than left to throw: an exception here would leave the schedule in place and
            // the job would pick the same impossible retry up again on every pass, forever.
            dbContext.Remove(delayedRetry);

            var retried = await dbContext.FindAsync<XchangeResult>(xchange.Id);
            retried?.SetRetryBlocked(
                $"The scheduled retry was dropped: this exchange had already been retried, as {alreadyRetried}.");
            return false;
        }

        var inputFile = await ReadInputFile(xchange);
        if (inputFile == null)
        {
            // The input is what a retry re-sends, so without it there is nothing to retry with. Handled
            // like a missing subscription - drop the schedule and move on - but recorded on the result
            // as well, because unlike a deleted subscription this needs someone to look into it.
            dbContext.Remove(delayedRetry);

            var result = await dbContext.FindAsync<XchangeResult>(xchange.Id);
            result?.SetRetryBlocked("The scheduled retry was dropped: the input file could not be read.");
            return false;
        }

        await CreateXchange(subscription, xchange, inputFile);
        dbContext.Remove(delayedRetry);
        return true;
    }

    /// <summary>
    /// The original input, or <c>null</c> when it cannot be read - deleted from storage, expired by a
    /// lifecycle rule, or storage itself unavailable.
    /// </summary>
    public async Task<XchangeFile> ReadInputFile(Xchange xchange)
    {
        try
        {
            return new XchangeFile(await GetFile(xchange, XchangeFileType.Input), xchange.InputName);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "The input file of xchange {XchangeId} could not be read.", xchange.Id);
            return null;
        }
    }

    private Task CreateOnHoldXchange(Subscription subscription, XchangeFile file, string[] references = null,
        int? partnerId = null, string correlationId = null, XchangeSource source = null, string arrivalId = null,
        int? routeId = null)
    {
        var xchange = new OnHoldXchange(subscription, file.Data, file.Filename, file.BadData, references,
            partnerId, correlationId, source, arrivalId, routeId);
        dbContext.Add(xchange);
        return Task.CompletedTask;
    }

    /// <summary>
    /// Holds a delivery to the checks of the entry point that started it, then to its route's own
    /// check: its subscription's validator. Throws <see cref="DocumentSchemaException"/> or
    /// <see cref="CheckFailedException"/>, failing the exchange "while checking".
    /// </summary>
    /// <remarks>
    /// An API gateway checked the call at the door, as its caller has it, so its deliveries aren't
    /// checked against the schema or the gateway's rules again - its retries neither: the door let it
    /// in. A routing exchange isn't checked at all: each gateway it reaches checks the deliveries it
    /// starts, so a gateway that switched the schema off isn't overruled. What no route started - by-type
    /// subscriptions, exchanges made by hand, any made before routes were recorded - gets the schema,
    /// as everything did before entry points had checks.
    /// </remarks>
    private async Task EnforceChecks(Xchange xchange, XchangeFile inputFile)
    {
        var document = await BitweenCache.DocumentByIdAsync(xchange.DocumentId);
        if (xchange.SubscriptionId == null) return;
        var entry = xchange.RouteId is { } routeId ? await BitweenCache.RouteEntryAsync(routeId) : null;
        if (entry?.Kind != RouteEntryKind.ApiGateway)
            await EntryCheck.Enforce(filterService, document, inputFile, entry?.Checks ?? EffectiveChecks.SchemaOnly);

        // The route's own check. Only for what a route started: by-type subscriptions never ran theirs.
        // An API gateway's answering route also ran it at the door; it runs again here, so a delivery
        // can never skip it on the strength of what the route is set to now. Read even when the
        // subscription has been switched off since: its queued work still runs its handler.
        if (xchange.RouteId == null) return;
        var subscription = await SubscriptionOf(xchange);
        if (subscription?.ValidatorId == null) return;
        var partner = xchange.PartnerId is { } partnerId ? await BitweenCache.PartnerByIdAsync(partnerId) : null;
        try
        {
            await RunValidator(subscription.ValidatorRef,
                subscription.ValidatorProperties.ToDictionary().Fill(partner, await BitweenCache.ListGlobalAdapterValuesSetsAsync()),
                inputFile);
        }
        catch (SWValidationException ex)
        {
            var said = ex.Validations?.Select(v => string.IsNullOrWhiteSpace(v.Key) ? v.Value : $"{v.Key}: {v.Value}")
                .Where(v => !string.IsNullOrWhiteSpace(v)).ToList();
            throw new CheckFailedException(said is { Count: > 0 } ? said : [ex.Message]);
        }
    }

    /// <summary>
    /// The bus gateway whose broker a routing exchange's message came from, or null for the internal
    /// bus - and for one made before arrivals were recorded, which ran every gateway's routes then.
    /// </summary>
    private async Task<int?> BrokerGatewayOf(Xchange xchange)
    {
        if (xchange.ArrivalId == null) return null;
        var arrival = await dbContext.Set<Arrival>().AsNoTracking().Where(a => a.Id == xchange.ArrivalId)
            .Select(a => new { a.Kind, a.EntryId }).SingleOrDefaultAsync();
        return arrival?.Kind == ArrivalKind.Broker ? arrival.EntryId : null;
    }

    /// <summary>
    /// Runs every Then step of the subscription that just delivered, side by side. Returns the first
    /// exchange started, which the result points at; the others share its arrival.
    /// </summary>
    private async Task<Xchange> RunThenSteps(Xchange xchange, XchangeFile responseFile, XchangeFile inputFile)
    {
        Xchange first = null;
        var steps = await BitweenCache.ListThenStepsAsync(xchange.SubscriptionId!.Value);
        var anyTook = false;
        foreach (var step in steps.Where(s => !s.Fallback))
        {
            // Every step runs; only the first one started is remembered.
            var (took, started) = await HandOn(step, xchange, responseFile, inputFile);
            anyTook |= took;
            first ??= started;
        }

        // The fallback runs only when none of the others' conditions let them take it.
        if (!anyTook && steps.FirstOrDefault(s => s.Fallback) is { } fallback)
            first ??= (await HandOn(fallback, xchange, responseFile, inputFile)).Started;
        return first;
    }

    /// <summary>
    /// Starts what one Then step runs, with the reply or the original file, or holds it while that
    /// subscription is paused. Says whether the step took it - it had something to pass on, to a
    /// subscription that is on, and its condition matched - and the exchange it started, if any.
    /// </summary>
    /// <remarks>
    /// The delivery has already happened by now, so nothing here may throw: the exception would mark
    /// this exchange failed, and its retry would deliver a second time. A target that simply is not
    /// there - a disabled subscription is not in the cache - is skipped the way a disabled bus route's
    /// subscription is, and a condition that can't be read skips its step.
    /// </remarks>
    private async Task<(bool Took, Xchange Started)> HandOn(Domain.Gateway.Route step, Xchange xchange,
        XchangeFile responseFile, XchangeFile inputFile)
    {
        // A reply step has nothing to pass on when the delivery got no reply. The original file is
        // there either way - a file upload that answers nothing still hands it on.
        var file = step.PassOn == ThenPassOn.Original ? inputFile : responseFile;
        if (file == null) return (false, null);

        var target = await BitweenCache.SubscriptionByIdAsync(step.SubscriptionId);
        if (target == null)
        {
            logger.LogWarning(
                "A Then step of xchange {XchangeId} runs subscription {SubscriptionId}, which is not active; skipping.",
                xchange.Id, step.SubscriptionId);
            return (false, null);
        }

        // Legacy targets (Internal, ApiCall) keep what they have always had: every response, run
        // as their own partner. A response subscription is shared by everything that feeds it, so
        // it runs as the partner of the one that did, and only on a bad response if it says so. It
        // also reads what it uses out of the input of the exchange that delivered, as source values.
        var isResponseType = target.Type == SubscriptionType.Response;
        if (isResponseType && responseFile?.BadData == true && !target.RunOnBadResponses)
            return (false, null);

        if (step.MatchExpression != null)
        {
            try
            {
                if (!await filterService.Matches(target.DocumentId, file, step.MatchExpression)) return (false, null);
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex,
                    "The condition of a Then step of xchange {XchangeId} couldn't be read from what it passes on; skipping it.",
                    xchange.Id);
                return (false, null);
            }
        }

        var partnerId = step.PartnerId ?? (isResponseType ? xchange.PartnerId : null);
        var source = isResponseType
            ? new XchangeSource(xchange.Id, SourceDocument.Read(inputFile.Data, SourceDocument.PathsUsedBy(target)))
            : null;

        if (target.PausedOn != null && !Services.Mirror.MirrorTraffic.IsRehearsal(BitweenSettings, xchange.CorrelationId))
        {
            await CreateOnHoldXchange(target, file, null, partnerId, xchange.CorrelationId, source,
                xchange.ArrivalId, step.Id);
            return (true, null);
        }

        var partner = partnerId.HasValue ? await BitweenCache.PartnerByIdAsync(partnerId.Value) : null;
        return (true, await CreateXchange(target, file, null, xchange.CorrelationId, partner, source: source,
            arrivalId: xchange.ArrivalId, routeId: step.Id));
    }


    /// <summary>
    /// Publishes a delivery's response under its message name, with this exchange's id beside the
    /// body, for a bus gateway route picking it up to read this exchange's input by.
    /// </summary>
    /// <remarks>
    /// Beside the body, not in it: any other reader of the message gets exactly the body it always
    /// did. Only the id, so what travels stays the same size however much a route reads.
    /// </remarks>
    /// <summary>
    /// Queues the response in the outbox, saved with the result. It used to be published before the
    /// result was saved, so a save that then failed had already sent it - and the redelivery that
    /// followed sent it again.
    /// </summary>
    private Task PublishResponse(Xchange xchange, XchangeFile responseFile)
    {
        var values = new Dictionary<string, string> { [StartupValuesFiller.SourceXchangeBusValue] = xchange.Id };
        // The bus starts a correlation of its own; a mirror's rehearsal follows its traffic across it.
        if (Services.Mirror.MirrorTraffic.IsRehearsal(BitweenSettings, xchange.CorrelationId))
            values[Services.Mirror.MirrorTraffic.BusValue] = xchange.CorrelationId;
        dbContext.Add(new OutboxMessage(xchange.ResponseMessageTypeName, responseFile.Data, values));
        return Task.CompletedTask;
    }

    /// <summary>
    /// Fails a response or bus gateway subscription's exchange whose handler still has a
    /// <c>{{source.…}}</c> token in it.
    /// </summary>
    /// <remarks>
    /// The tokens are filled when the exchange is created, so one left over means the value wasn't
    /// there, and running on would hand the partner the token's text instead. Other types are never
    /// given source values and are left alone - a template there may be reading a document field
    /// that happens to be called "source".
    /// </remarks>
    private async Task EnsureSourceValuesFilled(Xchange xchange)
    {
        var unfilled = StartupValuesFiller.SourcePathsIn(xchange.HandlerProperties?.Values).ToList();
        if (unfilled.Count == 0) return;

        var subscription = await BitweenCache.SubscriptionByIdAsync(xchange.SubscriptionId!.Value);
        if (subscription?.Type is not (SubscriptionType.Response or SubscriptionType.BusGateway)) return;

        if (xchange.SourceXchangeId == null)
            throw new BitweenException(
                $"The handler uses source values ({string.Join(", ", unfilled)}), but this exchange has no " +
                "original document to read them from: " +
                (subscription.Type == SubscriptionType.BusGateway
                    ? "its message wasn't published as a Bitween delivery's response."
                    : "it wasn't started by a delivery's response."));

        if (xchange.SourceValues == null)
            throw new BitweenException(
                $"The handler uses source values ({string.Join(", ", unfilled)}), but the original document, " +
                $"the input of exchange {xchange.SourceXchangeId}, couldn't be read: that exchange isn't in this " +
                "Bitween, or its file is gone.");

        throw new BitweenException(
            $"The handler can't be filled in: the original document, the input of exchange {xchange.SourceXchangeId}, " +
            $"has no value at {string.Join(", ", unfilled.Select(p => $"'{p}'"))}.");
    }

    /// <summary>
    /// Collects the partner and global values for a mapper that takes them as context.
    /// </summary>
    /// <remarks>
    /// <para>
    /// The same values the enrichment below writes into the payload, gathered into their own object
    /// instead. That is what lets a document which is not JSON be mapped, and it means a document
    /// carrying a real <c>__partner__</c> field keeps it.
    /// </para>
    /// <para>
    /// Global values come from the cache, not a fresh query. The enrichment path reads them with
    /// <c>dbContext.Set&lt;GlobalAdapterValuesSet&gt;()</c> on every exchange while the rest of this
    /// service goes through <c>BitweenCache</c>; that is left alone rather than corrected, because
    /// changing when existing subscriptions see an edited value is not this change's business.
    /// </para>
    /// </remarks>
    private async Task<string> BuildMappingContextJson(Xchange xchange)
    {
        var factory = serviceProvider.GetRequiredService<MappingContextFactory>();
        return JsonConvert.SerializeObject(await factory.Build(xchange.PartnerId, xchange.Id, xchange.SourceValues));
    }

    private async Task<XchangeFile> RunMapper(Xchange xchange, XchangeFile xchangeFile)
    {
        if (xchange.MapperId == null) return xchangeFile;

        // A mapper that takes its context separately gets the payload exactly as it arrived. Anything
        // else keeps the enrichment below, unchanged - every template already written reads
        // __partner__ out of the payload, so this is load-bearing behaviour, not an implementation
        // detail. A payload that is not JSON goes to the mapper as it arrived.
        string mappingContextJson = null;

        if (nativeAdapterDiscovery.MapperReceivesOwnContext(xchange.MapperId))
        {
            mappingContextJson = await BuildMappingContextJson(xchange);
        }
        else
        {
            // Inject __partner__ adapter properties into the input JSON so Scriban templates
            // can reference them as {{ __partner__?.propkey }}
            // Only applies when the data is a JSON object; skip enrichment for anything else
            // (e.g. a receiver returning a JSON-encoded string, or XML).
            var jObjEnriched = MapperEnrichment.Read(xchangeFile, out var shared);

            if (jObjEnriched != null)
            {
                var partner = xchange.PartnerId.HasValue
                    ? await BitweenCache.PartnerByIdAsync(xchange.PartnerId.Value)
                    : null;

                // Inject __globals__ - all global adapter values sets
                // so templates can use {{ __globals__?.setId?.key }}
                // From the cache, which every change to a set revokes: this ran a query per exchange.
                var globalSets = await BitweenCache.ListGlobalAdapterValuesSetsAsync();

                var enriched = MapperEnrichment.Enrich(jObjEnriched, shared, partner?.AdapterProperties, globalSets);
                if (enriched != null)
                    xchangeFile = new XchangeFile(enriched, xchangeFile.Filename);
            }
        }

        var mapperProperties = xchange.MapperProperties.ToDictionary();
        mapperProperties["xchangeid"] = xchange.Id;

        if (mappingContextJson != null)
            mapperProperties[NativeAdapters.Mapper.NativeMapper.ContextKey] = mappingContextJson;

        // Check if it's a native adapter
        // No branching on the adapter's kind: the invoker decides which of the three runtimes
        // owns this id - in-process, spawned, or a rented resident instance - and the pipeline
        // only says what it wants run.
        using (BitweenTelemetry.Stage("mapper"))
            xchangeFile = await adapterInvoker.InvokeAsync<XchangeFile>(
                xchange.MapperId, AdapterRole.Mapper, nameof(IInfolinkHandler.Handle), xchangeFile,
                mapperProperties, xchange.CorrelationId ?? xchange.Id);

        if (xchangeFile is null)
            throw new BitweenException(
                $"Unexpected null return value after running mapping for exchange id: {xchange.Id}, adapter id: {xchange.MapperId}");
        // Written while the handler runs; the result's save waits for it.
        WriteBeforeSave(xchange, XchangeFileType.Output, xchangeFile);
        return xchangeFile;
    }

    public async Task RunValidator(string validatorId, IDictionary<string, string> properties,
        XchangeFile xchangeFile)
    {
        if (validatorId == null) return;

        var result = await adapterInvoker.InvokeAsync<InfolinkValidatorResult>(
            validatorId, AdapterRole.Validator, nameof(IInfolinkValidator.Validate),
            xchangeFile, properties);

        if (!result.Success)
            throw new SWValidationException(result.Validations);
    }

    private async Task<XchangeFile> RunHandler(Xchange xchange, XchangeFile xchangeFile)
    {
        if (xchange.HandlerId == null) return null;

        var handlerProperties = xchange.HandlerProperties.ToDictionary();
        handlerProperties["xchangeid"] = xchange.Id;

        using (BitweenTelemetry.Stage("handler"))
            xchangeFile = await adapterInvoker.InvokeAsync<XchangeFile>(
                xchange.HandlerId, AdapterRole.Handler, nameof(IInfolinkHandler.Handle), xchangeFile,
                handlerProperties, xchange.CorrelationId ?? xchange.Id);

        // Written while the result is prepared; its save waits for it.
        if (xchangeFile != null)
            WriteBeforeSave(xchange, XchangeFileType.Response, xchangeFile);
        return xchangeFile;
    }

    // private T InstantiateNativeAdapter<T>(string adapterId, IDictionary<string, string> properties)
    // {
    //     var adapterInfo = nativeAdapterDiscovery.GetNativeAdapterInfo(adapterId);
    //     if (adapterInfo == null)
    //         throw new BitweenException($"Native adapter not found: {adapterId}");
    //
    //     // Get the constructor that takes a parameter
    //     var constructor = adapterInfo.Type.GetConstructors()
    //         .FirstOrDefault(c => c.GetParameters().Length > 0);
    //
    //     if (constructor == null)
    //         throw new BitweenException(
    //             $"Native adapter {adapterId} must have a constructor that accepts an input model");
    //
    //     // Get the input parameter type
    //     var inputParameter = constructor.GetParameters().First();
    //     var inputType = inputParameter.ParameterType;
    //
    //     // Create an instance of the input model by mapping properties
    //     var inputInstance = Activator.CreateInstance(inputType);
    //
    //     // Map dictionary properties to the input model
    //     foreach (var prop in inputType.GetProperties())
    //     {
    //         // Case-insensitive property lookup
    //         var propEntry = properties.FirstOrDefault(p =>
    //             string.Equals(p.Key, prop.Name, StringComparison.OrdinalIgnoreCase));
    //
    //         if (!string.IsNullOrEmpty(propEntry.Key))
    //         {
    //             var value = propEntry.Value;
    //             try
    //             {
    //                 var convertedValue = Convert.ChangeType(value,
    //                     Nullable.GetUnderlyingType(prop.PropertyType) ?? prop.PropertyType);
    //                 prop.SetValue(inputInstance, convertedValue);
    //             }
    //             catch
    //             {
    //                 // If conversion fails, set string value directly
    //                 if (prop.PropertyType == typeof(string))
    //                     prop.SetValue(inputInstance, value);
    //             }
    //         }
    //     }
    //
    //     // Instantiate the adapter with the input model
    //     var adapter = Activator.CreateInstance(adapterInfo.Type, inputInstance);
    //
    //     return (T)adapter;
    // }

    /// <summary>
    /// Writes a new exchange's input under the document prefix in force now, and records that prefix on
    /// the exchange so its later files go next to it and a change of prefix never loses track of them.
    /// </summary>
    /// <remarks>
    /// The write runs beside the rest of the creation - promoted properties, the caller's own checks -
    /// and the save waits for it (see <see cref="XchangeHandoff"/>), so no caller can save the exchange
    /// without its input.
    /// </remarks>
    private void AddInputFile(Xchange xchange, XchangeFile file)
    {
        xchange.StoreFilesUnder(BitweenSettings.DocumentPrefix);
        WriteBeforeSave(xchange, XchangeFileType.Input, file);
        // A small input also travels with the created message, so the worker needn't read it back.
        if (FitsInMessage(file.Data)) dbContext.Handoff.Carry(xchange.Id, file.Data);
    }

    /// <summary>Whether a payload is small enough to travel in a bus message: <c>Bitween:MessagePayloadMaxBytes</c>.</summary>
    private bool FitsInMessage(string data) =>
        data != null && BitweenSettings.MessagePayloadMaxBytes > 0 && data.Length <= BitweenSettings.MessagePayloadMaxBytes &&
        System.Text.Encoding.UTF8.GetByteCount(data) <= BitweenSettings.MessagePayloadMaxBytes;

    /// <summary>Starts writing an exchange file, for the next save to wait for.</summary>
    private void WriteBeforeSave(Xchange xchange, XchangeFileType type, XchangeFile file) =>
        dbContext.Handoff.Writing(xchange.Id, type, AddFile(xchange, type, file));

    /// <summary>
    /// Reads a new exchange's promoted properties out of its input while it is still in hand, and
    /// adds them to go in the same insert batch as the exchange.
    /// </summary>
    /// <remarks>
    /// They used to be read by the worker, which then made an insert of its own for them, and read
    /// the payload once more to do it. A few paths out of a document already parsed for the mapper
    /// cost about a millisecond here. A payload they can't be read from stores nothing, and the
    /// worker reads it as it always did, so it fails there the way it always has.
    /// </remarks>
    private async Task AddPromotedProperties(Xchange xchange, XchangeFile file)
    {
        FilterResult result;
        try
        {
            using (BitweenTelemetry.Stage("filter"))
                result = await filterService.Filter(xchange.DocumentId, file);
        }
        catch (Exception ex)
        {
            logger.LogDebug(ex, "Promoted properties of xchange {XchangeId} couldn't be read at creation.", xchange.Id);
            return;
        }

        AddPromotedProperties(xchange, result);
    }

    private void AddPromotedProperties(Xchange xchange, FilterResult result)
    {
        // Stored cut, so worth a line saying so: whoever set up the path most likely meant a
        // short value and picked up a notes field or a whole object instead.
        foreach (var (key, value) in result.Properties)
            if (value?.Length > XchangePromotedProperties.MaxValueLength)
                logger.LogWarning(
                    "Promoted property {Key} of xchange {XchangeId} is {Length} characters long; it is stored cut to {MaxLength}.",
                    key, xchange.Id, value.Length, XchangePromotedProperties.MaxValueLength);
        dbContext.Add(new XchangePromotedProperties(xchange.Id, result));
    }

    private async Task AddFile(Xchange xchange, XchangeFileType type, XchangeFile file)
    {
        var key = FileKey(xchange, type);
        using var stage = BitweenTelemetry.Stage("storage.write");
        try
        {
            // Always private. Readers without a Bitween login get a sealed link from FileLinks instead
            // of a storage URL, which only ever opened because the file was public.
            await cloudFiles.WriteTextAsync(file.Data, new WriteFileSettings { Key = key });
            logger.LogDebug("Wrote the {FileType} file of xchange {XchangeId} to {Key}.", type, xchange.Id, key);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Could not write the {FileType} file of xchange {XchangeId} to {Key}.",
                type, xchange.Id, key);
            throw;
        }
    }

    /// <summary>
    /// The prefix an exchange's files were written under: the one it recorded, or for an exchange from
    /// before exchanges recorded one, the prefix in force back then.
    /// </summary>
    public string FilesPrefixOf(string recordedPrefix) =>
        recordedPrefix ?? BitweenSettings.LegacyDocumentPrefix ?? BitweenSettings.DocumentPrefix;

    public string FileKey(Xchange xchange, XchangeFileType type) => FileKey(xchange.Id, xchange.FilesPrefix, type);

    public string FileKey(string xchangeId, string recordedPrefix, XchangeFileType type) =>
        $"{FilesPrefixOf(recordedPrefix)}/{xchangeId}/{type.ToString().ToLower()}";

    /// <summary>The key of a file the exchange has, or <c>null</c> when it has none: an empty size means it was never written.</summary>
    public string FileKey(string xchangeId, string recordedPrefix, int? fileSize, XchangeFileType type) =>
        fileSize is null or 0 ? null : FileKey(xchangeId, recordedPrefix, type);

    /// <summary>
    /// A link to an exchange file for a reader without a login (see <see cref="FileLinks"/>). Falls back to
    /// the storage URL when there's no address to build a link on, which only opens a file written while
    /// exchange files were still public.
    /// </summary>
    public string FileUrl(string xchangeId, string recordedPrefix, XchangeFileType type)
    {
        var key = FileKey(xchangeId, recordedPrefix, type);
        return fileLinks.LinkTo(key) ?? cloudFiles.GetUrl(key);
    }

    /// <summary><see cref="FileUrl(string,string,XchangeFileType)"/> for a file the exchange has, <c>null</c> for one it doesn't.</summary>
    public string FileUrl(string xchangeId, string recordedPrefix, int? fileSize, XchangeFileType type) =>
        fileSize is null or 0 ? null : FileUrl(xchangeId, recordedPrefix, type);

    /// <summary>
    /// A link to an exchange file for an adapter Bitween runs, such as an aggregation's handler: built on
    /// <see cref="FileLinks.AdapterBaseUrl"/>, never on the address of whoever made a request. Throws rather
    /// than fall back to the storage URL, which doesn't open now that exchange files are private.
    /// </summary>
    public string AdapterFileUrl(string xchangeId, string recordedPrefix, XchangeFileType type) =>
        fileLinks.LinkTo(FileKey(xchangeId, recordedPrefix, type), forAdapter: true)
        ?? throw new BitweenException("Bitween has no address to build links to exchange files on.");

    /// <summary>
    /// The exchange a storage key belongs to, and which of its files it is - <c>null</c> when the key
    /// isn't exactly where one of an exchange's files lives. How a request naming a raw key is held to
    /// exchange files and nothing else in the bucket.
    /// </summary>
    public async Task<(Xchange Xchange, XchangeFileType Type)?> FindFileOwner(string key)
    {
        var parts = key?.Split('/');
        if (parts is not { Length: >= 3 } || !Enum.TryParse<XchangeFileType>(parts[^1], true, out var type))
            return null;

        var id = parts[^2];
        var xchange = await dbContext.Set<Xchange>().AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
        return xchange != null && FileKey(xchange, type) == key ? (xchange, type) : null;
    }

    public async Task<string> GetFile(string xchangeId, XchangeFileType type) =>
        await GetFile(await dbContext.FindAsync<Xchange>(xchangeId)
                      ?? throw new BitweenException($"Xchange '{xchangeId}' not found."), type);

    /// <summary>Reads one of an exchange's files whole; see <see cref="OpenFile"/>.</summary>
    public async Task<string> GetFile(Xchange xchange, XchangeFileType type)
    {
        await using var cloudStream = await OpenFile(xchange, type);
        using var reader = new StreamReader(cloudStream);
        return await reader.ReadToEndAsync();
    }

    /// <summary>
    /// Opens one of an exchange's files to read. A file that isn't there any more is reported as such -
    /// deleted by the bucket's retention rule when one covers it and the exchange is old enough, or else
    /// missing - rather than as the storage provider's own error.
    /// </summary>
    public async Task<Stream> OpenFile(Xchange xchange, XchangeFileType type)
    {
        var key = FileKey(xchange, type);
        try
        {
            return await cloudFiles.OpenReadAsync(key);
        }
        catch (Exception ex) when (StorageErrors.IsNotFound(ex))
        {
            var rules = await storageRetention.GetAsync();
            var rule = rules.RuleFor(key);
            if (rule != null && (DateTime.UtcNow - xchange.StartedOn).TotalDays >= rule.Days)
            {
                logger.LogInformation("The {FileType} file of xchange {XchangeId} was deleted by the retention rule for {Prefix}.",
                    type, xchange.Id, rule.Prefix);
                throw new SWValidationException("FILE_EXPIRED",
                    $"This file was deleted by the storage retention policy: files under {rule.Prefix} are kept " +
                    $"{rule.Days} days, and this exchange started on {xchange.StartedOn:yyyy-MM-dd}.");
            }

            var removal = await dbContext.Set<OperatorAction>().AsNoTracking()
                .Where(a => a.Action == OperatorAction.RemoveFiles && a.Target == xchange.Id)
                .OrderByDescending(a => a.OccurredOn)
                .Select(a => (DateTime?)a.OccurredOn)
                .FirstOrDefaultAsync();
            if (removal != null)
                throw new SWValidationException("FILE_REMOVED",
                    $"This file was deleted on request on {removal:yyyy-MM-dd HH:mm} UTC, ahead of storage's own " +
                    "retention (xchanges/removefiles; the audit trail says who asked).");

            logger.LogError(ex, "The {FileType} file of xchange {XchangeId} is missing from {Key}.", type, xchange.Id, key);
            throw new SWValidationException("FILE_MISSING", rules.Problem == null
                ? "This file isn't in storage. No retention rule explains it, so it was removed some other way."
                : "This file isn't in storage. The bucket's deletion rules couldn't be read, so whether one removed it can't be told.");
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Could not read the {FileType} file of xchange {XchangeId} from {Key}.",
                type, xchange.Id, key);
            throw;
        }
    }

    private async Task Process(XchangeMessage message)
    {
        Xchange responseXchange = null;
        XchangeFile outputFile = null;
        XchangeFile responseFile = null;
        // Files of a delivery that could not be stored, so a save that then fails doesn't name them.
        IReadOnlyCollection<XchangeFileType> notStored = [];
        WorkGroup workGroup = null;
        var commands = Services.Metrics.DbCommandTally.Open("process");
        // The exchange and whether it has a result, in one query: they were two.
        var loaded = await dbContext.Set<Xchange>()
            .Where(x => x.Id == message.Id)
            .Select(x => new
            {
                Xchange = x,
                HasResult = dbContext.Set<XchangeResult>().Any(r => r.Id == x.Id),
                HasPromoted = dbContext.Set<XchangePromotedProperties>().Any(p => p.Id == x.Id),
            })
            .FirstOrDefaultAsync();
        var xchange = loaded?.Xchange;

        if (xchange == null) throw new BitweenException($"Xchange '{message.Id}' not found.");

        // A message is delivered at least once - after a crash between commit and ack, or when the
        // outbox publishes one whose first publish did go through. An exchange that already has a
        // result has been processed; running it again would deliver it to the partner twice.
        if (loaded.HasResult)
        {
            logger.LogInformation("Xchange {XchangeId} already has a result; ignoring a repeat delivery of it.", xchange.Id);
            return;
        }

        using var activity = BitweenTelemetry.ActivitySource.StartActivity("exchange.process");
        activity?.SetTag("bitween.exchange.id", xchange.Id);
        activity?.SetTag("bitween.document.id", xchange.DocumentId);
        activity?.SetTag("bitween.subscription.id", xchange.SubscriptionId);
        commands.AttributeTo(xchange.StartedOn, xchange.SubscriptionId, xchange.PartnerId);
        // From creation to being picked up here: the queue, and the commit and publish before it.
        BitweenTelemetry.StageDuration.Record(Math.Max(0, (DateTime.UtcNow - xchange.StartedOn).TotalSeconds),
            new KeyValuePair<string, object>("stage", "pickup"));
        var clock = System.Diagnostics.Stopwatch.StartNew();
        var outcome = "error";
        // For the metrics: which adapter a failure came from, and the failure itself.
        var failedAt = SW.Bitween.Services.Metrics.FailedAt.Elsewhere;
        Exception failure = null;

        try
        {
            var inputFile = InputFrom(message, xchange);
            if (inputFile == null)
                using (BitweenTelemetry.Stage("storage.read"))
                    inputFile = InputFile(await GetFile(xchange, XchangeFileType.Input), xchange.InputName);
            // Whatever way it arrived - bus, receiver, response - input that doesn't match its
            // type's schema fails here, with what is wrong, before anything acts on it.
            // Promoted properties are read when the exchange is created now. Filtered here only for
            // what still needs it: a routing exchange's hits, and the promoted properties of an
            // exchange created by a version that didn't read them, or from a payload they couldn't
            // be read out of then - which fails here, as it always did.
            FilterResult result = null;
            using (BitweenTelemetry.Stage("filter"))
            {
                failedAt = SW.Bitween.Services.Metrics.FailedAt.Checks;
                await EnforceChecks(xchange, inputFile);
                failedAt = SW.Bitween.Services.Metrics.FailedAt.Elsewhere;
                if (!loaded.HasPromoted || xchange.SubscriptionId == null)
                    result = await filterService.Filter(xchange.DocumentId, inputFile,
                        Services.Mirror.MirrorTraffic.IsRehearsal(BitweenSettings, xchange.CorrelationId),
                        xchange.SubscriptionId == null ? await BrokerGatewayOf(xchange) : null);
            }

            if (!loaded.HasPromoted) AddPromotedProperties(xchange, result);

            if (xchange.SubscriptionId != null)
            {
                workGroup = await BitweenCache.WorkGroupBySubscriptionIdAsync(xchange.SubscriptionId.Value);
                await EnsureSourceValuesFilled(xchange);
                if (xchange.MapperId == null)
                {
                    failedAt = SW.Bitween.Services.Metrics.FailedAt.Handler;
                    responseFile = await RunHandler(xchange, inputFile);
                }
                else
                {
                    failedAt = SW.Bitween.Services.Metrics.FailedAt.Mapper;
                    outputFile = await RunMapper(xchange, inputFile);
                    failedAt = SW.Bitween.Services.Metrics.FailedAt.Handler;
                    responseFile = await RunHandler(xchange, outputFile);
                }
                failedAt = SW.Bitween.Services.Metrics.FailedAt.Elsewhere;

                responseXchange = await RunThenSteps(xchange, responseFile, inputFile);

                if (!string.IsNullOrWhiteSpace(xchange.ResponseMessageTypeName) && responseFile != null &&
                    !responseFile.BadData)
                {
                    await PublishResponse(xchange, responseFile);
                }
            }
            else if (xchange.SubscriptionId == null)
            {
                await CreateXchangesForHits(xchange, result, inputFile);
            }

            var xchangeResult = new XchangeResult(xchange.Id, workGroup, outputFile, responseFile,
                responseXchange?.Id);
            await StampAsync(xchangeResult, xchange);
            xchangeResult.SetSubscription(xchange.SubscriptionId);
            // A bad response still means the target answered: the run of failures is over. Written on
            // the result, which is being inserted anyway, rather than on the subscription row.
            if (xchange.SubscriptionId != null) xchangeResult.SetConsecutiveFailures(0);
            dbContext.Add(xchangeResult);
            RecordOutcome(xchange, xchangeResult);
            if (responseFile?.BadData == true)
                await TrySchedulingWithoutLosingTheResult(xchange, XchangeResultType.BadResult, responseFile.Data,
                    xchangeResult);
            else
                await TryClearingRetryBudgetAfterSuccess(xchange);
            await KeepResultEventOnlyIfHeard(xchange, xchangeResult);
            // Waited for last, so the writes overlap everything above.
            if (xchange.HandlerId != null) notStored = await RecordFilesNotStored(xchange, xchangeResult);
            using (BitweenTelemetry.Stage("save"))
                await dbContext.SaveChangesAsync();
            await AnnounceResult(message, xchangeResult, responseFile);
            outcome = responseFile?.BadData == true ? "bad_response" : "success";
        }
        catch (Exception ex)
        {
            activity?.SetStatus(System.Diagnostics.ActivityStatusCode.Error, ex.GetType().Name);
            // The files still being written are waited for here, so the failure names only those that
            // made it. A write that failed leaves its exchange out of this save, as a failed save does.
            var unwritten = await dbContext.Handoff.SettleAsync();
            if (unwritten.Contains((xchange.Id, XchangeFileType.Output)) || notStored.Contains(XchangeFileType.Output)) outputFile = null;
            if (unwritten.Contains((xchange.Id, XchangeFileType.Response)) || notStored.Contains(XchangeFileType.Response)) responseFile = null;
            DiscardUnsavedOutcome(xchange.Id, saveFailed: ex is DbUpdateException || unwritten.Count > 0);
            failure = ex;
            var xchangeResult = new XchangeResult(xchange.Id, workGroup, outputFile, responseFile,
                responseXchange?.Id, ex.ToString());
            await StampAsync(xchangeResult, xchange);
            xchangeResult.SetSubscription(xchange.SubscriptionId);
            await CountFailure(xchange, xchangeResult);
            dbContext.Add(xchangeResult);
            // Overrides what the success path set, when it was its save that failed: the exchange
            // stays tracked through DiscardUnsavedOutcome.
            RecordOutcome(xchange, xchangeResult);
            await TrySchedulingWithoutLosingTheResult(xchange, XchangeResultType.Error, ex.ToString(), xchangeResult);
            // One line per failed exchange: a handler failure left nothing in the log, so a delivery that
            // never arrived could only be traced in the database.
            logger.LogWarning("Exchange {XchangeId} of subscription {SubscriptionId} failed: {Error}{RetryNote}",
                xchange.Id, xchange.SubscriptionId, ex.GetBaseException().Message,
                xchangeResult.RetryBlockedReason is { } blocked ? $" Not retried: {blocked}" : "");
            await KeepResultEventOnlyIfHeard(xchange, xchangeResult);
            await dbContext.SaveChangesAsync();
            await AnnounceResult(message, xchangeResult, responseFile);
            await TrackDeliveryHealth(xchange, xchangeResult, ex.ToString());
        }
        finally
        {
            var outcomeTag = new KeyValuePair<string, object>("outcome", outcome);
            BitweenTelemetry.ExchangesProcessed.Add(1, outcomeTag);
            BitweenTelemetry.ProcessingDuration.Record(clock.Elapsed.TotalSeconds, outcomeTag);
            activity?.SetTag("bitween.outcome", outcome);
            serviceProvider.GetService<SW.Bitween.Services.Metrics.MetricsRecorder>()?.Exchange(
                xchange.StartedOn, xchange.SubscriptionId, xchange.PartnerId,
                outcome switch
                {
                    "success" => SW.Bitween.Services.Metrics.ExchangeOutcome.Succeeded,
                    "bad_response" => SW.Bitween.Services.Metrics.ExchangeOutcome.BadResponse,
                    _ => SW.Bitween.Services.Metrics.ExchangeOutcome.Failed,
                },
                failedAt, xchange.RetryFor != null, xchange.ManualRetry,
                (long)(DateTime.UtcNow - xchange.StartedOn).TotalMilliseconds,
                xchange.InputSize, (outputFile?.Data.Length ?? 0) + (responseFile?.Data.Length ?? 0),
                failure?.Message);
            commands.Record(serviceProvider.GetService<SW.Bitween.Services.Metrics.MetricsRecorder>());
        }
    }

    /// <summary>
    /// Waits for the output and response writes of an exchange whose handler has delivered, and
    /// records each that failed as a missing file with a warning on the result, which stays a success.
    /// Returns the files that failed.
    /// </summary>
    /// <remarks>
    /// The delivery is the fact that matters: the partner has the document. Failing the result for a
    /// file Bitween couldn't keep would have its retry deliver the same document a second time. The
    /// other writes of this unit of work, such as the input of an exchange the response starts, are
    /// still waited for by the save, which they fail as before.
    /// </remarks>
    private async Task<IReadOnlyCollection<XchangeFileType>> RecordFilesNotStored(Xchange xchange, XchangeResult result)
    {
        var failed = await dbContext.Handoff.SettleAsync(xchange.Id, XchangeFileType.Output, XchangeFileType.Response);
        foreach (var (type, ex) in failed.OrderBy(f => f.Key))
        {
            var reason = ex.GetBaseException().Message;
            result.FileNotStored(type, reason);
            logger.LogWarning(
                "Xchange {XchangeId} was delivered, but its {FileType} file could not be stored at {Key}: {Reason} " +
                "The result is saved as successful without the file, and nothing is retried.",
                xchange.Id, type, FileKey(xchange, type), reason);
        }

        return failed.Keys.ToList();
    }

    /// <summary>
    /// Tells the synchronous call waiting for this result, if one is, that it is saved: by ringing the
    /// bell when the call is on this node, by a broadcast to every node otherwise. Never throws: the
    /// result is saved, and a call that isn't told finds it by its backstop poll. The response goes
    /// with it, so the answer reads nothing: on this node always, in a broadcast under the size cap.
    /// </summary>
    private async Task AnnounceResult(XchangeMessage message, XchangeResult result, XchangeFile responseFile)
    {
        if (message.AwaitedOn == null) return;
        try
        {
            var ready = XchangeResultReady.From(result, message.AwaitedOn);
            // The handler's response, stored or not: a failed exchange's response whose write failed
            // is dropped before it gets here, and a delivered one whose file couldn't be stored is
            // still the partner's answer. An empty one is no response.
            var response = responseFile?.Data is { Length: > 0 } data ? data : null;
            var signals = serviceProvider.GetService<ResultSignals>();
            if (signals?.Node == message.AwaitedOn)
            {
                ready.Response = response;
                signals.Complete(ready);
                return;
            }

            if (FitsInMessage(response)) ready.Response = response;
            if (serviceProvider.GetService<IBroadcast>() is { } broadcast)
                await broadcast.Broadcast(ready);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Couldn't tell the call waiting on {Node} that xchange {XchangeId} has a result; it finds it by its backstop poll.",
                message.AwaitedOn, message.Id);
        }
    }

    /// <summary>
    /// The input the created message carried, or null when it carried none and storage is read: a
    /// message published again by the outbox dispatcher, an input over the size cap, or a message
    /// from a version that didn't send it.
    /// </summary>
    /// <remarks>
    /// Taken only when it hashes to what the exchange recorded at creation, so the copy on the bus can
    /// never be used where it differs from the file in storage.
    /// </remarks>
    private XchangeFile InputFrom(XchangeMessage message, Xchange xchange)
    {
        if (message.Input == null) return null;
        var carried = InputFile(message.Input, xchange.InputName);
        if (xchange.InputHash == null || carried.Hash == xchange.InputHash) return carried;

        logger.LogWarning("The input carried by the message of xchange {XchangeId} doesn't match its hash; reading storage.", xchange.Id);
        return null;
    }

    /// <summary>
    /// The input as the worker hands it from step to step: carrying its parsed trees, so the schema
    /// check, the filter, the enrichment and the built-in mappers parse it once per parse profile
    /// rather than once each, unless <c>Bitween:SharedPayloadParse</c> is off.
    /// </summary>
    private XchangeFile InputFile(string data, string name) =>
        BitweenSettings.SharedPayloadParse ? new NativeAdapters.ParsedXchangeFile(data, name) : new XchangeFile(data, name);

    /// <summary>
    /// Writes on the result which node ran it, which adapter versions ran, and how long it took from
    /// arriving. Never fails the exchange: a version that can't be read is left out.
    /// </summary>
    async Task StampAsync(XchangeResult result, Xchange xchange)
    {
        string mapperVersion = null, handlerVersion = null;
        try
        {
            var catalog = serviceProvider.GetService<Services.Adapters.AdapterCatalog>();
            if (catalog != null)
            {
                mapperVersion = await RunVersionAsync(catalog, xchange.MapperId);
                handlerVersion = await RunVersionAsync(catalog, xchange.HandlerId);
            }
        }
        catch
        {
            // The versions are a convenience on the result, not part of it.
        }
        result.Stamp(SW.Bitween.Services.Metrics.MetricsRecorder.Node, mapperVersion, handlerVersion,
            (long)(DateTime.UtcNow - xchange.StartedOn).TotalMilliseconds);
    }

    static async Task<string> RunVersionAsync(Services.Adapters.AdapterCatalog catalog, string adapterRef)
    {
        if (string.IsNullOrWhiteSpace(adapterRef) || NativeAdapterDiscoveryService.IsNative(adapterRef)) return null;
        var (id, version) = SW.Serverless.Contract.Catalog.AdapterCatalogPaths.Split(adapterRef);
        return version ?? (await catalog.GetAsync(id))?.Current;
    }

    /// <summary>
    /// Records on a failed result how many failures in a row it makes, for a subscription set to
    /// pause after some number of them: the subscription's latest result's count, plus one. Nothing
    /// for one that isn't. Runs before the result is saved, so the latest result is the one before.
    /// </summary>
    /// <remarks>
    /// The count used to be a counter on the subscription row, updated by every exchange, success or
    /// failure: a write per exchange on one hot row. Now a success writes 0 on its own result and
    /// reads nothing, and only a failure reads (one indexed row). Two failures finishing together can
    /// read the same latest result and both count one more than it; the pause then comes a failure
    /// late, which is the price of no shared counter. Never throws: the failure is what matters.
    /// </remarks>
    private async Task CountFailure(Xchange xchange, XchangeResult result)
    {
        if (xchange.SubscriptionId is not { } subscriptionId) return;
        try
        {
            var subscription = await BitweenCache.SubscriptionByIdAsync(subscriptionId);
            if (subscription?.AutoPauseAfterFailures == null) return;

            // The row's own count is written on failures and set back to 0 when someone resumes the
            // subscription, so 0 there means the run starts again whatever the latest result says.
            // Read in the same query as that result, from the database: the cached row lags.
            var counts = await dbContext.Set<Subscription>().AsNoTracking()
                .Where(s => s.Id == subscriptionId)
                .Select(s => new
                {
                    s.ConsecutiveFailures,
                    Latest = dbContext.Set<XchangeResult>()
                        .Where(r => r.SubscriptionId == subscriptionId)
                        .OrderByDescending(r => r.FinishedOn)
                        .Select(r => r.ConsecutiveFailures)
                        .FirstOrDefault()
                })
                .FirstOrDefaultAsync();
            var previous = counts == null || counts.ConsecutiveFailures == 0 ? 0 : counts.Latest ?? 0;
            result.SetConsecutiveFailures(previous + 1);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Could not count the failures in a row of subscription {SubscriptionId}.", subscriptionId);
        }
    }

    /// <summary>
    /// After a failure is saved: keeps the count and the error on the subscription for its page and
    /// the alert, and pauses it when the count reaches its limit. Failures only, so a subscription
    /// that works costs nothing here.
    /// </summary>
    /// <remarks>
    /// The pause is one conditional update, so of several exchanges crossing the line at once only
    /// one pauses it and alerts. Never throws - the exchange's own result is already saved and is
    /// what matters.
    /// </remarks>
    private async Task TrackDeliveryHealth(Xchange xchange, XchangeResult result, string exception)
    {
        if (xchange.SubscriptionId is not { } subscriptionId) return;
        // The destination asked for nothing more (PauseHint): paused now, whatever the limit, or with none.
        if (PauseHint.Read(exception))
        {
            await PauseAtDestinationsRequest(xchange, subscriptionId, result.ConsecutiveFailures ?? 1, exception);
            return;
        }
        if (result.ConsecutiveFailures is not { } failures) return;
        try
        {
            var subscription = await BitweenCache.SubscriptionByIdAsync(subscriptionId);
            if (subscription?.AutoPauseAfterFailures is not { } threshold) return;

            var subscriptions = dbContext.Set<Subscription>().Where(s => s.Id == subscriptionId);
            await subscriptions.ExecuteUpdateAsync(u => u
                .SetProperty(s => s.ConsecutiveFailures, failures)
                .SetProperty(s => s.LastException, exception));
            if (failures < threshold) return;

            // Only the one exchange whose failure crosses the line pauses it, and alerts.
            if (await PauseAndAlert(xchange, subscriptionId, threshold))
                logger.LogWarning(
                    "Subscription {SubscriptionId} paused after {Threshold} failed deliveries in a row; the last was xchange {XchangeId}.",
                    subscriptionId, threshold, xchange.Id);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Could not track delivery health for subscription {SubscriptionId}.", subscriptionId);
        }
    }

    /// <summary>A failure that asked for the subscription to be paused: kept on it like any failure, then paused.</summary>
    private async Task PauseAtDestinationsRequest(Xchange xchange, int subscriptionId, int failures, string exception)
    {
        try
        {
            await dbContext.Set<Subscription>().Where(s => s.Id == subscriptionId)
                .ExecuteUpdateAsync(u => u
                    .SetProperty(s => s.ConsecutiveFailures, failures)
                    .SetProperty(s => s.LastException, exception));
            if (await PauseAndAlert(xchange, subscriptionId, failures))
                logger.LogWarning("Subscription {SubscriptionId} paused: its destination asked for nothing more (xchange {XchangeId}).",
                    subscriptionId, xchange.Id);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Could not pause subscription {SubscriptionId} at its destination's request.", subscriptionId);
        }
    }

    /// <summary>
    /// Pauses the subscription unless it already is, and alerts; false when it already was. One
    /// conditional update, so of several exchanges arriving at once only one pauses it and alerts.
    /// </summary>
    private async Task<bool> PauseAndAlert(Xchange xchange, int subscriptionId, int failures)
    {
        var paused = await dbContext.Set<Subscription>()
            .Where(s => s.Id == subscriptionId && s.PausedOn == null)
            .ExecuteUpdateAsync(u => u
                .SetProperty(s => s.PausedOn, DateTime.UtcNow)
                .SetProperty(s => s.PausedAutomatically, true));
        if (paused == 0) return false;

        BitweenTelemetry.SubscriptionsAutoPaused.Add(1);
        dbContext.Add(new OutboxMessage(nameof(SubscriptionAutoPausedEvent),
            JsonConvert.SerializeObject(new SubscriptionAutoPausedEvent
            {
                SubscriptionId = subscriptionId,
                XchangeId = xchange.Id,
                Failures = failures,
                OccurredOn = DateTime.UtcNow
            })));
        await dbContext.SaveChangesAsync();
        // What arrives next must see the pause, on every instance, not after the cache expires.
        await BitweenCache.BroadcastRevoke();
        return true;
    }

    /// <summary>
    /// Leaves the result event on the result only when something will hear it: a notification of
    /// the subscription's, or an active legacy notifier watching it, that covers this outcome.
    /// </summary>
    /// <remarks>
    /// The event exists for the result lane, which loaded the result and the exchange again just to
    /// find, for most subscriptions, that nothing notifies. Decided from the cache as the result is
    /// saved, so a notification added while this exchange ran is not sent for it. A subscription the
    /// cache doesn't hold, switched off since this started, keeps the event: the result lane reads it
    /// from the database. Never throws; when in doubt the event goes, as it always did.
    /// </remarks>
    private async Task KeepResultEventOnlyIfHeard(Xchange xchange, XchangeResult result)
    {
        try
        {
            if (!await SomethingHears(xchange, result)) result.NothingToNotify();
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not tell whether anything notifies on xchange {XchangeId}; its result event goes.",
                xchange.Id);
        }
    }

    private async Task<bool> SomethingHears(Xchange xchange, XchangeResult result)
    {
        if (xchange.SubscriptionId is not { } subscriptionId) return false;
        var subscription = await BitweenCache.SubscriptionByIdAsync(subscriptionId);
        if (subscription == null) return true;

        // The same outcomes NotifyThroughChannels and NotifyResult go by.
        bool Covers(bool onSuccess, bool onBadResult, bool onFailure) =>
            result.Success ? result.ResponseBad ? onBadResult : onSuccess : onFailure;

        if ((subscription.Notifications ?? []).Any(n => Covers(n.OnSuccess, n.OnBadResult, n.OnFailure)))
            return true;

        return (await BitweenCache.ListNotifiersAsync()).Any(n =>
            !n.Inactive && n.HandlerId != null && n.RunOnSubscriptions?.Contains(subscriptionId) == true &&
            Covers(n.RunOnSuccessfulResult, n.RunOnBadResult, n.RunOnFailedResult));
    }

    /// <summary>
    /// Clears what the failed attempt left tracked before its error result is added. A success
    /// result already added has the same key as the error one, so leaving it made the error save
    /// throw too - the message went back on the queue and the handler ran again, delivering twice.
    /// A response queued for a delivery that failed must not go out either. When it was the save
    /// itself that failed, nothing else it tried to write can be trusted to save the second time.
    /// </summary>
    /// <summary>
    /// Sets the exchange's status from its result, written even when it matches the value loaded:
    /// the status fill may have labeled the row processing since, and a success sets it back to empty.
    /// </summary>
    private void RecordOutcome(Xchange xchange, XchangeResult result)
    {
        xchange.RecordOutcome(result);
        var entry = dbContext.Entry(xchange);
        if (entry.State is EntityState.Unchanged or EntityState.Modified)
            entry.Property(x => x.Status).IsModified = true;
    }

    private void DiscardUnsavedOutcome(string xchangeId, bool saveFailed)
    {
        foreach (var entry in dbContext.ChangeTracker.Entries().ToList())
        {
            if (entry.Entity is Xchange tracked && tracked.Id == xchangeId) continue;

            var discard = entry.Entity switch
            {
                XchangeResult result => result.Id == xchangeId,
                OutboxMessage => entry.State == EntityState.Added,
                _ => saveFailed && entry.State is EntityState.Added or EntityState.Modified or EntityState.Deleted,
            };
            if (discard) entry.State = EntityState.Detached;
        }
    }

    /// <summary>
    /// Evaluates the retry policy without ever costing the caller its failure record.
    /// </summary>
    /// <remarks>
    /// Scheduling runs before the <see cref="XchangeResult"/> is saved and touches the database
    /// several times. Letting it throw would replace the original exception with its own and abort
    /// the save, so the failure would vanish from the UI entirely and only reappear as a silent
    /// redelivery. Losing the retry is recoverable; losing the record of what went wrong is not.
    /// </remarks>
    private async Task TrySchedulingWithoutLosingTheResult(Xchange xchange, XchangeResultType resultType,
        string content, XchangeResult xchangeResult)
    {
        try
        {
            await TryScheduleAutoRetry(xchange, resultType, content, xchangeResult);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Auto-retry evaluation failed for xchange {XchangeId}; the failure result is still recorded.",
                xchange.Id);
        }
    }

    /// <summary>
    /// Gives the subscription its retry budget back after a success, without ever costing the caller
    /// its successful result.
    /// </summary>
    /// <remarks>
    /// Guarded for the same reason scheduling is, and with more at stake: this runs after the handler
    /// has already delivered, so letting it throw would abort the save of a result whose side effects
    /// have happened, and the redelivery would repeat them. A budget left spent is a nuisance somebody
    /// can undo by hand; a duplicated delivery cannot be undone at all.
    /// </remarks>
    private async Task TryClearingRetryBudgetAfterSuccess(Xchange xchange)
    {
        if (xchange.SubscriptionId == null) return;

        // Only a policy with a total budget has anything to give back, and most have none: asked of
        // the cached subscription, so their successes skip the query. One the cache doesn't hold, a
        // subscription switched off since this started, is asked the database as before.
        var subscription = await BitweenCache.SubscriptionByIdAsync(xchange.SubscriptionId.Value);
        if (subscription != null && !HasTotalBudget(subscription.CustomRetryPolicy ?? (IRetryPolicy)subscription.RetryPolicy))
            return;

        try
        {
            // The exchange's own start time is the watermark: anything charged after this run began
            // belongs to a failure this success knows nothing about, and is left where it is.
            var budget = new RetryGroupBudget(dbContext, serviceProvider, xchange.SubscriptionId.Value);
            var lifted = await budget.ReleaseExhaustedBudgets(xchange.StartedOn);
            if (lifted > 0)
                logger.LogInformation(
                    "Subscription {SubscriptionId} succeeded again: its spent retry budget is lifted, and {Held} held retries released.",
                    xchange.SubscriptionId.Value, budget.HeldReleased);
        }
        catch (Exception ex)
        {
            logger.LogError(ex,
                "Retry budget of subscription {SubscriptionId} could not be cleared after a success; " +
                "it may still refuse retries until it is reset.", xchange.SubscriptionId.Value);
        }
    }

    static bool HasTotalBudget(IRetryPolicy policy) =>
        policy?.Groups?.Any(g => g.Budget is { MaxAttemptsTotal: > 0 }) == true;

    internal async Task TryScheduleAutoRetry(Xchange xchange, XchangeResultType resultType, string content,
        XchangeResult xchangeResult)
    {
        if (xchange.SubscriptionId == null) return;

        // A person asked for this attempt, so the policy stays out of it. Otherwise pressing Retry
        // spends a slot of the group's shared total - the budget meant for unattended retries - and
        // can be what finally exhausts it and raises the alert. Recorded rather than skipped
        // silently, so the absence of a follow-up attempt has a visible reason.
        if (xchange.ManualRetry)
        {
            xchangeResult.SetRetryBlocked(
                "This attempt was started by hand, so the retry policy left it alone and its budget is untouched.");
            return;
        }

        // DelayedRetry.Id is xchange.Id, so an existing row means this failure was already
        // evaluated and already spent a slot of the group's total budget. Re-evaluating it
        // (e.g. on an at-least-once redelivery) would both violate the PK on Add and spend a
        // second slot for the same failure.
        var alreadyScheduled = await dbContext.Set<DelayedRetry>().FindAsync(xchange.Id);
        if (alreadyScheduled != null) return;

        var subscription = await dbContext.Set<Subscription>()
            .Include(s => s.RetryPolicy)
            .FirstOrDefaultAsync(s => s.Id == xchange.SubscriptionId.Value);

        IRetryPolicy policy = subscription?.CustomRetryPolicy ?? (IRetryPolicy)subscription?.RetryPolicy;
        if (policy?.Groups == null || policy.Groups.Count == 0) return;

        var evaluator = new RetryPolicyEvaluator(policy,
            new RetryGroupBudget(dbContext, serviceProvider, xchange.SubscriptionId.Value));

        var attemptIndex = await CountRetryChainDepth(xchange);

        // A ceiling no policy can lift, checked before the policy so it spends no budget.
        if (attemptIndex >= BitweenSettings.MaxRetryChainDepth)
        {
            xchangeResult.SetRetryBlocked(
                $"This exchange has been retried {attemptIndex} times, the most Bitween allows " +
                $"(Bitween:MaxRetryChainDepth).");
            return;
        }

        var decision = await evaluator.Evaluate(resultType, content, attemptIndex);

        // Which group owned this failure, so the group's retries can later be listed without
        // re-deriving the match, and how deep the chain already was without walking it again.
        if (decision.MatchedGroup is not null)
            xchangeResult.SetRetryEvaluation(decision.MatchedGroup.Id, attemptIndex);

        if (decision.ShouldRetry)
            dbContext.Add(new DelayedRetry
            {
                Id = xchange.Id,
                On = DateTime.UtcNow + RetryDelay(decision.Delay, resultType == XchangeResultType.Error ? content : null,
                    BitweenSettings.MaxRetryAfterSeconds)
            });
        else if (decision.Held)
        {
            // Kept, not dropped: released when the subscription next succeeds. See RetryExhaustedAction.Hold.
            dbContext.Add(new DelayedRetry { Id = xchange.Id, On = DelayedRetry.HeldOn });
            logger.LogInformation("Exchange {XchangeId} of subscription {SubscriptionId} is held: {Reason}",
                xchange.Id, xchange.SubscriptionId, decision.Reason);
        }
        else
            // A policy applied but refused. Recorded so an exhausted budget is distinguishable
            // from an error no group was ever configured to catch.
            xchangeResult.SetRetryBlocked(decision.Reason);

        // Raised on the result rather than published here, so the alert only reaches the bus once
        // this failure is committed. Its own event type means its own queue and its own consumer,
        // keeping a slow alert handler away from the ordinary notifier path.
        if (decision.BudgetJustExhausted)
            logger.LogWarning(
                "Retry group {Group} of subscription {SubscriptionId} has spent its total of {Total} retries; until it next succeeds, failures are {Then}.",
                decision.MatchedGroup!.Name, xchange.SubscriptionId, decision.MatchedGroup.Budget!.MaxAttemptsTotal,
                decision.Held ? "held" : "final");
        if (decision.BudgetJustExhausted)
            xchangeResult.RaiseBudgetExhausted(
                xchange.SubscriptionId.Value,
                decision.MatchedGroup!.Id,
                decision.MatchedGroup.Name,
                decision.MatchedGroup.Budget!.MaxAttemptsTotal!.Value);
    }

    /// <summary>
    /// When the retry the policy allowed runs: the policy's delay, jittered, unless the adapter said
    /// to wait longer - then that long, and up to a tenth more so a crowd told the same thing doesn't
    /// return at the same instant. The wait asked for is cut to <paramref name="maxRetryAfterSeconds"/>.
    /// </summary>
    internal static TimeSpan RetryDelay(TimeSpan policyDelay, string error, int maxRetryAfterSeconds)
    {
        var delay = Jittered(policyDelay);
        if (maxRetryAfterSeconds <= 0 || Model.AutoRetry.RetryAfterHint.Read(error) is not { } asked) return delay;

        var cap = TimeSpan.FromSeconds(maxRetryAfterSeconds);
        var wait = asked > cap ? cap : asked;
        wait = TimeSpan.FromMilliseconds(wait.TotalMilliseconds * (1 + Random.Shared.NextDouble() * 0.1));
        return wait > delay ? wait : delay;
    }

    /// <summary>
    /// The policy's delay, give or take a tenth. Everything that failed in the same outage used to
    /// come back at the same instant, and fail together again against a partner still recovering.
    /// </summary>
    internal static TimeSpan Jittered(TimeSpan delay) =>
        delay <= TimeSpan.Zero
            ? delay
            : TimeSpan.FromMilliseconds(delay.TotalMilliseconds * (0.9 + Random.Shared.NextDouble() * 0.2));

    /// <summary>
    /// The retry, if any, already made from <paramref name="xchangeId"/>.
    /// </summary>
    private Task<string> FindRetryOf(string xchangeId) =>
        dbContext.Set<Xchange>().AsNoTracking()
            .Where(x => x.RetryFor == xchangeId)
            .Select(x => x.Id)
            .FirstOrDefaultAsync();

    /// <summary>
    /// An exchange gets at most one retry, so that the attempts made from one original form a
    /// single chain that can be read end to end. Retrying an exchange that already has one would
    /// fork it: two attempts from the same starting point, neither of them the current state of
    /// anything, and no way to say which one "the retry" of the original was.
    /// </summary>
    /// <remarks>
    /// Enforced here rather than at each endpoint so that every way of asking for a retry - by
    /// hand, in bulk, or by a retry policy coming due - is held to it. Two retries of the same
    /// exchange at the very same moment can both pass this check; the <see cref="XchangeRetryClaim"/>
    /// each adds then makes the second save fail, so only one is kept. Not a unique index on
    /// RetryFor: exchanges retried before this rule existed can already have forked, and an index
    /// can't be created over the data it inherits.
    /// </remarks>
    private async Task EnsureNotAlreadyRetried(string xchangeId)
    {
        var existing = await FindRetryOf(xchangeId);
        if (existing != null)
            throw new SWValidationException("ALREADY_RETRIED",
                $"This exchange has already been retried, as exchange {existing}. Retry that attempt " +
                "instead - an exchange is only retried once, so that its attempts stay a single chain.");
    }

    private async Task<int> CountRetryChainDepth(Xchange xchange)
    {
        var depth = 0;
        var retryFor = xchange.RetryFor;
        while (retryFor != null)
        {
            depth++;
            var parent = await dbContext.Set<Xchange>()
                .AsNoTracking()
                .Where(x => x.Id == retryFor)
                .Select(x => x.RetryFor)
                .FirstOrDefaultAsync();
            retryFor = parent;
        }
        return depth;
    }

    async Task CreateXchangesForHits(Xchange xchange, FilterResult result, XchangeFile inputFile)
    {
        string original = null;
        var originalRead = false;

        // A mirror's subscriptions stay paused, so only its rehearsal's traffic runs through them.
        var rehearsing = Services.Mirror.MirrorTraffic.IsRehearsal(BitweenSettings, xchange.CorrelationId);
        foreach (var subscriptionId in result.Hits)
        {
            var subscription = await BitweenCache.SubscriptionByIdAsync(subscriptionId);
            if (subscription.PausedOn != null && !rehearsing)
            {
                await CreateOnHoldXchange(subscription, inputFile, arrivalId: xchange.ArrivalId);
            }
            else
            {
                await CreateXchange(subscription, inputFile, null, xchange.CorrelationId, arrivalId: xchange.ArrivalId);
            }
        }

        if (result.GatewayHits.Count == 0)
            return;

        // Bus-gateway routes: run the assigned subscription with the route's optional partner values,
        // reusing the same xchange path the API gateway uses (partner + globals injection).
        var globalAdapterValuesSets = await BitweenCache.ListGlobalAdapterValuesSetsAsync();
        foreach (var hit in result.GatewayHits)
        {
            var subscription = await BitweenCache.SubscriptionByIdAsync(hit.SubscriptionId);
            if (subscription == null)
            {
                logger.LogWarning(
                    "Bus gateway route references subscription {SubscriptionId}, which is not active; skipping.",
                    hit.SubscriptionId);
                continue;
            }

            var partner = hit.PartnerId.HasValue
                ? await BitweenCache.PartnerByIdAsync(hit.PartnerId.Value)
                : null;

            // A route reads what it uses from the input of the exchange whose delivery got the
            // response its message carries, if it was one. Auto-matched Internal subscriptions above never do.
            var source = await SourceFor(subscription);
            if (subscription.PausedOn != null && !rehearsing)
            {
                await CreateOnHoldXchange(subscription, inputFile, partnerId: hit.PartnerId, source: source,
                    arrivalId: xchange.ArrivalId, routeId: hit.RouteId);
            }
            else
            {
                await CreateXchange(subscription, inputFile, null, xchange.CorrelationId, partner,
                    globalAdapterValuesSets, source, xchange.ArrivalId, hit.RouteId);
            }
        }

        async Task<XchangeSource> SourceFor(Subscription subscription)
        {
            if (xchange.SourceXchangeId == null) return null;

            var paths = SourceDocument.PathsUsedBy(subscription);
            if (paths.Count == 0) return new XchangeSource(xchange.SourceXchangeId, new Dictionary<string, string>());

            // Read once, for the first route that needs it; the rest read the same document.
            if (!originalRead)
            {
                original = await ReadSourceDocument(xchange.SourceXchangeId);
                originalRead = true;
            }

            return new XchangeSource(xchange.SourceXchangeId,
                original == null ? null : SourceDocument.Read(original, paths));
        }
    }

    /// <summary>
    /// An exchange's input, for its source values, or null when it can't be read: the exchange isn't
    /// in this Bitween - another instance on the same bus published the message - or its file is gone.
    /// </summary>
    public async Task<string> ReadSourceDocument(string xchangeId)
    {
        var source = await dbContext.Set<Xchange>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == xchangeId);
        if (source == null)
        {
            logger.LogWarning("The message came from the delivery of xchange {XchangeId}, which isn't in this Bitween; " +
                              "its input can't be read for source values.", xchangeId);
            return null;
        }

        try
        {
            return await GetFile(source, XchangeFileType.Input);
        }
        catch (SWValidationException ex)
        {
            logger.LogWarning(ex, "The input of xchange {XchangeId} can't be read for source values.", xchangeId);
            return null;
        }
    }

    private async Task ProcessResult(XchangeMessage message)
    {
        var commands = Services.Metrics.DbCommandTally.Open("result");
        try
        {
            await NotifyResult(message);
        }
        finally
        {
            commands.Record(serviceProvider.GetService<SW.Bitween.Services.Metrics.MetricsRecorder>());
        }
    }

    private async Task NotifyResult(XchangeMessage message)
    {
        var notifiers = await BitweenCache.ListNotifiersAsync();

        var xchangeResult = await dbContext.FindAsync<XchangeResult>(message.Id);
        if (xchangeResult == null)
            throw new BitweenException($"Xchange Result '{message.Id}' not found.");
        var xchange = await dbContext.FindAsync<Xchange>(message.Id);
        if (xchange == null)
            throw new BitweenException($"Xchange '{message.Id}' not found.");
        Services.Metrics.DbCommandTally.Current?.AttributeTo(xchange.StartedOn, xchange.SubscriptionId, xchange.PartnerId);

        foreach (var notifier in notifiers)
        {
            if (notifier.Inactive || notifier.RunOnSubscriptions is null) continue;

            //review 
            if (notifier.RunOnSubscriptions.All(i => i != xchange!.SubscriptionId))
            {
                continue;
            }

            switch (xchangeResult.Success)
            {
                case true when !xchangeResult.ResponseBad && notifier.RunOnSuccessfulResult:
                case true when xchangeResult.ResponseBad && notifier.RunOnBadResult:
                case false when notifier.RunOnFailedResult:
                    await NotifyResult(notifier, xchangeResult, xchange?.CorrelationId ?? xchange?.Id);
                    break;
            }
        }

        await NotifyThroughChannels(xchange, xchangeResult);
    }

    /// <summary>
    /// Sends the subscription's own notifications: each row names a channel and the outcomes it is
    /// told about. Runs after the legacy notifiers, which still fire.
    /// </summary>
    private async Task NotifyThroughChannels(Xchange xchange, XchangeResult xchangeResult)
    {
        var subscription = await SubscriptionOf(xchange);

        var channelIds = (subscription?.Notifications ?? [])
            .Where(n => xchangeResult.Success
                ? xchangeResult.ResponseBad ? n.OnBadResult : n.OnSuccess
                : n.OnFailure)
            .Select(n => n.ChannelId)
            .Distinct()
            .ToList();
        if (channelIds.Count == 0) return;

        var partner = xchange.PartnerId is { } partnerId ? await BitweenCache.PartnerByIdAsync(partnerId) : null;
        foreach (var channelId in channelIds)
            await NotifyChannel(channelId, subscription, xchange, xchangeResult, partner);
    }

    /// <summary>
    /// The subscription an exchange ran for. The cache holds active subscriptions only, and an
    /// exchange can finish just after its subscription was switched off; what it was set to notify
    /// still applies to that exchange.
    /// </summary>
    private async Task<Subscription> SubscriptionOf(Xchange xchange) =>
        xchange?.SubscriptionId is not { } id
            ? null
            : await BitweenCache.SubscriptionByIdAsync(id)
              ?? await dbContext.Set<Subscription>().AsNoTracking().FirstOrDefaultAsync(s => s.Id == id);

    private async Task NotifyChannel(int channelId, Subscription subscription, Xchange xchange,
        XchangeResult xchangeResult, Partner partner)
    {
        // A retry or auto-pause alert about this exchange can go through the same channel; it is
        // not this notification, so neither the redelivery check nor the quiet window may count it.
        var sends = dbContext.Set<XchangeNotification>().Where(n => n.ChannelId == channelId &&
            n.NotifierName != XchangeNotification.RetryBudgetAlertName &&
            n.NotifierName != XchangeNotification.AutoPauseAlertName);

        // Sent already: the result event was delivered again.
        if (await sends.AsNoTracking()
                .AnyAsync(n => n.XchangeId == xchangeResult.Id && (n.Success || n.Suppressed)))
            return;

        var channel = await BitweenCache.NotificationChannelByIdAsync(channelId);

        // A channel in use can't be deleted, so this is a delete racing the send. Recorded as a
        // failure rather than skipped, so the gap shows in the history.
        if (channel == null)
        {
            dbContext.Add(XchangeNotification.ForChannel(xchangeResult.Id, channelId, $"Channel {channelId}",
                $"Notification channel {channelId} no longer exists."));
            await dbContext.SaveChangesAsync();
            return;
        }

        // One message for an outage, as a notifier sends: see NotifyResult. A channel can set its own window (0 for one
        // read by a program that needs every result); without one it follows the instance's.
        var quietMinutes = channel.QuietMinutes ?? BitweenSettings.NotifierQuietMinutes;
        var (lastSent, suppressedSince) = await QuietWindow(
            sends, subscription.Id, xchangeResult, quietMinutes);
        if (InQuietWindow(lastSent, quietMinutes))
        {
            var held = XchangeNotification.ForChannel(xchangeResult.Id, channelId, channel.Name);
            held.Suppressed = true;
            held.Success = false;
            dbContext.Add(held);
            await dbContext.SaveChangesAsync();
            return;
        }

        var document = await BitweenCache.DocumentByIdAsync(xchange.DocumentId);
        var notification = ResultNotification(xchange, xchangeResult, subscription, document, suppressedSince);
        var error = await channelSender.Send(channel, notification, xchangeResult.Id,
            xchange.CorrelationId ?? xchange.Id, partner);

        dbContext.Add(XchangeNotification.ForChannel(xchangeResult.Id, channelId, channel.Name, error?.ToString()));
        await dbContext.SaveChangesAsync();
    }

    private async Task NotifyResult(Notifier notifier, XchangeResult xchangeResult, string correlationId)
    {
        if (xchangeResult == null) throw new BitweenException($"Xchange Result '{xchangeResult.Id}' not found.");

        if (notifier?.HandlerId == null) return;

        // Sent already: the result event was delivered again. Notifying twice was the symptom.
        if (await dbContext.Set<XchangeNotification>().AsNoTracking()
                .AnyAsync(n => n.XchangeId == xchangeResult.Id && n.NotifierId == notifier.Id && (n.Success || n.Suppressed)))
            return;

        var xchange = await dbContext.FindAsync<Xchange>(xchangeResult.Id);
        var subscription = await SubscriptionOf(xchange);
        var document = await BitweenCache.DocumentByIdAsync(xchange!.DocumentId);

        // One message for an outage, not one per failure: within the quiet window after a send for
        // the same subscription and outcome, this one is recorded but not sent.
        var (lastSent, suppressedSince) = await QuietWindow(
            dbContext.Set<XchangeNotification>().Where(n => n.NotifierId == notifier.Id), subscription.Id, xchangeResult,
            BitweenSettings.NotifierQuietMinutes);
        if (InQuietWindow(lastSent, BitweenSettings.NotifierQuietMinutes))
        {
            dbContext.Add(new XchangeNotification(xchangeResult.Id, notifier.Id, notifier.Name) { Suppressed = true, Success = false });
            await dbContext.SaveChangesAsync();
            return;
        }

        var notificationData = ResultNotification(xchange, xchangeResult, subscription, document, suppressedSince);

        var lastError = await NotifierDelivery.SendAsync(adapterInvoker, notifier, notificationData,
            xchangeResult.Id, correlationId);

        dbContext.Add(new XchangeNotification(xchangeResult.Id, notifier.Id, notifier.Name, lastError?.ToString()));
        await dbContext.SaveChangesAsync();
    }

    private static XchangeResultNotification ResultNotification(Xchange xchange, XchangeResult xchangeResult,
        Subscription subscription, Document document, int suppressedSince) => new()
    {
        Id = xchangeResult.Id,
        Exception = xchangeResult.Exception,
        Success = xchangeResult.Success,
        FinishedOn = xchangeResult.FinishedOn,
        OutputBad = xchangeResult.OutputBad,
        ResponseBad = xchangeResult.ResponseBad,
        StartedOn = xchange.StartedOn,
        SubscriptionName = subscription.Name,
        SubscriptionId = subscription.Id,
        DocumentName = document.Name,
        DocumentId = document.Id,
        CorrelationId = xchange.CorrelationId,
        SuppressedSinceLast = suppressedSince
    };

    private static bool InQuietWindow(DateTime? lastSent, int quietMinutes) =>
        lastSent is not null && quietMinutes > 0 &&
        lastSent > DateTime.UtcNow.AddMinutes(-quietMinutes);

    /// <summary>
    /// When one notifier or channel, given as its <paramref name="sends"/>, last sent for the
    /// subscription and this outcome, and how many it has held back since.
    /// </summary>
    /// <remarks>
    /// Only the last hour beyond the window is looked at. Unbounded, a channel shared by many
    /// subscriptions was walked back through its whole history to find that one of them had never
    /// sent: 3 seconds per finished exchange at 600,000 sends. A send older than that can't hold
    /// this one back, and what it held back is too old to be news in the next message.
    /// </remarks>
    private async Task<(DateTime? LastSent, int SuppressedSince)> QuietWindow(IQueryable<XchangeNotification> sends,
        int subscriptionId, XchangeResult result, int minutes)
    {
        if (minutes <= 0) return (null, 0);
        var since = DateTime.UtcNow.AddMinutes(-(minutes + 60));

        var sameOutcome =
            from n in sends.AsNoTracking().Where(n => n.FinishedOn > since)
            join x in dbContext.Set<Xchange>() on n.XchangeId equals x.Id
            join r in dbContext.Set<XchangeResult>() on n.XchangeId equals r.Id
            where x.SubscriptionId == subscriptionId &&
                  r.Success == result.Success && r.ResponseBad == result.ResponseBad
            select n;

        var lastSent = await sameOutcome.Where(n => n.Success)
            .OrderByDescending(n => n.FinishedOn)
            .Select(n => (DateTime?)n.FinishedOn)
            .FirstOrDefaultAsync();

        var suppressed = lastSent is null
            ? 0
            : await sameOutcome.CountAsync(n => n.Suppressed && n.FinishedOn > lastSent);

        return (lastSent, suppressed);
    }

    public async Task Process(SubscriptionUnpausedEvent message)
    {
        var subscription = await BitweenCache.SubscriptionByIdAsync(message.Id);

        if (subscription == null || subscription.Inactive || subscription.PausedOn != null) return;

        // In batches, each committed on its own. Loading the whole backlog - payloads and all - and
        // committing it in one go could run a pod out of memory on a long pause, and a failure
        // part-way redid all of it on redelivery. Each batch removes what it released, so a
        // redelivery carries on from where this stopped.
        const int batchSize = 50;
        while (true)
        {
            var batch = await dbContext.Set<OnHoldXchange>()
                .Where(x => x.SubscriptionId == subscription.Id)
                .OrderBy(x => x.Id)
                .Take(batchSize)
                .ToListAsync();
            if (batch.Count == 0) break;

            foreach (var xchangeDetails in batch)
            {
                var file = new XchangeFile(xchangeDetails.Data, xchangeDetails.FileName, xchangeDetails.BadData);
                var partner = xchangeDetails.PartnerId.HasValue
                    ? await BitweenCache.PartnerByIdAsync(xchangeDetails.PartnerId.Value)
                    : null;
                await CreateXchange(subscription, file, xchangeDetails.References, xchangeDetails.CorrelationId, partner,
                    source: xchangeDetails.Source, arrivalId: xchangeDetails.ArrivalId, routeId: xchangeDetails.RouteId);
                dbContext.Remove(xchangeDetails);
            }

            await dbContext.SaveChangesAsync();
            dbContext.ChangeTracker.Clear();
        }
    }

    public async Task<IEnumerable<string>> GetMessageTypeNames()
    {
        var messageTypeNamesWithOptions = await GetMessageTypeNamesWithOptions();
        return messageTypeNamesWithOptions.Keys;
    }

    public Task Process(string messageTypeName, string message)
    {
        var eventMessage = JsonConvert.DeserializeObject<XchangeMessage>(message);

        return messageTypeName.EndsWith(ResultQueueSuffix) ? ProcessResult(eventMessage) : Process(eventMessage);
    }

    public async Task<IDictionary<string, ConsumerOptions>> GetMessageTypeNamesWithOptions()
    {
        // var workgroups = (await BitweenCache.ListWorkGroupsAsync()).ToList();
        var workgroups = await dbContext.Set<WorkGroup>().ToListAsync();
        workgroups.Add(WorkGroup.None);
        var messageTypeNamesWithOptions = new Dictionary<string, ConsumerOptions>();
        var defaultPrefetch = BitweenSettings.BusDefaultQueuePrefetch ?? 12;
        foreach (var workGroup in workgroups)
        {
            var messageTypeName = workGroup.GetBusMessageName();
            messageTypeNamesWithOptions[messageTypeName] = new ConsumerOptions()
            {
                Prefetch = workGroup.Options?.RabbitMqOptions?.Prefetch,
                Priority = workGroup.Options?.RabbitMqOptions?.Priority,
                Concurrency = workGroup.Id == WorkGroup.None.Id
                    ? BitweenSettings.ResolvedBusDefaultConcurrency
                    : workGroup.WorkLaneConcurrency(defaultPrefetch)
            };
            // Notifications run one at a time: they are quick, and a notifier's partner sees the
            // results of a group in the order they finished.
            var messageTypeNameForResponse = $"{messageTypeName}{ResultQueueSuffix}";
            messageTypeNamesWithOptions[messageTypeNameForResponse] = new ConsumerOptions()
            {
                Prefetch = workGroup.Options?.RabbitMqOptions?.Prefetch,
                Priority = workGroup.Options?.RabbitMqOptions?.Priority,
                Concurrency = 1
            };
        }

        foreach (var name in legacyEventQueues.ToDrain)
            messageTypeNamesWithOptions.Add(name, new ConsumerOptions()
            {
                Priority = name == nameof(ApiXchangeCreatedEvent) ? 10 : null
            });
        return messageTypeNamesWithOptions;
    }
}