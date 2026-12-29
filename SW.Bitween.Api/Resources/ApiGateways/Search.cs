using SW.PrimitiveTypes;
using System.Threading.Tasks;
using SW.EfCoreExtensions;
using System.Linq;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.Bitween.Services.Mirror;

namespace SW.Bitween.Resources.ApiGateways
{
    public class Search(BitweenDbContext dbContext, RequestContext requestContext, MirrorService mirror) : ISearchyHandler
    {
        public async Task<object> Handle(SearchyRequest searchyRequest, bool lookup = false, string searchPhrase = null)
        {
            // Lookup returns only id/name pairs, which pickers across the app rely on;
            // the full list is the data, so that's what the view permission covers.
            if (!lookup)
                await requestContext.EnsurePermission(dbContext, Model.Permissions.ApiGateways.View);
            await mirror.FilterAsync(searchyRequest, "apiGateways", requestContext, dbContext);

            var query = from gateway in dbContext.Set<ApiGateway>()
                        select new ApiGatewayRow
                        {
                            Id = gateway.Id,
                            Name = gateway.Name,
                            UrlName = gateway.UrlName,
                            Inactive = gateway.Inactive,
                            FailureAnswer = gateway.FailureAnswer,
                            SyncAnswers = new SyncAnswerSettings
                            {
                                ErrorDetail = gateway.ErrorDetail,
                                LongestWaitSeconds = gateway.LongestSyncWaitSeconds,
                            },
                            PartnersCount = gateway.Callers.Count
                        };

            query = query.AsNoTracking().WhereNameContains(searchyRequest, r => r.Name);

            if (lookup)
            {
                return await query.Search(searchyRequest.Conditions).ToDictionaryAsync(k => k.Id.ToString(), v => v.Name);
            }

            // Apply ordering by Id descending
            query = query.OrderByDescending(g => g.Id);

            var totalCount = await query.Search(searchyRequest.Conditions).CountAsync();
            var result = await query.Search(searchyRequest.Conditions, searchyRequest.Sorts, searchyRequest.PageSize, searchyRequest.PageIndex).ToListAsync();

            // The list screen needs full attachment detail up front (not just a
            // count), so hydrate it with one grouped query instead of Get.cs's
            // per-row Include (gateways are few, so this stays a single round trip).
            var ids = result.Select(r => r.Id).ToList();
            var gateways = (await dbContext.Set<ApiGateway>().AsNoTracking()
                    .Where(g => ids.Contains(g.Id))
                    .Include(g => g.Callers).ThenInclude(c => c.Partner)
                    .Include(g => g.Routes).ThenInclude(r => r.Callers)
                    .Include(g => g.Routes).ThenInclude(r => r.Subscription)
                    .AsSplitQuery()
                    .ToListAsync())
                .ToDictionary(g => g.Id);
            foreach (var row in result)
                if (gateways.TryGetValue(row.Id, out var gateway))
                {
                    row.Partners = GatewayRouting.Attachments(gateway, null);
                    // What the list and the flow map draw: who calls it and where calls go, without
                    // each route's steps, which only the gateway's own page needs.
                    row.Callers = gateway.Callers.OrderBy(c => c.Partner.Name).Select(c => new ApiGatewayCallerDto
                    {
                        PartnerId = c.PartnerId,
                        PartnerName = c.Partner.Name,
                        DocumentId = c.DocumentId,
                    }).ToList();
                    row.Routes = gateway.Routes.OrderBy(r => r.Id).Select(r => new ApiGatewayRouteDto
                    {
                        Id = r.Id,
                        Name = r.Name,
                        SubscriptionId = r.SubscriptionId,
                        SubscriptionName = r.Subscription?.Name,
                        Callers = r.Callers.Select(c => c.PartnerId).OrderBy(id => id).ToList(),
                        AnswersCaller = r.AnswersCaller,
                        Inactive = r.Inactive,
                        Fallback = r.Fallback,
                        DocumentId = r.Subscription?.DocumentId ?? 0,
                    }).ToList();
                }

            return new SearchyResponse<ApiGatewayRow>
            {
                TotalCount = totalCount,
                Result = result
            };
        }
    }
}

