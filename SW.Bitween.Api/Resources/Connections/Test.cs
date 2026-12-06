using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain.Connections;
using SW.Bitween.Model;
using SW.Bitween.Services.Connections;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.Connections;

/// <summary>
/// Renews the token now and shows how it went: Connected, or the provider's reason, and whether a
/// new token came and the provider rotated the refresh token.
/// </summary>
[HandlerName("test")]
public class Test(BitweenDbContext dbContext, RequestContext requestContext, ConnectionTokens tokens)
    : ICommandHandler<int, ConnectionTest, ConnectionRow>
{
    public async Task<ConnectionRow> Handle(int key, ConnectionTest request)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.GlobalValues.Edit);
        // Read before, to tell what the renewal changed: tokens never leave the server, so the page can't.
        var before = await dbContext.Set<Connection>().AsNoTracking().SingleOrDefaultAsync(c => c.Id == key)
                     ?? throw new SWNotFoundException(key.ToString());
        var after = await tokens.TestAsync(key);

        var row = ConnectionRows.Row(after);
        row.Test = new ConnectionTestOutcome
        {
            Renewed = !string.IsNullOrEmpty(after.AccessToken) && after.AccessToken != before.AccessToken,
            RefreshTokenRotated = !string.IsNullOrEmpty(before.RefreshToken) && !string.IsNullOrEmpty(after.RefreshToken)
                                  && after.RefreshToken != before.RefreshToken,
        };
        return row;
    }
}
