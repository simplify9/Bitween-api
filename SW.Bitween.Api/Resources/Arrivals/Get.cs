using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.Arrivals;

/// <summary>
/// One arrival, with how its deliveries went. Its exchanges are the exchange search filtered on
/// <c>ArrivalId</c>.
/// </summary>
public class Get(BitweenDbContext dbContext, RequestContext requestContext) : IGetHandler<string, object>
{
    public async Task<object> Handle(string key)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Exchanges.View);
        var arrival = await dbContext.Set<Arrival>().AsNoTracking().FirstOrDefaultAsync(a => a.Id == key)
                      ?? throw new SWNotFoundException(key);
        return (await ArrivalRows.FromAsync(dbContext, [arrival]))[0];
    }
}
