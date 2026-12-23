using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Services;
using SW.PrimitiveTypes;

namespace SW.Bitween;

public class RevokeCacheMessage
{
}

public class InMemoryBitweenCache(IMemoryCache memoryCache, IServiceScopeFactory ssf,
    ILogger<InMemoryBitweenCache> logger) : IInfolinkCache
{
    private readonly IMemoryCache _cache = memoryCache ?? throw new ArgumentNullException(nameof(memoryCache));
    private readonly IServiceScopeFactory _ssf = ssf ?? throw new ArgumentNullException(nameof(ssf));
    private readonly ILogger<InMemoryBitweenCache> _logger = logger ?? throw new ArgumentNullException(nameof(logger));

    /// <summary>How many times <see cref="Load"/> re-reads before publishing regardless.</summary>
    private const int MaxLoadAttempts = 3;

    /// <summary>Bumped by every <see cref="Revoke"/>, so a load can tell one overtook it.</summary>
    private long _generation;

    /// <summary>
    /// Reads every cached set from the database and publishes it.
    /// </summary>
    /// <remarks>
    /// The seven reads take time, and <see cref="Revoke"/> runs on the bus consumer thread against
    /// this same singleton. A revoke landing between the reads and the writes is revoking the
    /// snapshot those reads just took - the write it announces happened after they began - so
    /// publishing it anyway would reinstate the staleness the revoke existed to clear, for the
    /// full ten minutes. Hence the generation check: read again rather than publish a snapshot
    /// that is already known to be behind.
    ///
    /// Callers rely on this having populated the cache by the time it returns, so the last attempt
    /// publishes regardless. Two revokes landing inside one set of reads is already unlikely; three
    /// means the system is revoking continuously, and making progress matters more than the last
    /// few milliseconds of freshness.
    /// </remarks>
    private async Task Load()
    {
        for (var attempt = 0; ; attempt++)
        {
            var generation = Volatile.Read(ref _generation);

            using var scope = _ssf.CreateScope();
            var repo = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            _logger.LogInformation("Loading documents and subscriptions to cache");
            // With its retry policy, so a success can tell without a query whether there is a budget
            // to give back (TryClearingRetryBudgetAfterSuccess).
            var cachedSubscriptions = await repo.Set<Subscription>().Include(s=>s.WorkGroup)
                .Include(s => s.RetryPolicy)
                .AsNoTracking().Where(i => !i.Inactive).ToArrayAsync();
            var cachedDocuments = await repo.Set<Document>().AsNoTracking().ToArrayAsync();
            var cachedNotifiers = await repo.Set<Notifier>().Where(i => !i.Inactive).AsNoTracking().ToArrayAsync();
            var cachedChannels = await repo.Set<NotificationChannel>().AsNoTracking().ToArrayAsync();
            var cachedWorkGroups = await repo.Set<WorkGroup>().AsNoTracking().ToArrayAsync();
            var cachedGlobalValues = await repo.Set<GlobalAdapterValuesSet>().AsNoTracking().ToArrayAsync();
            var cachedBusGateways = await repo.Set<BusGateway>().Include(g => g.Routes).AsNoTracking().ToArrayAsync();
            // Every delivery reads its subscription's Then steps.
            var cachedThen = (await repo.Set<Route>().AsNoTracking().Where(r => r.AfterSubscriptionId != null)
                    .OrderBy(r => r.Id).ToArrayAsync())
                .GroupBy(r => r.AfterSubscriptionId!.Value).ToDictionary(g => g.Key, g => g.ToArray());
            // Partners with their keys, and API gateways with their callers and routes: every gateway
            // call and every exchange with a partner read these from the database.
            var cachedPartners = await repo.Set<Partner>().AsNoTracking().ToArrayAsync();
            var cachedApiGateways = await repo.Set<ApiGateway>().Include(g => g.Callers)
                .Include(g => g.Routes.OrderBy(r => r.Id)).ThenInclude(r => r.Callers)
                .AsSplitQuery().AsNoTracking().ToArrayAsync();
            // A partner's mapping that reads a global value ours no longer sends is set aside, and the
            // partner gets ours, until they change theirs. Checked here because every change to a
            // subscription or a partner mapping reloads this.
            var partnerMappings = await repo.Set<PartnerMapping>().AsNoTracking().ToArrayAsync();
            var mappedIds = partnerMappings.Select(m => m.SubscriptionId).Distinct().ToList();
            var oursById = await repo.Set<Subscription>().AsNoTracking()
                .Where(s => mappedIds.Contains(s.Id))
                .ToDictionaryAsync(s => s.Id, s => s.MapperProperties);
            var partnersById = cachedPartners.ToDictionary(p => p.Id);
            // Every delivery a route started is checked against its entry point's checks. Only the
            // checks of a job, not its receiver settings, which hold secrets.
            var jobChecks = await repo.Set<Domain.ScheduledJobs.ScheduledJob>().AsNoTracking()
                .Select(j => new
                {
                    Checks = new StoredEntryChecks { Name = j.Name, SchemaCheck = j.SchemaCheck, CheckRules = j.CheckRules },
                    RouteIds = j.Routes.Select(r => r.Id).ToList(),
                })
                .ToArrayAsync();
            var routeEntries = new Dictionary<int, RouteEntry>();
            foreach (var g in cachedBusGateways)
            {
                var checks = new RouteEntry(RouteEntryKind.BusGateway, EntryCheck.For(g));
                foreach (var r in g.Routes ?? []) routeEntries[r.Id] = checks;
            }
            foreach (var r in cachedApiGateways.SelectMany(g => g.Routes ?? []))
                routeEntries[r.Id] = new RouteEntry(RouteEntryKind.ApiGateway, null);
            foreach (var j in jobChecks)
            {
                var checks = new RouteEntry(RouteEntryKind.ScheduledJob, EntryCheck.For(j.Checks));
                foreach (var id in j.RouteIds) routeEntries[id] = checks;
            }
            foreach (var r in cachedThen.Values.SelectMany(steps => steps))
                routeEntries[r.Id] = new RouteEntry(RouteEntryKind.ThenStep, EffectiveChecks.SchemaOnly);
            // And one reading a partner property they may no longer see, which ours doesn't read.
            var cachedPartnerMappings = partnerMappings
                .Where(m => PartnerMappingRules.Fits(m, oursById.GetValueOrDefault(m.SubscriptionId),
                    PartnerPortalAccess.VisibleKeys(partnersById.GetValueOrDefault(m.PartnerId))))
                .ToDictionary(m => (m.SubscriptionId, m.PartnerId));
            foreach (var caller in cachedApiGateways.SelectMany(g => g.Callers ?? []))
                caller.Partner = partnersById.GetValueOrDefault(caller.PartnerId);

            if (Volatile.Read(ref _generation) != generation && attempt < MaxLoadAttempts - 1)
            {
                _logger.LogInformation("Cache was revoked while loading; reading again");
                continue;
            }

            var span = TimeSpan.FromMinutes(10);
            _cache.Set(nameof(Document), cachedDocuments, span);

            _cache.Set(nameof(Subscription), cachedSubscriptions, span);
            _cache.Set(nameof(Notifier), cachedNotifiers, span);
            _cache.Set(nameof(NotificationChannel), cachedChannels, span);
            _cache.Set(nameof(WorkGroup), cachedWorkGroups, span);
            _cache.Set(nameof(GlobalAdapterValuesSet), cachedGlobalValues, span);
            _cache.Set(nameof(BusGateway), cachedBusGateways, span);
            _cache.Set(ThenKey, cachedThen, span);
            _cache.Set(nameof(Partner), partnersById, span);
            _cache.Set(nameof(ApiGateway), cachedApiGateways, span);
            _cache.Set(nameof(PartnerMapping), cachedPartnerMappings, span);
            _cache.Set(nameof(RouteEntry), routeEntries, span);
            return;
        }
    }

    public async Task<Subscription[]> ListSubscriptionsByDocumentAsync(int documentId)
    {
        if (!_cache.TryGetValue(nameof(Subscription), out Subscription[] cachedSubscriptions))
        {
            await Load();
            return _cache.Get<Subscription[]>(nameof(Subscription)).Where(sub => sub.DocumentId == documentId).ToArray();
        }

        return cachedSubscriptions.Where(sub => sub.DocumentId == documentId).ToArray();
    }

    /// <summary>A cached set, loading every set first when it has expired or been revoked.</summary>
    private async Task<T> Cached<T>(string name)
    {
        // A revoke can clear the sets between the load storing them and this reading them back: then
        // it loads again, rather than handing back nothing.
        for (var attempt = 0; ; attempt++)
        {
            if (_cache.TryGetValue(name, out T cached)) return cached;
            if (attempt == MaxLoadAttempts) throw new InvalidOperationException($"The cached {name} kept being cleared while it loaded.");
            await Load();
        }
    }

    public async Task<Document[]> ListDocumentsAsync() => await Cached<Document[]>(nameof(Document));

    public async Task<PartnerMapping> PartnerMappingAsync(int subscriptionId, int partnerId) =>
        (await Cached<Dictionary<(int, int), PartnerMapping>>(nameof(PartnerMapping)))
        .GetValueOrDefault((subscriptionId, partnerId));

    public async Task<Partner> PartnerByIdAsync(int partnerId) =>
        (await Cached<Dictionary<int, Partner>>(nameof(Partner)))
        .GetValueOrDefault(partnerId);

    public async Task<Partner[]> ListPartnersAsync() =>
        (await Cached<Dictionary<int, Partner>>(nameof(Partner))).Values.ToArray();

    public async Task<ApiGateway> ApiGatewayByUrlNameAsync(string urlName)
    {
        var gateways = await Cached<ApiGateway[]>(nameof(ApiGateway));
        // The exact name first, as the unique index answered it; then ignoring case, for rows saved
        // before names had to be lowercase.
        return gateways.FirstOrDefault(g => g.UrlName == urlName)
               ?? gateways.FirstOrDefault(g => string.Equals(g.UrlName, urlName, StringComparison.OrdinalIgnoreCase));
    }

    const string ThenKey = "Then";

    public async Task<IReadOnlySet<int>> BusGatewaysFedByAsync(int documentId, int? brokerGatewayId) =>
        brokerGatewayId is { } id
            ? new HashSet<int> { id }
            : (await Cached<BusGateway[]>(nameof(BusGateway)))
            .Where(g => g.DocumentId == documentId && g.DataSourceId == null).Select(g => g.Id).ToHashSet();

    public async Task<RouteEntry> RouteEntryAsync(int routeId) =>
        (await Cached<Dictionary<int, RouteEntry>>(nameof(RouteEntry))).GetValueOrDefault(routeId);

    public async Task<Route[]> ListThenStepsAsync(int subscriptionId) =>
        (await Cached<Dictionary<int, Route[]>>(ThenKey)).GetValueOrDefault(subscriptionId) ?? [];

    public Task<Route[]> ListBusGatewayRoutesByDocumentAsync(int documentId) =>
        ListBusGatewayRoutesByDocumentAsync(documentId, null);

    public async Task<Route[]> ListBusGatewayRoutesByDocumentAsync(int documentId, IReadOnlySet<int> alsoSwitchedOff)
    {
        if (!_cache.TryGetValue(nameof(BusGateway), out BusGateway[] cachedBusGateways))
        {
            await Load();
            cachedBusGateways = _cache.Get<BusGateway[]>(nameof(BusGateway));
        }

        // A deactivated gateway offers no routes, which is the whole of what deactivating
        // one means on the bus side: the message still publishes, this gateway just stops
        // being one of the places it lands.
        return cachedBusGateways
            .Where(g => g.DocumentId == documentId && (!g.Inactive || alsoSwitchedOff?.Contains(g.Id) == true))
            .SelectMany(g => g.Routes ?? Enumerable.Empty<Route>())
            .ToArray();
    }

    public async Task<Notifier[]> ListNotifiersAsync()
    {
        if (!_cache.TryGetValue(nameof(Notifier), out Notifier[] cachedNotifiers))
        {
            await Load();
            return _cache.Get<Notifier[]>(nameof(Notifier));
            
        }

        return cachedNotifiers;
    }

    public async Task<NotificationChannel> NotificationChannelByIdAsync(int channelId)
    {
        if (!_cache.TryGetValue(nameof(NotificationChannel), out NotificationChannel[] cachedChannels))
        {
            await Load();
            cachedChannels = _cache.Get<NotificationChannel[]>(nameof(NotificationChannel));
        }

        return cachedChannels.FirstOrDefault(c => c.Id == channelId);
    }

    public async Task<Subscription> SubscriptionByIdAsync(int subscriptionId)
    {
        if (!_cache.TryGetValue(nameof(Subscription), out Subscription[] cachedSubscriptions))
        {
            await Load();
            return _cache.Get<Subscription[]>(nameof(Subscription)).FirstOrDefault(sub => sub.Id == subscriptionId);
        }

        return cachedSubscriptions.FirstOrDefault(sub => sub.Id == subscriptionId);
    }

    public async Task<Document> DocumentByIdAsync(int documentId)
    {
        if (!_cache.TryGetValue(nameof(Document), out Document[] cachedDocuments))
        {
            await Load();
            return _cache.Get<Document[]>(nameof(Document)).FirstOrDefault(d => d.Id == documentId);
        }

        return cachedDocuments.FirstOrDefault(d => d.Id == documentId);
    }

    public async Task<Document> DocumentByNameAsync(string documentName)
    {
        if (!_cache.TryGetValue(nameof(Document), out Document[] cachedDocuments))
        {
            await Load();
            return _cache.Get<Document[]>(nameof(Document)).FirstOrDefault(d =>
                string.Equals(d.Name, documentName, StringComparison.CurrentCultureIgnoreCase));
        }

        return cachedDocuments.FirstOrDefault(d =>
            string.Equals(d.Name, documentName, StringComparison.CurrentCultureIgnoreCase));
    }

    public async Task BroadcastRevoke()
    {
        // This is a best-effort cache-refresh signal, not part of the write
        // itself - a dozen command handlers across Subscriptions/WorkGroups/
        // BusGateways/Documents call this right after SaveChangesAsync, and an
        // unhandled failure here (e.g. the RabbitMQ connection being down)
        // must not turn an already-successful write into a 500 response.
        try
        {
            using var scope = _ssf.CreateScope();
            var broadcast = scope.ServiceProvider.GetRequiredService<IBroadcast>();
            await broadcast.Broadcast(new RevokeCacheMessage());
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to broadcast cache revoke; cached reads may stay stale until they expire.");
        }
    }

    public async Task<WorkGroup[]> ListWorkGroupsAsync()
    {
        if (!_cache.TryGetValue(nameof(WorkGroup), out WorkGroup[] cachedWorkGroups))
        {
            await Load();
            return _cache.Get<WorkGroup[]>(nameof(WorkGroup));
        }

        return cachedWorkGroups;
    }

    public async Task<WorkGroup> WorkGroupByIdAsync(int workGroupId)
    {
        if (!_cache.TryGetValue(nameof(WorkGroup), out WorkGroup[] cachedWorkGroups))
        {
            await Load();
            return _cache.Get<WorkGroup[]>(nameof(WorkGroup)).FirstOrDefault(wg => wg.Id == workGroupId);
        }

        return cachedWorkGroups.FirstOrDefault(wg => wg.Id == workGroupId);
    }
    public async Task<WorkGroup> WorkGroupBySubscriptionIdAsync(int subscriptionId)
    {
        var subscription = await SubscriptionByIdAsync(subscriptionId);
        if (subscription?.WorkGroupId == null)
            return null;

        return await WorkGroupByIdAsync(subscription.WorkGroupId.Value);
    }

    public async Task<GlobalAdapterValuesSet> GlobalAdapterValuesSetById(string globalAdapterValuesSetId)
    {
        if (!_cache.TryGetValue(nameof(GlobalAdapterValuesSet), out GlobalAdapterValuesSet[] cachedGlobalValues))
        {
            await Load();
            return _cache.Get<GlobalAdapterValuesSet[]>(nameof(GlobalAdapterValuesSet)).FirstOrDefault(gav => gav.Id == globalAdapterValuesSetId);
        }

        return cachedGlobalValues.FirstOrDefault(gav => gav.Id == globalAdapterValuesSetId);
    }

    public async Task<GlobalAdapterValuesSet[]> ListGlobalAdapterValuesSetsAsync()
    {
        if (!_cache.TryGetValue(nameof(GlobalAdapterValuesSet), out GlobalAdapterValuesSet[] cachedGlobalValues))
        {
            await Load();
            return _cache.Get<GlobalAdapterValuesSet[]>(nameof(GlobalAdapterValuesSet));
        }

        return cachedGlobalValues;
    }

    public void Revoke()
    {
        // Before the removals, so a load that reads after this sees the new value and a load that
        // read before it is discarded. Bumping afterwards would leave a window where a load could
        // both miss the removal and match the generation.
        Interlocked.Increment(ref _generation);

        _cache.Remove(nameof(Subscription));
        _cache.Remove(nameof(Notifier));
        _cache.Remove(nameof(NotificationChannel));
        _cache.Remove(nameof(Document));
        _cache.Remove(nameof(WorkGroup));
        _cache.Remove(nameof(BusGateway));
        _cache.Remove(ThenKey);
        _cache.Remove(nameof(Partner));
        _cache.Remove(nameof(ApiGateway));
        _cache.Remove(nameof(PartnerMapping));
        _cache.Remove(nameof(RouteEntry));
        // Load() caches this one too. Leaving it out here meant no write of any kind could
        // clear a global value: it sat for its full ten minutes regardless.
        _cache.Remove(nameof(GlobalAdapterValuesSet));
    }
}