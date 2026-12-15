using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.Bitween.Services;
using SW.Bitween.Services.Adapters;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.Portal;

/// <summary>
/// The subscriptions that run for the signed-in partner: their own, the ones a gateway runs for
/// them alongside other partners, and the response subscriptions any of those hand their replies to.
/// </summary>
[HandlerName("subscriptions")]
public class Subscriptions(BitweenDbContext dbContext, RequestContext requestContext) : IQueryHandler<object>
{
    public async Task<object> Handle()
    {
        var caller = await PortalCaller.EnsureAsync(dbContext, requestContext, Model.Permissions.Portal.SubscriptionsView);
        var all = await IdsAsync(dbContext, caller.PartnerId);
        var rows = await (from s in dbContext.Set<Subscription>().AsNoTracking()
                join d in dbContext.Set<Document>() on s.DocumentId equals d.Id
                where all.Contains(s.Id)
                orderby s.Name
                select new PortalSubscriptionRow
                {
                    Id = s.Id,
                    Name = s.Name,
                    Type = s.Type.ToString(),
                    DocumentName = d.Name,
                    Paused = s.Inactive,
                    State = s.Inactive ? "Off" : s.PausedOn != null ? "Paused" : "Running"
                })
            .ToListAsync();

        // How they're connected, for every role that sees the list, not only one that sees mappings.
        var via = (await PortalPlaces.ListAsync(dbContext, caller.PartnerId)).ToDictionary(p => p.SubscriptionId, p => p.Via);
        foreach (var row in rows) row.Via = via.GetValueOrDefault(row.Id);
        return rows;
    }

    /// <summary>The ids of the subscriptions that run for a partner, as listed above.</summary>
    internal static async Task<List<int>> IdsAsync(BitweenDbContext dbContext, int partnerId)
    {
        var owned = await dbContext.Set<Subscription>().AsNoTracking()
            .Where(s => s.PartnerId == partnerId).Select(s => s.Id).ToListAsync();
        var viaGateways = await PortalPlaces.GatewayRoutesFor(dbContext, partnerId)
            .Select(r => r.SubscriptionId).ToListAsync();
        var viaRoutes = await dbContext.Set<Route>().AsNoTracking()
            .Where(r => r.PartnerId == partnerId).Select(r => r.SubscriptionId).ToListAsync();

        // A Then step with no partner of its own runs as the partner of the delivery it follows.
        var reached = owned.Concat(viaGateways).Concat(viaRoutes).Distinct().ToList();
        var responses = await dbContext.Set<Route>().AsNoTracking()
            .Where(r => r.AfterSubscriptionId != null && reached.Contains(r.AfterSubscriptionId.Value) && r.PartnerId == null)
            .Select(r => r.SubscriptionId).ToListAsync();

        return reached.Concat(responses).Distinct().ToList();
    }
}

/// <summary>
/// One of the subscriptions that run for them, step by step, as our subscription page draws it for
/// them: what kind of thing each step is, and none of how it is set up.
/// </summary>
[HandlerName("subscription")]
public class SubscriptionSteps(
    BitweenDbContext dbContext,
    RequestContext requestContext,
    AdapterCatalog catalog,
    NativeAdapterManifests nativeManifests)
    : IQueryHandler<PortalSubscriptionRequest, object>
{
    public async Task<object> Handle(PortalSubscriptionRequest request)
    {
        var caller = await PortalCaller.EnsureAsync(dbContext, requestContext, Model.Permissions.Portal.SubscriptionsView);
        var ids = await Subscriptions.IdsAsync(dbContext, caller.PartnerId);
        if (!ids.Contains(request.Id)) throw new SWNotFoundException(request.Id.ToString());

        var s = await dbContext.Set<Subscription>().AsNoTracking().SingleAsync(x => x.Id == request.Id);
        var documentName = await dbContext.Set<Document>().Where(d => d.Id == s.DocumentId).Select(d => d.Name).SingleAsync();
        // Only names of theirs: a subscription of ours or another partner's stays unnamed.
        var names = await dbContext.Set<Subscription>().AsNoTracking()
            .Where(x => ids.Contains(x.Id)).Select(x => new { x.Id, x.Name }).ToListAsync();
        // Then steps into this one, and out of it.
        var steps = await dbContext.Set<Route>().AsNoTracking()
            .Where(r => r.AfterSubscriptionId != null && (r.AfterSubscriptionId == s.Id || r.SubscriptionId == s.Id))
            .Select(r => new { From = r.AfterSubscriptionId.Value, To = r.SubscriptionId }).ToListAsync();
        var thenTo = names.Where(x => steps.Any(t => t.From == s.Id && t.To == x.Id)).Select(x => x.Name).OrderBy(n => n).ToList();
        var place = (await PortalPlaces.ListAsync(dbContext, caller.PartnerId)).FirstOrDefault(p => p.SubscriptionId == s.Id);
        // A scheduled job's subscription: its receiver and schedules are the job's.
        var job = s.Type == SubscriptionType.Receiving ? await ScheduledJobs.JobLinks.JobOf(dbContext, s.Id) : null;

        return new PortalSubscription
        {
            Id = s.Id,
            Name = s.Name,
            Type = s.Type.ToString(),
            DocumentName = documentName,
            State = s.Inactive ? "Off" : s.PausedOn is not null ? "Paused" : "Running",
            Via = place?.Via,
            RespondsTo = names.Where(x => steps.Any(t => t.From == x.Id && t.To == s.Id)).Select(x => x.Name).OrderBy(n => n).ToList(),
            AggregationOf = names.FirstOrDefault(x => x.Id == s.AggregationForId)?.Name,
            Schedules = (job?.Schedules ?? s.Schedules).Select(x => new ScheduleView
            {
                Backwards = x.Backwards,
                Recurrence = x.Recurrence,
                Days = x.On.Days,
                Hours = x.On.Hours,
                Minutes = x.On.Minutes
            }).ToList(),
            Source = await NameAsync(job?.ReceiverId),
            Validation = await NameAsync(s.ValidatorId),
            Transformation = await NameAsync(s.MapperId),
            Delivery = await NameAsync(s.HandlerId),
            ResponseTo = thenTo.Count == 0 ? null : string.Join(", ", thenTo),
            // Put on the bus whatever Then steps it has: they don't stop it.
            ResponsePublished = !string.IsNullOrEmpty(s.ResponseMessageTypeName),
            MappingHere = place is not null
        };
    }

    /// <summary>What an adapter calls itself, or a name worked out from its id, as our own page shows it.</summary>
    /// <remarks>
    /// Looked up by id, as the manifest endpoint does, rather than by listing the adapter's whole kind
    /// from storage on every request.
    /// </remarks>
    private async Task<string> NameAsync(string adapterId)
    {
        if (string.IsNullOrEmpty(adapterId)) return null;
        var manifest = NativeAdapterDiscoveryService.IsNative(adapterId)
            ? nativeManifests.Get(adapterId)
            : (await catalog.GetAsync(adapterId.ToLowerInvariant()))?.Manifest;
        if (!string.IsNullOrWhiteSpace(manifest?.DisplayName)) return manifest.DisplayName.Trim();
        if (adapterId == "NativeMapper") return "Visual mapper";
        var stripped = adapterId.StartsWith("Native") ? adapterId["Native".Length..] : adapterId;
        return stripped == "" ? adapterId : stripped;
    }
}

/// <summary>
/// The information types of what runs for them, with the names of the values each promotes, for
/// their Exchanges page's filters. Not where in the document a value is read from: that is ours.
/// </summary>
[HandlerName("informationtypes")]
public class InformationTypes(BitweenDbContext dbContext, RequestContext requestContext) : IQueryHandler<object>
{
    public async Task<object> Handle()
    {
        var caller = await PortalCaller.EnsureAsync(dbContext, requestContext, Model.Permissions.Portal.ExchangesView);
        var ids = await Subscriptions.IdsAsync(dbContext, caller.PartnerId);
        // The ids first: told apart by id rather than by every column, some of which are JSON.
        var documentIds = await dbContext.Set<Subscription>().AsNoTracking()
            .Where(s => ids.Contains(s.Id)).Select(s => s.DocumentId).Distinct().ToListAsync();
        var documents = await dbContext.Set<Document>().AsNoTracking()
            .Where(d => documentIds.Contains(d.Id)).ToListAsync();
        return documents.OrderBy(d => d.Name).Select(d => new PortalInformationType
        {
            Id = d.Id,
            Name = d.Name,
            Code = d.Code,
            PromotedPropertyKeys = (d.PromotedProperties ?? new Dictionary<string, string>()).Keys.ToList()
        }).ToList();
    }
}
