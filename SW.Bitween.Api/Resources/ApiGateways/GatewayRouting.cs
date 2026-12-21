using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.ApiGateways;

/// <summary>
/// The rules an API gateway's callers and routes keep, shared by the route and caller endpoints and
/// by the attachment endpoints written before routes, which are translated onto them.
/// </summary>
internal static class GatewayRouting
{
    /// <summary>The gateway with its callers and routes, tracked for a change.</summary>
    public static async Task<ApiGateway> Load(BitweenDbContext dbContext, int gatewayId) =>
        await dbContext.Set<ApiGateway>()
            .Include(g => g.Callers)
            .Include(g => g.Routes).ThenInclude(r => r.Callers)
            .Include(g => g.Routes).ThenInclude(r => r.Subscription)
            .AsSplitQuery()
            .FirstOrDefaultAsync(g => g.Id == gatewayId)
        ?? throw new SWNotFoundException($"ApiGateway with Id {gatewayId} not found");

    /// <summary>A subscription a gateway route can run: one of the GatewayApiCall type.</summary>
    public static async Task<Subscription> RunnableSubscription(BitweenDbContext dbContext, int subscriptionId)
    {
        var subscription = await dbContext.Set<Subscription>().FirstOrDefaultAsync(s => s.Id == subscriptionId)
                           ?? throw new SWNotFoundException($"Subscription with Id {subscriptionId} not found");
        if (subscription.Type != SubscriptionType.GatewayApiCall)
            throw new SWException($"Subscription must be of type GatewayApiCall. Current type: {subscription.Type}");
        return subscription;
    }

    public static async Task EnsurePartner(BitweenDbContext dbContext, int partnerId)
    {
        if (!await dbContext.Set<Partner>().AnyAsync(p => p.Id == partnerId))
            throw new SWNotFoundException($"Partner with Id {partnerId} not found");
    }

    /// <summary>Makes the route's callers these partners, keeping the rows that stay.</summary>
    public static void SetCallers(Route route, IEnumerable<int> partnerIds)
    {
        var wanted = (partnerIds ?? []).Distinct().ToList();
        foreach (var gone in route.Callers.Where(c => !wanted.Contains(c.PartnerId)).ToList())
            route.Callers.Remove(gone);
        foreach (var id in wanted.Where(id => route.Callers.All(c => c.PartnerId != id)))
            route.Callers.Add(new RouteCaller { Route = route, PartnerId = id });
    }

    /// <summary>The callers a route runs for: those it names, or every caller of its subscription's type.</summary>
    public static IEnumerable<ApiGatewayCaller> Served(ApiGateway gateway, Route route, int documentId) =>
        route.Callers.Count == 0
            ? gateway.Callers.Where(c => c.DocumentId == documentId)
            : gateway.Callers.Where(c => route.Callers.Any(rc => rc.PartnerId == c.PartnerId));

    /// <summary>
    /// What a route on this gateway has to be: for its gateway's callers, running what they send, and
    /// the only route answering any of them.
    /// </summary>
    public static async Task Check(BitweenDbContext dbContext, ApiGateway gateway, Route route, int documentId)
    {
        foreach (var named in route.Callers)
        {
            var caller = gateway.Callers.FirstOrDefault(c => c.PartnerId == named.PartnerId)
                         ?? throw new SWValidationException("NOT_A_CALLER",
                             $"Partner {named.PartnerId} doesn't call this gateway. Add it as a caller first.");
            if (caller.DocumentId != documentId)
                throw new SWValidationException("CALLER_TYPE_MISMATCH",
                    $"{await PartnerName(dbContext, caller.PartnerId)} sends a different information type on this gateway " +
                    "than the subscription this route runs carries.");
        }

        // One fallback per caller: two that would both take a caller's leftover calls can't be told apart.
        if (route.Fallback)
        {
            RouteFallbacks.Check(route, [], "This gateway");
            var served = Served(gateway, route, documentId).Select(c => c.PartnerId).ToHashSet();
            foreach (var other in gateway.Routes.Where(r => r != route && r.Fallback))
            {
                var both = Served(gateway, other, other.Subscription?.DocumentId ?? documentId)
                    .Select(c => c.PartnerId).FirstOrDefault(served.Contains);
                if (both != 0)
                    throw new SWValidationException(RouteFallbacks.TwoFallbacks,
                        $"{await PartnerName(dbContext, both)} already has a fallback route on this gateway. " +
                        "Only one can take what nothing else took.");
            }
        }

        if (!route.AnswersCaller || route.Inactive) return;
        // Two for every caller of one type clash on the first such caller, even before there is one.
        if (route.Callers.Count == 0 && gateway.Routes.FirstOrDefault(r => r != route && r.AnswersCaller && !r.Inactive
                && r.Callers.Count == 0 && (r.Subscription?.DocumentId ?? documentId) == documentId) is { } twin)
            throw new SWValidationException("TWO_ANSWERING_ROUTES",
                $"Another route for every caller of this type already answers them{(twin.Name != null ? $" ({twin.Name})" : "")}. A /sync call gets one answer.");
        var mine = Served(gateway, route, documentId).Select(c => c.PartnerId).ToHashSet();
        foreach (var other in gateway.Routes.Where(r => r != route && r.AnswersCaller && !r.Inactive))
        {
            var theirs = Served(gateway, other, other.Subscription?.DocumentId ?? documentId).Select(c => c.PartnerId);
            var both = theirs.FirstOrDefault(mine.Contains);
            if (both != 0)
                throw new SWValidationException("TWO_ANSWERING_ROUTES",
                    $"{await PartnerName(dbContext, both)} already has a route that answers it on this gateway" +
                    $"{(other.Name != null ? $" ({other.Name})" : "")}. A /sync call gets one answer.");
        }
    }

    /// <summary>
    /// Makes <paramref name="route"/> the one answering its callers: every other running route that
    /// answers any of them stops answering. Nothing happens unless the route answers and runs.
    /// </summary>
    public static void TakeAnswer(ApiGateway gateway, Route route, int documentId)
    {
        if (!route.AnswersCaller || route.Inactive) return;
        var mine = Served(gateway, route, documentId).Select(c => c.PartnerId).ToHashSet();
        foreach (var other in gateway.Routes.Where(r => r != route && r.AnswersCaller && !r.Inactive))
        {
            var otherType = other.Subscription?.DocumentId ?? documentId;
            // Two for every caller of one type clash even before there is a caller.
            var twins = route.Callers.Count == 0 && other.Callers.Count == 0 && otherType == documentId;
            if (twins || Served(gateway, other, otherType).Any(c => mine.Contains(c.PartnerId)))
                other.AnswersCaller = false;
        }
    }

    /// <summary>Takes a partner off the gateway: its caller row, and it off every route; a route left for no one goes.</summary>
    public static void RemoveCaller(BitweenDbContext dbContext, ApiGateway gateway, ApiGatewayCaller caller)
    {
        foreach (var route in gateway.Routes.Where(r => r.Callers.Any(c => c.PartnerId == caller.PartnerId)).ToList())
        {
            route.Callers.Remove(route.Callers.First(c => c.PartnerId == caller.PartnerId));
            // Left with none, it would be for every caller - more than anyone asked for.
            if (route.Callers.Count == 0)
            {
                gateway.Routes.Remove(route);
                dbContext.Remove(route);
            }
        }
        gateway.Callers.Remove(caller);
        dbContext.Remove(caller);
    }

    /// <summary>
    /// The gateway as attachments, for clients written before routes - config files, the mirror, older
    /// SDKs: one row per caller, naming the subscription that answers it (else its first route's), as
    /// an attachment named the one subscription a partner ran. A caller with no route isn't listed.
    /// Needs the gateway's callers with their partners and routes with their subscriptions.
    /// </summary>
    public static List<ApiGatewayPartnerDto> Attachments(ApiGateway gateway, ISet<(int SubscriptionId, int PartnerId)> own) =>
        gateway.Callers
            .Select(c => (Caller: c, Route: gateway.Routes
                .Where(r => Served(gateway, r, r.Subscription?.DocumentId ?? 0).Contains(c))
                .OrderByDescending(r => r.AnswersCaller).ThenBy(r => r.Inactive).ThenBy(r => r.Id)
                .FirstOrDefault()))
            .Where(x => x.Route != null)
            .Select(x => new ApiGatewayPartnerDto
            {
                PartnerId = x.Caller.PartnerId,
                SubscriptionId = x.Route.SubscriptionId,
                PartnerName = x.Caller.Partner?.Name,
                SubscriptionName = x.Route.Subscription?.Name,
                PartnerLoginIdentity = x.Caller.Partner?.LoginIdentity,
                OwnMapping = own?.Contains((x.Route.SubscriptionId, x.Caller.PartnerId)) == true,
                SyncAnswers = SyncAnswerLevels.Read(x.Caller),
            })
            .ToList();

    private static async Task<string> PartnerName(BitweenDbContext dbContext, int partnerId) =>
        await dbContext.Set<Partner>().Where(p => p.Id == partnerId).Select(p => p.Name).FirstOrDefaultAsync()
        ?? $"Partner {partnerId}";
}
