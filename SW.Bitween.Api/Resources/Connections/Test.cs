using System.Threading.Tasks;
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
        // What the renewal changed comes from the renewal itself: tokens never leave the server, so the page can't tell.
        var (after, outcome) = await tokens.TestAsync(key);
        var row = ConnectionRows.Row(after);
        row.Test = outcome;
        return row;
    }
}
