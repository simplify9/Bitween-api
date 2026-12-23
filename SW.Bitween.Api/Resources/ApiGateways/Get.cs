using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Domain;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.ApiGateways
{
    public class Get(BitweenDbContext dbContext, RequestContext requestContext, BitweenOptions options)
        : IGetHandler<int, object>
    {
        public async Task<object> Handle(int key)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.ApiGateways.View);

            var gateway = await dbContext.Set<ApiGateway>()
                .AsNoTracking()
                .Include(ag => ag.Callers).ThenInclude(c => c.Partner)
                .Include(ag => ag.Callers).ThenInclude(c => c.Document)
                .Include(ag => ag.Routes).ThenInclude(r => r.Callers)
                .Include(ag => ag.Routes).ThenInclude(r => r.Subscription)
                .Include(ag => ag.Routes).ThenInclude(r => r.Partner)
                .AsSplitQuery()
                .FirstOrDefaultAsync(ag => ag.Id == key);

            if (gateway == null)
                throw new SWNotFoundException($"ApiGateway with id '{key}' was not found");

            var subscriptionIds = gateway.Routes.Select(r => r.SubscriptionId).Distinct().ToList();
            var own = (await dbContext.Set<PartnerMapping>().AsNoTracking()
                    .Where(m => subscriptionIds.Contains(m.SubscriptionId))
                    .Select(m => new { m.SubscriptionId, m.PartnerId }).ToListAsync())
                .Select(m => (m.SubscriptionId, m.PartnerId)).ToHashSet();
            var then = await Subscriptions.ThenSteps.OfAsync(dbContext, subscriptionIds);

            return new ApiGatewayRow
            {
                Id = gateway.Id,
                Name = gateway.Name,
                UrlName = gateway.UrlName,
                Inactive = gateway.Inactive,
                FailureAnswer = gateway.FailureAnswer,
                SyncAnswers = SyncAnswerLevels.Read(gateway),
                DefaultSyncAnswers = SyncAnswerLevels.Defaults(options),
                Answers = GatewayAnswers.Read(gateway),
                Checks = Services.EntryCheck.Read(gateway),
                Authentication = GatewayAuthentication.Read(gateway),
                DefaultKeyHeader = options.PartnerKeyHeader,
                PartnersCount = gateway.Callers.Count,
                Partners = GatewayRouting.Attachments(gateway, own),
                Callers = gateway.Callers.OrderBy(c => c.Partner.Name).Select(c => new ApiGatewayCallerDto
                {
                    PartnerId = c.PartnerId,
                    PartnerName = c.Partner.Name,
                    PartnerLoginIdentity = c.Partner.LoginIdentity,
                    DocumentId = c.DocumentId,
                    DocumentName = c.Document.Name,
                    SyncAnswers = SyncAnswerLevels.Read(c),
                    Answers = GatewayAnswers.Read(c),
                    Checks = Services.EntryCheck.Read(c),
                }).ToList(),
                Routes = gateway.Routes.OrderBy(r => r.Id).Select(r => new ApiGatewayRouteDto
                {
                    Id = r.Id,
                    Name = r.Name,
                    SubscriptionId = r.SubscriptionId,
                    SubscriptionName = r.Subscription.Name,
                    Callers = r.Callers.Select(c => c.PartnerId).OrderBy(id => id).ToList(),
                    AnswersCaller = r.AnswersCaller,
                    Inactive = r.Inactive,
                    PartnerId = r.PartnerId,
                    PartnerName = r.Partner?.Name,
                    MatchExpression = r.MatchExpression,
                    Fallback = r.Fallback,
                    DocumentId = r.Subscription.DocumentId,
                    OwnMapping = GatewayRouting.Served(gateway, r, r.Subscription.DocumentId)
                        .Any(c => own.Contains((r.SubscriptionId, c.PartnerId))),
                    ValidatorId = r.Subscription.ValidatorId,
                    MapperId = r.Subscription.MapperId,
                    HandlerId = r.Subscription.HandlerId,
                    DeliveryTarget = Services.DeliveryTarget.Of(r.Subscription.HandlerId, r.Subscription.HandlerProperties),
                    ResponseMessageTypeName = r.Subscription.ResponseMessageTypeName,
                    Then = (then.GetValueOrDefault(r.SubscriptionId) ?? []).Select(Subscriptions.ThenSteps.ToModel).ToList(),
                }).ToList(),
            };
        }
    }
}
