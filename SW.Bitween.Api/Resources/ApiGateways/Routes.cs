using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.Bitween.Resources.Subscriptions;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.ApiGateways
{
    /// <summary>Adds a route: which callers it is for, when it runs, and the subscription it runs.</summary>
    [HandlerName(nameof(AddRoute))]
    public class AddRoute(BitweenDbContext dbContext, RequestContext requestContext,
        AdapterRequirements adapterRequirements, EntryPointRevisions revisions = null) : ICommandHandler<int, ApiGatewayRouteCreate, object>
    {
        public async Task<object> Handle(int gatewayId, ApiGatewayRouteCreate model)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.ApiGateways.Edit);
            if (model.NewIntegration != null)
                await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.Create);

            var gateway = await GatewayRouting.Load(dbContext, gatewayId);
            InlineIntegration.EnsureExactlyOne(model.SubscriptionId, model.NewIntegration);
            if (model.PartnerId is { } runsAs) await GatewayRouting.EnsurePartner(dbContext, runsAs);

            var route = new Route
            {
                ApiGatewayId = gatewayId,
                Name = BusGateways.AddRoute.RouteName(model.Name),
                PartnerId = model.PartnerId,
                MatchExpression = model.MatchExpression,
                AnswersCaller = model.AnswersCaller,
                Inactive = model.Inactive,
                Fallback = model.Fallback,
            };
            GatewayRouting.SetCallers(route, model.Callers);

            int documentId;
            if (model.NewIntegration != null)
            {
                documentId = model.NewIntegration.DocumentId;
                route.Subscription = await InlineIntegration.Stage(dbContext, adapterRequirements, model.NewIntegration,
                    documentId, SubscriptionType.GatewayApiCall);
            }
            else
            {
                var subscription = await GatewayRouting.RunnableSubscription(dbContext, model.SubscriptionId!.Value);
                documentId = subscription.DocumentId;
                route.SubscriptionId = subscription.Id;
            }

            if (model.TakeAnswer) GatewayRouting.TakeAnswer(gateway, route, documentId);
            await GatewayRouting.Check(dbContext, gateway, route, documentId);
            gateway.Routes.Add(route);
            dbContext.Add(route);
            await dbContext.SaveChangesAsync();
            await (revisions?.RecordAsync(EntryPointKind.ApiGateway, gatewayId, model.NewIntegration != null ? route.Subscription : null) ?? System.Threading.Tasks.Task.CompletedTask);
            return route.Id;
        }
    }

    [HandlerName(nameof(UpdateRoute))]
    public class UpdateRoute(BitweenDbContext dbContext, RequestContext requestContext, EntryPointRevisions revisions = null)
        : ICommandHandler<int, ApiGatewayRouteUpdate, object>
    {
        public async Task<object> Handle(int gatewayId, ApiGatewayRouteUpdate model)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.ApiGateways.Edit);

            var gateway = await GatewayRouting.Load(dbContext, gatewayId);
            var route = gateway.Routes.FirstOrDefault(r => r.Id == model.RouteId)
                        ?? throw new SWNotFoundException($"Route with Id {model.RouteId} not found in gateway {gatewayId}");
            if (!model.SubscriptionId.HasValue)
                throw new SWValidationException(GatewayLinkTarget.NeitherGiven, "Pick the integration this route runs.");
            var subscription = await GatewayRouting.RunnableSubscription(dbContext, model.SubscriptionId.Value);
            if (model.PartnerId is { } runsAs) await GatewayRouting.EnsurePartner(dbContext, runsAs);

            route.SubscriptionId = subscription.Id;
            route.Subscription = subscription;
            route.PartnerId = model.PartnerId;
            route.MatchExpression = model.MatchExpression;
            route.AnswersCaller = model.AnswersCaller;
            route.Inactive = model.Inactive;
            route.Fallback = model.Fallback;
            // Null keeps the name: callers that never send one don't wipe it.
            if (model.Name != null) route.Name = BusGateways.AddRoute.RouteName(model.Name);
            GatewayRouting.SetCallers(route, model.Callers);

            if (model.TakeAnswer) GatewayRouting.TakeAnswer(gateway, route, subscription.DocumentId);
            await GatewayRouting.Check(dbContext, gateway, route, subscription.DocumentId);
            await dbContext.SaveChangesAsync();
            await (revisions?.RecordAsync(EntryPointKind.ApiGateway, gatewayId) ?? System.Threading.Tasks.Task.CompletedTask);
            return null;
        }
    }

    [HandlerName(nameof(RemoveRoute))]
    public class RemoveRoute(BitweenDbContext dbContext, RequestContext requestContext, EntryPointRevisions revisions = null)
        : ICommandHandler<int, RemoveRouteRequest, object>
    {
        public async Task<object> Handle(int gatewayId, RemoveRouteRequest request)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.ApiGateways.Edit);

            var gateway = await GatewayRouting.Load(dbContext, gatewayId);
            var route = gateway.Routes.FirstOrDefault(r => r.Id == request.RouteId)
                        ?? throw new SWNotFoundException($"Route with Id {request.RouteId} not found in gateway {gatewayId}");
            dbContext.Remove(route);
            await dbContext.SaveChangesAsync();
            await (revisions?.RecordAsync(EntryPointKind.ApiGateway, gatewayId) ?? System.Threading.Tasks.Task.CompletedTask);
            return null;
        }
    }

    /// <summary>Lets a partner call the gateway, sending one information type.</summary>
    [HandlerName(nameof(AddCaller))]
    public class AddCaller(BitweenDbContext dbContext, RequestContext requestContext, EntryPointRevisions revisions = null)
        : ICommandHandler<int, ApiGatewayCallerCreate, object>
    {
        public async Task<object> Handle(int gatewayId, ApiGatewayCallerCreate model)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.ApiGateways.Edit);

            var gateway = await GatewayRouting.Load(dbContext, gatewayId);
            await GatewayRouting.EnsurePartner(dbContext, model.PartnerId);
            if (gateway.Callers.Any(c => c.PartnerId == model.PartnerId))
                throw new SWValidationException("ALREADY_A_CALLER", "That partner already calls this gateway.");
            await EnsureDocument(dbContext, model.DocumentId);

            var caller = new ApiGatewayCaller { ApiGatewayId = gatewayId, PartnerId = model.PartnerId, DocumentId = model.DocumentId };
            SyncAnswerLevels.Apply(caller, model.SyncAnswers);
            GatewayAnswers.Apply(caller, model.Answers);
            Services.EntryCheck.Apply(caller, model.Checks);
            dbContext.Add(caller);
            await dbContext.SaveChangesAsync();
            await (revisions?.RecordAsync(EntryPointKind.ApiGateway, gatewayId) ?? System.Threading.Tasks.Task.CompletedTask);
            return null;
        }

        internal static async Task EnsureDocument(BitweenDbContext dbContext, int documentId)
        {
            if (!await dbContext.Set<Domain.Document>().AnyAsync(d => d.Id == documentId))
                throw new SWValidationException("INVALID_DOCUMENT", "Choose the information type this partner sends.");
        }
    }

    [HandlerName(nameof(UpdateCaller))]
    public class UpdateCaller(BitweenDbContext dbContext, RequestContext requestContext, EntryPointRevisions revisions = null)
        : ICommandHandler<int, ApiGatewayCallerCreate, object>
    {
        public async Task<object> Handle(int gatewayId, ApiGatewayCallerCreate model)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.ApiGateways.Edit);

            var gateway = await GatewayRouting.Load(dbContext, gatewayId);
            var caller = gateway.Callers.FirstOrDefault(c => c.PartnerId == model.PartnerId)
                         ?? throw new SWNotFoundException($"Partner with Id {model.PartnerId} doesn't call gateway {gatewayId}");

            if (model.DocumentId != caller.DocumentId)
            {
                await AddCaller.EnsureDocument(dbContext, model.DocumentId);
                // Its routes run subscriptions of what it sends; one naming it can't be left reading another type.
                if (gateway.Routes.Any(r => r.Callers.Any(c => c.PartnerId == caller.PartnerId)))
                    throw new SWValidationException("CALLER_TYPE_MISMATCH",
                        "Routes name this partner, and run subscriptions of the type it sends now. Change them first.");
                caller.DocumentId = model.DocumentId;
            }
            SyncAnswerLevels.Apply(caller, model.SyncAnswers);
            GatewayAnswers.Apply(caller, model.Answers);
            Services.EntryCheck.Apply(caller, model.Checks);
            await dbContext.SaveChangesAsync();
            await (revisions?.RecordAsync(EntryPointKind.ApiGateway, gatewayId) ?? System.Threading.Tasks.Task.CompletedTask);
            return null;
        }
    }

    /// <summary>Stops a partner calling the gateway, and takes it off its routes.</summary>
    [HandlerName(nameof(RemoveCaller))]
    public class RemoveCaller(BitweenDbContext dbContext, RequestContext requestContext, EntryPointRevisions revisions = null)
        : ICommandHandler<int, RemoveApiGatewayCallerRequest, object>
    {
        public async Task<object> Handle(int gatewayId, RemoveApiGatewayCallerRequest request)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.ApiGateways.Edit);

            var gateway = await GatewayRouting.Load(dbContext, gatewayId);
            var caller = gateway.Callers.FirstOrDefault(c => c.PartnerId == request.PartnerId)
                         ?? throw new SWNotFoundException($"Partner with Id {request.PartnerId} doesn't call gateway {gatewayId}");
            GatewayRouting.RemoveCaller(dbContext, gateway, caller);
            await dbContext.SaveChangesAsync();
            await (revisions?.RecordAsync(EntryPointKind.ApiGateway, gatewayId) ?? System.Threading.Tasks.Task.CompletedTask);
            return null;
        }
    }
}
