using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using System.Linq;
using System.Threading.Tasks;

namespace SW.Bitween.Resources.ApiGateways
{
    /// <summary>
    /// Repoints a partner's attachment, as before routes: the route that answers it, for it alone,
    /// runs this subscription instead - or one is added. Also sets its sync answers.
    /// </summary>
    [HandlerName(nameof(UpdatePartner))]
    public class UpdatePartner(BitweenDbContext dbContext, RequestContext requestContext)
        : ICommandHandler<int, ApiGatewayPartnerCreate, object>
    {
        public async Task<object> Handle(int gatewayId, ApiGatewayPartnerCreate model)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.ApiGateways.Edit);

            var gateway = await GatewayRouting.Load(dbContext, gatewayId);
            // Repointing always names an integration that already exists; defining one inline is
            // only for the attachment being created.
            if (!model.SubscriptionId.HasValue)
                throw new SWValidationException(GatewayLinkTarget.NeitherGiven, "Pick the integration this partner runs.");
            var subscription = await GatewayRouting.RunnableSubscription(dbContext, model.SubscriptionId.Value);

            var caller = gateway.Callers.FirstOrDefault(c => c.PartnerId == model.PartnerId)
                         ?? throw new SWNotFoundException($"Partner with Id {model.PartnerId} not found in gateway {gatewayId}");

            var own = gateway.Routes
                .Where(r => r.Callers.Count == 1 && r.Callers.First().PartnerId == model.PartnerId)
                .OrderByDescending(r => r.AnswersCaller).ThenBy(r => r.Inactive).ThenBy(r => r.Id)
                .ToList();
            var route = own.FirstOrDefault();
            // Its only route moving to another type takes the partner with it.
            if (subscription.DocumentId != caller.DocumentId
                && gateway.Routes.Count(r => r.Callers.Any(c => c.PartnerId == model.PartnerId)) <= 1)
                caller.DocumentId = subscription.DocumentId;

            if (route == null)
            {
                route = new Route { ApiGatewayId = gatewayId, AnswersCaller = true };
                GatewayRouting.SetCallers(route, [model.PartnerId]);
                gateway.Routes.Add(route);
                dbContext.Add(route);
            }
            route.SubscriptionId = subscription.Id;
            route.Subscription = subscription;
            SyncAnswerLevels.Apply(caller, model.SyncAnswers);

            await GatewayRouting.Check(dbContext, gateway, route, subscription.DocumentId);
            await dbContext.SaveChangesAsync();
            return null;
        }
    }
}
