using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.Bitween.Services.Mirror;
using SW.EfCoreExtensions;
using SW.PrimitiveTypes;
using System.Linq;
using System.Threading.Tasks;

namespace SW.Bitween.Resources.BusGateways
{
    public class Search(BitweenDbContext dbContext, RequestContext requestContext, MirrorService mirror) : ISearchyHandler
    {
        public async Task<object> Handle(SearchyRequest searchyRequest, bool lookup = false, string searchPhrase = null)
        {
            // Lookup returns only id/name pairs, which pickers across the app rely on;
            // the full list is the data, so that's what the view permission covers.
            if (!lookup)
                await requestContext.EnsurePermission(dbContext, Model.Permissions.BusGateways.View);
            await mirror.FilterAsync(searchyRequest, "busGateways", requestContext, dbContext);

            var documents = dbContext.Set<Document>();
            var dataSources = dbContext.Set<Domain.DataSources.DataSource>();

            var query = from gateway in dbContext.Set<BusGateway>()
                        select new BusGatewayRow
                        {
                            Id = gateway.Id,
                            Name = gateway.Name,
                            DocumentId = gateway.DocumentId,
                            Inactive = gateway.Inactive,
                            DocumentName = documents.Where(d => d.Id == gateway.DocumentId)
                                .Select(d => d.Name).FirstOrDefault(),

                            // Null name means the internal bus, which is what the list column
                            // reads - an operator should be able to tell at a glance which of
                            // their gateways reach outside.
                            DataSourceId = gateway.DataSourceId,
                            DataSourceName = dataSources.Where(d => d.Id == gateway.DataSourceId)
                                .Select(d => d.Name).FirstOrDefault(),
                            DataSourceState = dataSources.Where(d => d.Id == gateway.DataSourceId)
                                .Select(d => d.LastKnownState).FirstOrDefault(),
                            Endpoint = gateway.Endpoint,
                            RoutesCount = gateway.Routes.Count
                        };

            query = query.AsNoTracking().WhereNameContains(searchyRequest, r => r.Name);

            if (lookup)
            {
                return await query.Search(searchyRequest.Conditions).ToDictionaryAsync(k => k.Id.ToString(), v => v.Name);
            }

            query = query.OrderByDescending(g => g.Id);

            var totalCount = await query.Search(searchyRequest.Conditions).CountAsync();
            var result = await query.Search(searchyRequest.Conditions, searchyRequest.Sorts, searchyRequest.PageSize, searchyRequest.PageIndex).ToListAsync();

            // The list screen needs full route detail up front (not just a count),
            // so hydrate it with one grouped query instead of Get.cs's per-row
            // Include (gateways are few, so this stays a single round trip).
            var ids = result.Select(r => r.Id).ToList();
            var routesByGateway = (await dbContext.Set<Route>()
                .AsNoTracking()
                .Where(r => r.BusGatewayId != null && ids.Contains(r.BusGatewayId.Value))
                .Include(r => r.Subscription)
                .Include(r => r.Partner)
                .ToListAsync())
                .ToLookup(r => r.BusGatewayId!.Value);
            foreach (var row in result)
            {
                row.Routes = routesByGateway[row.Id].Select(r => new BusGatewayRouteDto
                {
                    Id = r.Id,
                    SubscriptionId = r.SubscriptionId,
                    SubscriptionName = r.Subscription != null ? r.Subscription.Name : null,
                    PartnerId = r.PartnerId,
                    PartnerName = r.Partner != null ? r.Partner.Name : null,
                    MatchExpression = r.MatchExpression,
                    Fallback = r.Fallback
                }).ToList();
            }

            return new SearchyResponse<BusGatewayRow>
            {
                TotalCount = totalCount,
                Result = result
            };
        }
    }
}
