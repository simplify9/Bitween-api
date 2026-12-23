using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;

namespace SW.Bitween.Resources.Portal;

/// <summary>
/// Where a partner is connected, and so where they may have their own mapping: the subscriptions
/// that belong to them alone, the API gateways they are attached to, and the bus gateway routes that
/// name them. Each is one subscription, and their mapping of it is used for them alone.
/// </summary>
internal static class PortalPlaces
{
    public record Place(int SubscriptionId, string Via);

    public static async Task<List<Place>> ListAsync(BitweenDbContext db, int partnerId)
    {
        var own = await db.Set<Subscription>().AsNoTracking()
            .Where(s => s.PartnerId == partnerId)
            .Select(s => new Place(s.Id, "Your subscription")).ToListAsync();
        var gateways = await GatewayRoutesFor(db, partnerId)
            .Select(r => new Place(r.SubscriptionId, "API gateway " + r.ApiGateway.Name)).ToListAsync();
        var reached = await db.Set<Route>().AsNoTracking()
            .Where(r => r.PartnerId == partnerId)
            .Select(r => new { r.SubscriptionId, r.AfterSubscriptionId, r.BusGatewayId, Bus = r.BusGateway.Name, Api = r.ApiGateway.Name, After = r.AfterSubscription.Name })
            .ToListAsync();
        // The subscription a Then step runs after is named only when the partner sees it too.
        var seen = own.Concat(gateways).Select(p => p.SubscriptionId).Concat(reached.Select(r => r.SubscriptionId)).ToHashSet();
        var routes = reached.Select(r => new Place(r.SubscriptionId, r.AfterSubscriptionId is not { } after
            ? r.BusGatewayId != null ? "Bus gateway " + r.Bus : "API gateway " + r.Api
            : seen.Contains(after) ? "After " + r.After : "After another subscription")).ToList();

        // One subscription reached two ways is still one mapping.
        return own.Concat(gateways).Concat(routes)
            .GroupBy(p => p.SubscriptionId)
            .Select(g => new Place(g.Key, string.Join(", ", g.Select(p => p.Via).Distinct())))
            .ToList();
    }

    /// <summary>
    /// The API gateway routes a partner's calls run, as its caller: those naming it, and those for every
    /// caller that run what it sends. Not one that runs as another partner - that one's mapping runs.
    /// </summary>
    internal static IQueryable<Route> GatewayRoutesFor(BitweenDbContext db, int partnerId) =>
        db.Set<Route>().AsNoTracking().Where(r =>
            r.ApiGatewayId != null && !r.Inactive && r.PartnerId == null
            && (r.Callers.Any(c => c.PartnerId == partnerId)
                || (!r.Callers.Any() && r.ApiGateway.Callers.Any(c =>
                    c.PartnerId == partnerId && c.DocumentId == r.Subscription.DocumentId))));

    public static async Task<Place> FindAsync(BitweenDbContext db, int partnerId, int subscriptionId) =>
        (await ListAsync(db, partnerId)).FirstOrDefault(p => p.SubscriptionId == subscriptionId)
        ?? throw new SW.PrimitiveTypes.SWNotFoundException(subscriptionId.ToString());

    /// <summary>
    /// Whether the partner can have their own mapping of it: when it maps with the native mapper,
    /// or doesn't map at all. Any other mapper is ours to change.
    /// </summary>
    public static bool Customizable(Subscription subscription) =>
        subscription.MapperId is null || subscription.MapperId == PartnerMappingRules.MapperId;
}
