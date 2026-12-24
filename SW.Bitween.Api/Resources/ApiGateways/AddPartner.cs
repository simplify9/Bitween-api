using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using System.Linq;
using System.Threading.Tasks;
using SW.Bitween.Resources.Subscriptions;

namespace SW.Bitween.Resources.ApiGateways
{
    /// <summary>
    /// Attaches a partner to a subscription, as before routes: makes the partner a caller sending the
    /// subscription's type, and adds a route for it alone. Its first route answers its /sync calls.
    /// </summary>
    [HandlerName(nameof(AddPartner))]
    public class AddPartner(BitweenDbContext dbContext, RequestContext requestContext,
        AdapterRequirements adapterRequirements, EntryPointRevisions revisions = null) : ICommandHandler<int, ApiGatewayPartnerCreate, object>
    {
        public async Task<object> Handle(int gatewayId, ApiGatewayPartnerCreate model)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.ApiGateways.Edit);
            // An attachment that brings its own subscription creates one, so it needs what creating one needs.
            if (model.NewIntegration != null)
                await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.Create);

            var gateway = await GatewayRouting.Load(dbContext, gatewayId);
            InlineIntegration.EnsureExactlyOne(model.SubscriptionId, model.NewIntegration);
            await GatewayRouting.EnsurePartner(dbContext, model.PartnerId);

            var route = new Route { ApiGatewayId = gatewayId };
            int documentId;
            if (model.NewIntegration != null)
            {
                // Staged, not saved: the route takes its foreign key from the subscription EF is
                // tracking, so both land on the one save below or not at all. An API gateway is not
                // bound to an information type, so this one comes from the caller.
                documentId = model.NewIntegration.DocumentId;
                route.Subscription = await InlineIntegration.Stage(dbContext, adapterRequirements,
                    model.NewIntegration, documentId, SubscriptionType.GatewayApiCall);
            }
            else
            {
                var subscription = await GatewayRouting.RunnableSubscription(dbContext, model.SubscriptionId!.Value);
                if (gateway.Routes.Any(r => r.SubscriptionId == subscription.Id
                                            && r.Callers.Count == 1 && r.Callers.First().PartnerId == model.PartnerId))
                    throw new SWException("Partner already exists in this gateway");
                documentId = subscription.DocumentId;
                route.SubscriptionId = subscription.Id;
            }

            var caller = gateway.Callers.FirstOrDefault(c => c.PartnerId == model.PartnerId);
            if (caller == null)
            {
                caller = new ApiGatewayCaller { ApiGatewayId = gatewayId, PartnerId = model.PartnerId, DocumentId = documentId };
                gateway.Callers.Add(caller);
                dbContext.Add(caller);
            }
            SyncAnswerLevels.Apply(caller, model.SyncAnswers);

            GatewayRouting.SetCallers(route, [model.PartnerId]);
            // Its first route answers it; a later one runs beside it.
            route.AnswersCaller = !gateway.Routes.Any(r => r.AnswersCaller && !r.Inactive
                && GatewayRouting.Served(gateway, r, r.Subscription?.DocumentId ?? documentId).Any(c => c.PartnerId == model.PartnerId));
            await GatewayRouting.Check(dbContext, gateway, route, documentId);
            gateway.Routes.Add(route);
            dbContext.Add(route);

            await dbContext.SaveChangesAsync();
            await (revisions?.RecordAsync(EntryPointKind.ApiGateway, gatewayId, model.NewIntegration != null ? route.Subscription : null) ?? System.Threading.Tasks.Task.CompletedTask);
            return null;
        }
    }
}
