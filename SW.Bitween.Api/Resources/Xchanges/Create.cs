using System;
using System.Threading.Tasks;
using System.Windows.Input;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.Xchanges
{
    /// <summary>
    /// Sends a document into Bitween by hand - the Exchanges page's Send in - as one arrival, and
    /// answers with that arrival's id, so the page can show every exchange it led to.
    /// </summary>
    public class Create(XchangeService xchangeService, BitweenDbContext dbc, RequestContext requestContext)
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
                arrival = xchangeService.RecordArrival(ArrivalKind.ByHand, null, subscription.DocumentId, subscription.PartnerId, xchangeFile);
                await xchangeService.CreateXchange(subscription, xchangeFile, arrivalId: arrival.Id);
            }
            else
            {
                throw new NotImplementedException();
            }

            await dbc.SaveChangesAsync();

            return new { arrivalId = arrival.Id };

        }
    }
}