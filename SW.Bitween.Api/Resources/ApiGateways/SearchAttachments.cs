using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using System.Linq;
using System.Threading.Tasks;

namespace SW.Bitween.Resources.ApiGateways
{
    /// <summary>
    /// Paged, searched view of one gateway's attachments - the full list lives on
    /// <see cref="Get"/> for callers that need every attached partner id (e.g. the
    /// attach-partner picker's exclude list), this is only for the gateway page's own table.
    /// </summary>
    [HandlerName("attachments")]
public class SearchAttachments(BitweenDbContext dbContext, RequestContext requestContext)
        : IQueryHandler<SearchApiGatewayAttachmentsModel, object>
    {
        public async Task<object> Handle(SearchApiGatewayAttachmentsModel request)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.ApiGateways.View);

            var offset = request.Offset ?? 0;
            var limit = request.Limit ?? 25;
            var term = request.Search?.Trim();

            // Built from the gateway's callers and routes, as Get builds it: a gateway has tens of
            // them, not thousands, so they are paged here rather than in the database.
            var gateway = await dbContext.Set<ApiGateway>().AsNoTracking()
                .Include(g => g.Callers).ThenInclude(c => c.Partner)
                .Include(g => g.Routes).ThenInclude(r => r.Callers)
                .Include(g => g.Routes).ThenInclude(r => r.Subscription)
                .AsSplitQuery()
                .FirstOrDefaultAsync(g => g.Id == request.ApiGatewayId);
            var subscriptionIds = gateway?.Routes.Select(r => r.SubscriptionId).Distinct().ToList() ?? [];
            var own = (await dbContext.Set<PartnerMapping>().AsNoTracking()
                    .Where(m => subscriptionIds.Contains(m.SubscriptionId))
                    .Select(m => new { m.SubscriptionId, m.PartnerId }).ToListAsync())
                .Select(m => (m.SubscriptionId, m.PartnerId)).ToHashSet();

            var rows = gateway == null ? [] : GatewayRouting.Attachments(gateway, own)
                .Where(p => string.IsNullOrEmpty(term)
                            || (p.PartnerName ?? "").Contains(term, System.StringComparison.OrdinalIgnoreCase)
                            || (p.SubscriptionName ?? "").Contains(term, System.StringComparison.OrdinalIgnoreCase))
                .OrderBy(p => p.PartnerName)
                .ToList();
            var totalCount = rows.Count;
            var result = rows.Skip(offset).Take(limit).ToList();

            return new
            {
                Result = result,
                TotalCount = totalCount
            };
        }
    }
}
