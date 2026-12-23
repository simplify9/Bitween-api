using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using System.Linq;
using System.Threading.Tasks;

namespace SW.Bitween.Resources.ApiGateways
{
    /// <summary>Detaches a partner, as before routes: the same as removing it as a caller.</summary>
    [HandlerName(nameof(RemovePartner))]
    public class RemovePartner(BitweenDbContext dbContext, RequestContext requestContext, EntryPointRevisions revisions = null)
        : ICommandHandler<int, RemovePartnerRequest, object>
    {
        public async Task<object> Handle(int gatewayId, RemovePartnerRequest request)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.ApiGateways.Edit);

            var gateway = await GatewayRouting.Load(dbContext, gatewayId);
            var caller = gateway.Callers.FirstOrDefault(c => c.PartnerId == request.PartnerId)
                         ?? throw new SWNotFoundException($"Partner with Id {request.PartnerId} not found in gateway {gatewayId}");
            GatewayRouting.RemoveCaller(dbContext, gateway, caller);
            await dbContext.SaveChangesAsync();
            await (revisions?.RecordAsync(EntryPointKind.ApiGateway, gatewayId) ?? System.Threading.Tasks.Task.CompletedTask);
            return null;
        }
    }

    public class RemovePartnerRequest
    {
        public int PartnerId { get; set; }
    }
}
