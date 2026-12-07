using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using System.Linq;
using SW.Bitween.Domain;
using SW.Bitween.Resources.Subscriptions;

namespace SW.Bitween.Resources.ApiGateways
{
    [HandlerName(nameof(AddPartner))]
    public class AddPartner(BitweenDbContext dbContext, RequestContext requestContext,
        AdapterRequirements adapterRequirements, IInfolinkCache cache) : ICommandHandler<int, ApiGatewayPartnerCreate, object>
    {
        public async Task<object> Handle(int gatewayId, ApiGatewayPartnerCreate model)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.ApiGateways.Edit);
            // An attachment that brings its own subscription creates one, so it needs what creating one needs.
            if (model.NewIntegration != null)
                await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.Create);

            var gateway = await dbContext.Set<ApiGateway>()
                .Include(ag => ag.Partners)
                .FirstOrDefaultAsync(ag => ag.Id == gatewayId);

            if (gateway == null)
                throw new SWNotFoundException($"ApiGateway with Id {gatewayId} not found");

            InlineIntegration.EnsureExactlyOne(model.SubscriptionId, model.NewIntegration);

            var partnerLink = new ApiGatewayPartner
            {
                ApiGatewayId = gatewayId,
                PartnerId = model.PartnerId
            };
            SyncAnswerLevels.Apply(partnerLink, model.SyncAnswers);

            if (model.NewIntegration != null)
            {
                // Staged, not saved - the attachment takes its foreign key from the subscription EF
                // is tracking, so the pair lands on the one SaveChangesAsync below or not at all.
                // Nothing to check for a duplicate against: an integration that does not exist yet
                // cannot already be attached.
                // An API gateway is not bound to an information type the way a bus gateway is,
                // so this one comes from the caller.
                var integration = await InlineIntegration.Stage(
                    dbContext, adapterRequirements, model.NewIntegration,
                    model.NewIntegration.DocumentId, SubscriptionType.GatewayApiCall);
                partnerLink.Subscription = integration;
            }
            else
            {
                // Validate subscription exists and is of type GatewayApiCall
                var subscription = await dbContext.Set<Subscription>()
                    .FirstOrDefaultAsync(s => s.Id == model.SubscriptionId.Value);

                if (subscription == null)
                    throw new SWNotFoundException($"Subscription with Id {model.SubscriptionId} not found");

                if (subscription.Type != SubscriptionType.GatewayApiCall)
                    throw new SWException($"Subscription must be of type GatewayApiCall. Current type: {subscription.Type}");

                // Check if partner already exists
                var existingPartner = gateway.Partners != null
                    ? gateway.Partners.FirstOrDefault(p => p.PartnerId == model.PartnerId && p.SubscriptionId == model.SubscriptionId)
                    : null;

                if (existingPartner != null)
                    throw new SWException("Partner already exists in this gateway");

                partnerLink.SubscriptionId = model.SubscriptionId.Value;
            }

            dbContext.Add(partnerLink);
            await dbContext.SaveChangesAsync();
            // Attaching an existing integration changes nothing the cache holds, but staging a new
            // one above creates a Subscription - and unconditional is what AddRoute does.
            await cache.BroadcastRevoke();

            return null;
        }
    }
}

