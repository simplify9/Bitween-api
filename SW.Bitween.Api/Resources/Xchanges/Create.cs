using System;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Input;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Model;
using SW.Bitween.Services;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.Xchanges
{
    /// <summary>
    /// Sends a document into Bitween by hand - the Exchanges page's Send in - as one arrival, and
    /// answers with that arrival's id, so the page can show every exchange it led to.
    /// </summary>
    public class Create(XchangeService xchangeService, BitweenDbContext dbc, RequestContext requestContext,
        FilterService filterService, IInfolinkCache cache)
        : ICommandHandler<CreateXchange, object>
    {
        public async Task<object> Handle(CreateXchange request)
        {
            // The page that sends one asks for it; the endpoint asked for nothing beyond being signed in.
            await requestContext.EnsurePermission(dbc, Model.Permissions.Exchanges.Operate);
            Arrival arrival;
            var xchangeFile = new XchangeFile(request.Data, "manual.json");
            if (request.Option == CreateXchangeOption.DocumentId)
            {
                var document = await dbc.Set<Document>().FirstOrDefaultAsync(d => d.Id == request.DocumentId);
                if (document == null) throw new SWValidationException("DOCUMENT_NOT_FOUND", "Document was not found");
                arrival = xchangeService.RecordArrival(ArrivalKind.ByHand, null, document.Id, null, xchangeFile);
                await xchangeService.CreateXchange(document, WorkGroup.None, xchangeFile, arrivalId: arrival.Id);
            }
            else if (request.Option == CreateXchangeOption.SubscriberId)
            {
                var subscription = await dbc.Subscriptions().FirstOrDefaultAsync(d => d.Id == request.SubscriberId);
                if (subscription == null) throw new SWValidationException("SUBSCRIPTION_NOT_FOUND", "Subscription was not found");
                var partner = await MatchedPartner(subscription, xchangeFile);
                arrival = xchangeService.RecordArrival(ArrivalKind.ByHand, null, subscription.DocumentId, partner?.Id ?? subscription.PartnerId, xchangeFile);
                await xchangeService.CreateXchange(subscription, xchangeFile, gatewayPartner: partner, arrivalId: arrival.Id);
            }
            else
            {
                throw new NotImplementedException();
            }

            await dbc.SaveChangesAsync();

            return new { arrivalId = arrival.Id };

        }

        /// <summary>
        /// The partner the document runs as when the subscription's job finds it by a value in each
        /// item, or null for any other subscription.
        /// </summary>
        private async Task<Partner> MatchedPartner(Subscription subscription, XchangeFile file)
        {
            var routes = await dbc.Set<Domain.Gateway.Route>().AsNoTracking()
                .Where(r => r.SubscriptionId == subscription.Id && r.ScheduledJobId != null).ToListAsync();
            var matches = routes.Select(r => r.PartnerMatch).Where(m => m != null)
                .DistinctBy(m => (m.PartnerProperty.ToLowerInvariant(), m.DocumentProperty.ToLowerInvariant())).ToList();
            if (matches.Count == 0) return null;
            if (matches.Count > 1)
                throw new SWValidationException("SEVERAL_PARTNER_MATCHES",
                    "The routes that run this subscription find the partner by different values, so it can't be told which partner this document is for.");
            var match = matches[0];

            var value = await filterService.PromotedValue(subscription.DocumentId, file, match.DocumentProperty);
            return PartnerMatching.Find(await cache.ListPartnersAsync(), match, value)
                   ?? throw new SWValidationException("PARTNER_NOT_FOUND",
                       $"This subscription runs as the partner whose {match.PartnerProperty} is the document's {match.DocumentProperty}, and no partner has {(string.IsNullOrEmpty(value) ? "an empty one" : $"\"{value}\"")}.");
        }
    }
}