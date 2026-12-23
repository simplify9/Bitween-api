using System.Linq;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using System.Threading.Tasks;

namespace SW.Bitween.Resources.BusGateways
{
    [HandlerName(nameof(UpdateRoute))]
public class UpdateRoute(BitweenDbContext dbContext, RequestContext requestContext, IInfolinkCache cache, EntryPointRevisions revisions = null)
        : ICommandHandler<int, BusGatewayRouteUpdate, object>
    {
        public async Task<object> Handle(int gatewayId, BusGatewayRouteUpdate model)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.BusGateways.Edit);

            var gateway = await dbContext.Set<BusGateway>()
                .FirstOrDefaultAsync(bg => bg.Id == gatewayId);

            if (gateway == null)
                throw new SWNotFoundException($"BusGateway with Id {gatewayId} not found");

            var route = await dbContext.Set<Route>()
                .FirstOrDefaultAsync(r => r.Id == model.RouteId && r.BusGatewayId == gatewayId);

            if (route == null)
                throw new SWNotFoundException($"Route with Id {model.RouteId} not found in gateway {gatewayId}");

            // Repointing an existing route always names an integration that already exists;
            // defining one inline is only for the route being created.
            if (!model.SubscriptionId.HasValue)
                throw new SWValidationException(GatewayLinkTarget.NeitherGiven,
                    "Pick the integration this route runs.");

            await AddRoute.ValidateSubscription(dbContext, model.SubscriptionId.Value, gateway.DocumentId);
            await AddRoute.ValidatePartner(dbContext, model.PartnerId);

            route.SubscriptionId = model.SubscriptionId.Value;
            route.PartnerId = model.PartnerId;
            route.MatchExpression = model.MatchExpression;
            route.Fallback = model.Fallback;
            RouteFallbacks.Check(route,
                await dbContext.Set<Route>().Where(r => r.BusGatewayId == gatewayId).ToListAsync(), "This gateway");
            // Null keeps the name: callers made before route names existed never send one.
            if (model.Name != null) route.Name = AddRoute.RouteName(model.Name);

            await dbContext.SaveChangesAsync();
            await cache.BroadcastRevoke();
            await (revisions?.RecordAsync(EntryPointKind.BusGateway, gatewayId) ?? System.Threading.Tasks.Task.CompletedTask);
            return null;
        }
    }
}
