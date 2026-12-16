using Microsoft.EntityFrameworkCore;
using SW.EfCoreExtensions;
using SW.Bitween.Domain.Gateway;
using SW.PrimitiveTypes;
using System.Threading.Tasks;

namespace SW.Bitween.Resources.ApiGateways
{
    public class Delete(BitweenDbContext dbContext, RequestContext requestContext) : IDeleteHandler<int, object>
    {
        public async Task<object> Handle(int key)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.ApiGateways.Delete);

            var gateway = await dbContext.Set<ApiGateway>()
                .Include(ag => ag.Callers)
                .Include(ag => ag.Routes)
                .FirstOrDefaultAsync(ag => ag.Id == key);

            if (gateway == null)
                throw new SWNotFoundException($"ApiGateway with Id {key} not found");

            // Callers and routes are FK-restricted to the gateway; removed explicitly before it. A
            // route's callers go with it.
            dbContext.RemoveRange(gateway.Callers);
            dbContext.RemoveRange(gateway.Routes);

            dbContext.Remove(gateway);
            await dbContext.SaveChangesAsync();
            return null;
        }
    }
}

