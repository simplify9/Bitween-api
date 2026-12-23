using System.Collections.Generic;
using System.Linq;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;

namespace SW.Bitween.IntegrationTests;

/// <summary>
/// An API gateway's callers and routes for tests that build one in the database: each partner a caller
/// sending its subscription's type, with a route of its own that answers it - what an attachment was.
/// </summary>
public static class GatewayLinks
{
    public static List<ApiGatewayCaller> Callers(params (int PartnerId, Subscription Subscription)[] links) =>
        links.GroupBy(l => l.PartnerId)
            .Select(g => new ApiGatewayCaller { PartnerId = g.Key, DocumentId = g.First().Subscription.DocumentId })
            .ToList();

    public static List<Route> Routes(params (int PartnerId, Subscription Subscription)[] links) =>
        links.Select(l =>
        {
            var route = new Route { SubscriptionId = l.Subscription.Id, AnswersCaller = true };
            route.Callers.Add(new RouteCaller { Route = route, PartnerId = l.PartnerId });
            return route;
        }).ToList();
}
