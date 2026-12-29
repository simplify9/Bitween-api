using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Mime;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.Bitween.Services;
using SW.PrimitiveTypes;

namespace SW.Bitween.Controllers;

[ApiController]
[Route("api/gateway")]
public class GatewayController(
    BitweenDbContext dbContext,
    RequestContext requestContext,
    IInfolinkCache cache,
    XchangeService xchangeService,
    GatewayCallers callers,
    GatewayActivity activity,
    BitweenOptions options,
    Services.Metrics.MetricsRecorder metrics,
    ResultSignals signals,
    FilterService filterService) : ControllerBase
{
    /// <summary>A sync call's wait for its own exchange's result, from before it is published to the answer.</summary>
    private ResultSignals.Wait signal;

    /// <summary>Answers a call whose payload the type dropped as a duplicate, naming the exchange it repeats.</summary>
    public const string DuplicateOfHeader = "Bitween-Duplicate-Of";

    /// <summary>
    /// The exchange a call made or was answered with, on every answer that has one. A sync answer's
    /// body is the destination's response, so without it the caller couldn't tell which exchange it was.
    /// </summary>
    public const string ExchangeIdHeader = "Bitween-Exchange-Id";

    /// <summary>
    /// <c>{gateway's url name}/sync</c> or <c>/async</c>. The url name can be several segments,
    /// so it is everything before the last one - a route can't put a literal after a catch-all.
    /// </summary>
    /// <remarks>
    /// The literal "gateway" is what keeps this clear of CqApi, which owns the rest of /api/ with
    /// templates up to three segments deep: without it, /api/logistics/slim/sync is an admin call.
    /// </remarks>
    [HttpPost("{**path}")]
    public Task<IActionResult> Post([FromRoute] string path)
    {
        var trimmed = (path ?? "").Trim('/').ToLowerInvariant();
        var split = trimmed.LastIndexOf('/');
        if (split <= 0)
            return Task.FromResult<IActionResult>(NotFound());

        return trimmed[(split + 1)..] switch
        {
            "sync" => ProcessAsync(trimmed[..split], resultSync: true),
            "async" => ProcessAsync(trimmed[..split], resultSync: false),
            _ => Task.FromResult<IActionResult>(NotFound()),
        };
    }

    private async Task<IActionResult> ProcessAsync(string gatewayApiName, bool resultSync)
    {
        // Creation and the sync wait, counted together; see DbCommandTally.
        var commands = Services.Metrics.DbCommandTally.Open("gateway");
        try
        {
            return await ProcessCallAsync(gatewayApiName, resultSync);
        }
        finally
        {
            signal?.Dispose();
            commands.Record(metrics);
        }
    }

    private async Task<IActionResult> ProcessCallAsync(string gatewayApiName, bool resultSync)
    {
        // The creation in a method of its own, so that once it returns nothing reaches what it read:
        // the request body and its parsed trees, which a sync call would otherwise hold through the
        // whole wait (up to Bitween:MaxResponseWaitSeconds), are garbage before the wait starts.
        var call = await CreateAsync(gatewayApiName, resultSync);
        if (call.Answer != null) return call.Answer;
        if (call.XchangeId != null) Response.Headers[ExchangeIdHeader] = call.XchangeId;
        if (!resultSync) return Accepted(call.XchangeId);
        return await WaitAsync(call);
    }

    /// <summary>
    /// What a call's creation leaves for the rest of it: an answer when it is done already, else the
    /// exchange it waits for, how long, and how the gateway answers a failure. Nothing of the payload.
    /// </summary>
    private sealed record CreatedCall(IActionResult Answer, string XchangeId = null, int WaitSeconds = 0,
        GatewayFailureAnswer FailureAnswer = default, SyncErrorDetail ErrorDetail = SyncErrorDetail.None, int PartnerId = 0);

    private async Task<CreatedCall> CreateAsync(string gatewayApiName, bool resultSync)
    {
        using var created = BitweenTelemetry.Stage("gateway.create");
        var globalAdapterValuesSet = await cache.ListGlobalAdapterValuesSetsAsync();
        // From the cache, with its attachments and partners, as the subscriptions are: these were two
        // queries on every call. A save to a gateway, an attachment, a partner or a key revokes it.
        var apiGateway = await cache.ApiGatewayByUrlNameAsync(gatewayApiName);

        var address = HttpContext.Connection.RemoteIpAddress?.ToString();
        if (apiGateway == null)
        {
            // No gateway has this name: it is only what the caller wrote.
            activity.Refused(gatewayApiName, "unknown-gateway", 404, address, known: false);
            return new CreatedCall(NotFound());
        }

        // Resolve the partner the way this gateway asks callers to prove who they are. A signature
        // is over the exact bytes sent, so a signed call's body is read first, as bytes.
        byte[] signedBody = null;
        bool authorized;
        Partner partner;
        string callerReference, keyName = null;
        if (apiGateway.AuthMethod == GatewayAuthMethod.Signature)
        {
            signedBody = await ReadBytesAsync(HttpContext.Request.Body);
            var header = apiGateway.SignatureHeader == null ? null
                : Request.Headers[apiGateway.SignatureHeader].FirstOrDefault();
            (authorized, partner, callerReference) =
                await callers.IdentifyBySignature(apiGateway, header, signedBody, DateTimeOffset.UtcNow);
        }
        else
        {
            (authorized, partner, callerReference, keyName) = await callers.Identify(apiGateway, requestContext);
        }

        if (!authorized)
        {
            activity.Refused(gatewayApiName, "not-authenticated", 401, address);
            return new CreatedCall(Unauthorized());
        }

        // Only the gateway's callers may call it.
        var caller = apiGateway.Callers.FirstOrDefault(c => c.PartnerId == partner.Id);
        if (caller == null)
        {
            activity.Refused(gatewayApiName, "not-attached", 401, address);
            return new CreatedCall(Unauthorized());
        }
        await activity.KeyUsedAsync(partner.Id, keyName);

        // After authorisation on purpose: whether a gateway exists and is switched off is
        // something only an attached partner should learn - checking it earlier would
        // answer that for anyone who guessed the url.
        //
        // 503 rather than 404 because the url is right and the partner should keep it: a
        // 404 reads as "wrong address" and sends someone hunting for a new one, where this
        // is a gateway somebody switched off and will switch back on.
        if (apiGateway.Inactive)
        {
            activity.Refused(gatewayApiName, "gateway-off", 503, address);
            return new CreatedCall(StatusCode(StatusCodes.Status503ServiceUnavailable,
                $"The '{apiGateway.Name}' gateway is currently deactivated."));
        }

        var json = signedBody != null
            ? new StreamReader(new MemoryStream(signedBody)).ReadToEnd()
            : await new StreamReader(HttpContext.Request.Body).ReadToEndAsync();

        // The file name travels with the exchange into handlers, some of which write it to disk -
        // a slash there is a directory nobody asked for. JSON and XML types keep the ".json"
        // they have always had, since whatever picks those files up may expect it.
        var document = await cache.DocumentByIdAsync(caller.DocumentId);
        var extension = document?.DocumentFormat switch
        {
            DocumentFormat.Csv => ".csv",
            DocumentFormat.Other => "",
            _ => ".json",
        };
        // Carrying its parsed trees, so the schema check below and the promoted-property read at
        // creation share one parse, unless Bitween:SharedPayloadParse is off (finding 6c).
        var fileName = $"{gatewayApiName.Replace('/', '-')}{extension}";
        var xchangeFile = options.SharedPayloadParse
            ? new NativeAdapters.ParsedXchangeFile(json, fileName)
            : new XchangeFile(json, fileName);

        // Told now, while the partner is still on the line, rather than as a failed exchange later: the
        // schema and the gateway's rules, as this caller has them. A route's own check, its
        // subscription's validator, runs in its delivery and fails only that one.
        var checks = await EntryCheck.Run(filterService, document, xchangeFile,
            EntryCheck.For(apiGateway, caller, partner.Name));
        if (checks.FirstOrDefault(c => c.IsSchema && !c.Passed) is { } schemaFailed)
        {
            activity.Refused(gatewayApiName, "schema", 400, address);
            return new CreatedCall(BadRequest(new { error = "SCHEMA_MISMATCH", errors = schemaFailed.Errors }));
        }
        if (checks.Where(c => !c.Passed).SelectMany(c => c.Errors).ToList() is { Count: > 0 } ruleErrors)
            return ChecksFailed(ruleErrors);

        // Every route for this caller whose condition the call meets runs - side by side, under the
        // call's one arrival. Only subscriptions of the caller's type: they read what it sends.
        var runs = new List<(Route Route, Subscription Subscription)>();
        (Route Route, Subscription Subscription) fallback = default;
        foreach (var route in apiGateway.Routes.Where(r =>
                     !r.Inactive && (r.Callers.Count == 0 || r.Callers.Any(c => c.PartnerId == partner.Id))))
        {
            var runsSubscription = await cache.SubscriptionByIdAsync(route.SubscriptionId);
            if (runsSubscription == null || runsSubscription.DocumentId != caller.DocumentId) continue;
            if (route.Fallback)
            {
                fallback = fallback.Route == null ? (route, runsSubscription) : fallback;
                continue;
            }
            if (route.MatchExpression != null)
            {
                // Only here is the body read: with no condition to meet, a broken one is still taken.
                // Broken JSON or XML is the caller's to fix, not a fault of ours.
                if (FilterService.WhyUnreadable(document, xchangeFile) is { } unreadable)
                    return ChecksFailed([$"The body can't be read: {unreadable}"]);
                if (!await filterService.Matches(caller.DocumentId, xchangeFile, route.MatchExpression)) continue;
            }
            runs.Add((route, runsSubscription));
        }
        // The caller's fallback takes the call only when no other of its routes did.
        if (runs.Count == 0 && fallback.Route != null) runs.Add(fallback);
        // The one whose result a /sync call is answered with; the others run on their own.
        var answering = runs.FirstOrDefault(r => r.Route.AnswersCaller);
        // Its validator is the caller's own check, so it is told now, as it always was. Other routes'
        // validators fail only their own delivery: one strict destination doesn't turn the call away.
        if (answering.Subscription is { ValidatorId: not null } answeringSubscription)
        {
            try
            {
                await xchangeService.RunValidator(answeringSubscription.ValidatorRef,
                    answeringSubscription.ValidatorProperties.ToDictionary().Fill(partner, globalAdapterValuesSet), xchangeFile);
            }
            catch (SWValidationException refused)
            {
                return ChecksFailed(refused.Validations.Select(v => $"{v.Key}: {v.Value}").ToList());
            }
        }
        var main = answering.Subscription ?? runs.FirstOrDefault().Subscription;
        if (main != null)
            Services.Metrics.DbCommandTally.Current?.AttributeTo(DateTime.UtcNow, main.Id, partner.Id);

        var xchangeReferences = new List<string> { callerReference };

        // The partner on this gateway, the partner, the gateway, then Settings: the first that sets one wins.
        var answers = SyncAnswerLevels.Resolve(options, apiGateway, partner, caller);
        // The caller may ask for its own wait in Wait-Period; it is capped, see ResultWait.
        var waitResponse = ResultWait.Clamp(
            int.TryParse(Request.Headers["Wait-Period"].FirstOrDefault(), out var asked) ? asked : null,
            answers.LongestWaitSeconds);

        // A repeat of a call the partner couldn't be sure arrived - same Idempotency-Key - gets the
        // exchange the first one made, not a second. Scoped to this gateway and this partner.
        var idempotencyKey = Request.Headers[IdempotencyGuard.Header].FirstOrDefault()?.Trim();
        if (idempotencyKey?.Length > IdempotencyGuard.MaxKeyLength)
            return new CreatedCall(BadRequest($"{IdempotencyGuard.Header} is longer than {IdempotencyGuard.MaxKeyLength} characters."));
        var idempotencyScope = $"gateway:{apiGateway.Id}:partner:{partner.Id}";

        var xchangeId = string.IsNullOrEmpty(idempotencyKey)
            ? null
            : await IdempotencyGuard.FindAsync(dbContext, idempotencyScope, idempotencyKey);
        // A mirror's rehearsal calls as prod's partner did, under a correlation of its own, and sends
        // what the rehearsal before it sent.
        var rehearsal = Services.Mirror.MirrorTraffic.CorrelationFor(options, Request.Headers);
        // Not for a replayed call: its payload is a repeat by definition, and it is answered already.
        var duplicate = xchangeId is null && rehearsal is null
            ? await new DuplicateArrivals(dbContext).CheckAsync(document, partner.Id, xchangeFile)
            : null;

        // A replay or a dropped duplicate is answered with the exchange it repeats, whatever the routes say now.
        var startedHere = false;
        string createdId = null;
        if (xchangeId is not null)
        {
            Response.Headers["Idempotent-Replay"] = "true";
        }
        else if (duplicate?.Drop == true)
        {
            // The same payload from this partner within the type's duplicate window, which the type
            // drops: answered with the exchange it repeats, as a replayed call would be.
            await dbContext.SaveChangesAsync();
            xchangeId = duplicate.OriginalXchangeId;
            Response.Headers[DuplicateOfHeader] = xchangeId;
        }
        else
        {
            startedHere = true;
            if (duplicate != null && duplicate.FitsWith(xchangeReferences)) xchangeReferences.Add(duplicate.Reference);

            // The sets already read at the top of the request, from the cache.
            var correlationId = rehearsal ?? Guid.NewGuid().ToString("N");
            var arrival = xchangeService.RecordArrival(ArrivalKind.ApiGateway, apiGateway.Id, caller.DocumentId,
                partner.Id, xchangeFile, correlationId);

            // Nothing to run: kept as an arrival with nothing under it, and answered as the gateway says.
            if (runs.Count == 0)
            {
                await dbContext.SaveChangesAsync();
                var (status, body) = GatewayAnswers.NoRoute(apiGateway, caller);
                if (status >= 400) activity.Refused(gatewayApiName, "no-route", status, address);
                return new CreatedCall(Answer(status, body, null));
            }

            Xchange xchange = null;
            foreach (var (route, runsSubscription) in runs)
            {
                var runsAs = route.PartnerId is { } runsAsId ? await cache.PartnerByIdAsync(runsAsId) ?? partner : partner;
                var made = await xchangeService.CreateXchange(runsSubscription, xchangeFile, xchangeReferences.ToArray(),
                    correlationId, runsAs, globalAdapterValuesSet, arrivalId: arrival.Id, routeId: route.Id);
                // The call's own exchange: the answering route's, else the first.
                if (xchange == null || route == answering.Route) xchange = made;
            }
            createdId = xchange.Id;
            if (resultSync && answering.Route != null)
            {
                // Before the save publishes the exchange, so its result can't arrive unannounced. The
                // created message names this node, and the worker rings the bell here once the result
                // is saved.
                signal = signals.Register(xchange.Id, TimeSpan.FromSeconds(waitResponse + 5));
                dbContext.Handoff.AwaitedOn(xchange.Id, signals.Node);
            }

            if (string.IsNullOrEmpty(idempotencyKey))
            {
                await dbContext.SaveChangesAsync();
                xchangeId = xchange.Id;
            }
            else
            {
                await IdempotencyGuard.StageAsync(dbContext, idempotencyScope, idempotencyKey, xchange.Id);
                (xchangeId, var replayed) =
                    await IdempotencyGuard.SaveAsync(dbContext, idempotencyScope, idempotencyKey, xchange.Id);
                if (replayed) Response.Headers["Idempotent-Replay"] = "true";
            }

            // Answered with an earlier call's exchange instead: this one was never published.
            if (xchangeId != xchange.Id)
            {
                signal?.Dispose();
                signal = null;
            }
        }

        // Routes ran, but none answers this caller: a /sync call is told so now, as the gateway says.
        if (resultSync && answering.Route == null && startedHere && xchangeId == createdId)
        {
            if (xchangeId != null) Response.Headers[ExchangeIdHeader] = xchangeId;
            var (status, body) = GatewayAnswers.Unanswered(apiGateway, caller);
            return new CreatedCall(Answer(status, body, xchangeId));
        }

        return new CreatedCall(null, xchangeId, waitResponse, apiGateway.FailureAnswer, answers.ErrorDetail, partner.Id);

        CreatedCall ChecksFailed(List<string> errors)
        {
            activity.Refused(gatewayApiName, "checks", 400, address);
            return new CreatedCall(BadRequest(new { error = "CHECKS_FAILED", errors }));
        }
    }

    /// <summary>An answer the gateway sets: its status and body, or, with no body, 202 with the exchange id.</summary>
    private IActionResult Answer(int status, string body, string xchangeId)
    {
        if (body == null)
            return status == StatusCodes.Status202Accepted && xchangeId != null ? Accepted(xchangeId) : StatusCode(status);
        var trimmed = body.TrimStart();
        return new ContentResult
        {
            StatusCode = status,
            Content = body,
            ContentType = trimmed.StartsWith('{') || trimmed.StartsWith('[') ? MediaTypeNames.Application.Json : MediaTypeNames.Text.Plain,
        };
    }

    /// <summary>
    /// The values marked secret on the partner and in every global value set, which a shared error masks:
    /// enrichment writes them into the document a mapping error repeats. From the cache, as the call read them.
    /// </summary>
    /// <param name="ranAs">The partner the answered exchange ran as, when a route runs it as another.</param>
    private async Task<IEnumerable<string>> SecretsAsync(int partnerId, int? ranAs = null)
    {
        static IEnumerable<string> Of(IDictionary<string, string> values, IEnumerable<string> secret) =>
            values == null || secret == null
                ? []
                : secret.Select(name => values.TryGetValue(name, out var value) ? value : null).Where(v => v != null);

        var partner = await cache.PartnerByIdAsync(partnerId);
        var other = ranAs is { } id && id != partnerId ? await cache.PartnerByIdAsync(id) : null;
        var sets = await cache.ListGlobalAdapterValuesSetsAsync() ?? [];
        return Of(partner?.AdapterProperties, partner?.SecretProperties)
            .Concat(Of(other?.AdapterProperties, other?.SecretProperties))
            .Concat(sets.SelectMany(s => Of(s.Values, s.SecretProperties)))
            .ToList();
    }

    static async Task<byte[]> ReadBytesAsync(Stream body)
    {
        using var buffer = new MemoryStream();
        await body.CopyToAsync(buffer);
        return buffer.ToArray();
    }

    private async Task<IActionResult> WaitAsync(CreatedCall call)
    {
        var xchangeId = call.XchangeId;
        var waitResponse = call.WaitSeconds;
        using var waited = BitweenTelemetry.Stage("gateway.wait");

        // Each check reads the result itself rather than asking whether there is one and then reading
        // it: one query once it is there, where it was two.
        async Task<XchangeResultReady> ReadResultAsync() => XchangeResultReady.From(
            await dbContext.Set<XchangeResult>().AsNoTracking().FirstOrDefaultAsync(i => i.Id == xchangeId));

        XchangeResultReady ready;
        if (signal != null)
        {
            // The worker's signal, with the database asked only as a backstop: a signal lost to a
            // restart, or a worker on a version that sends none.
            ready = await ResultWait.UntilAsync(signal.Result, ReadResultAsync, waitResponse, HttpContext.RequestAborted);
        }
        else
        {
            // A replayed or dropped call, answered with an exchange this call didn't create: usually
            // finished already, so asked at once, then polled.
            ready = await ReadResultAsync();
            if (ready == null)
                await ResultWait.UntilAsync(async () => (ready = await ReadResultAsync()) != null,
                    waitResponse, HttpContext.RequestAborted);
        }

        if (ready != null)
        {
            switch (ready.Success)
            {
                // A delivered response whose file couldn't be stored has no size, but the signal still
                // brings it when it is small enough to travel; without it there is nothing to read.
                case true when ready.ResponseSize == 0 && ready.Response == null:
                    {
                        return Ok(xchangeId);
                    }
                case true:
                    {
                        // From the signal when it brought the response; from storage when it was too
                        // large to travel, or the backstop found the result.
                        var response = ready.Response ?? await xchangeService.GetFile(xchangeId, XchangeFileType.Response);
                        return new ContentResult
                        {
                            StatusCode = ready.ResponseBad ? 400 : 200,
                            Content = response,
                            ContentType = ready.ResponseContentType ?? MediaTypeNames.Application.Json,
                        };
                    }
                case false:
                {
                    if (call.FailureAnswer == GatewayFailureAnswer.Legacy) return BadRequest();
                    // The retry, if any, is scheduled in the same save as the result, so it is there now.
                    var retryOn = await dbContext.Set<DelayedRetry>().AsNoTracking()
                        .Where(r => r.Id == xchangeId).Select(r => (DateTime?)r.On).FirstOrDefaultAsync();
                    var ran = await dbContext.Set<Xchange>().AsNoTracking()
                        .Where(x => x.Id == xchangeId).Select(x => new { HasMapper = x.MapperId != null, x.PartnerId }).FirstOrDefaultAsync();
                    var hasMapper = ran?.HasMapper ?? false;
                    // Read only when the levels share it: the signal doesn't carry the error.
                    var detail = call.ErrorDetail == SyncErrorDetail.None
                        ? null
                        : GatewayFailureAnswers.Detail(
                            await dbContext.Set<XchangeResult>().AsNoTracking()
                                .Where(r => r.Id == xchangeId).Select(r => r.Exception).FirstOrDefaultAsync(),
                            call.ErrorDetail, await SecretsAsync(call.PartnerId, ran?.PartnerId));
                    var answer = GatewayFailureAnswers.For(call.FailureAnswer, xchangeId, hasMapper,
                        mapped: ready.OutputSize > 0 || ready.OutputName != null, retryOn, detail);
                    return new ObjectResult(answer.Body) { StatusCode = answer.Status };
                }
            }
        }

        return Accepted(xchangeId);
    }
}