using System.Threading.Tasks;
using SW.Bitween.Model;
using SW.Bitween.Services.Connections;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.Connections;

/// <summary>
/// The address a provider sends people back to after they approve a connection: what to register at
/// the provider as the redirect URI, which the form shows before any connection exists.
/// </summary>
/// <remarks>
/// <c>Bitween:PublicUrl</c> when set, otherwise the address this request came in on: the same one
/// an approval sends the provider, so what the page shows is what the provider will be asked for.
/// </remarks>
[HandlerName("redirecturi")]
public class RedirectAddress(BitweenDbContext dbContext, RequestContext requestContext, ConnectionTokens tokens) : IQueryHandler<object>
{
    public async Task<object> Handle()
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.GlobalValues.View);
        return new ConnectionRedirect { RedirectUri = tokens.RedirectUri };
    }
}
