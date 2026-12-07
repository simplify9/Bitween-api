using System;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using SW.Bitween.Model;
using SW.Bitween.Services.Connections;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.Connections;

/// <summary>
/// Starts approving an authorization code connection for an app that drives Bitween through the API,
/// as with a service token: the provider's page to send its person to. The provider comes back to
/// <c>/oauth-callback</c>, which finishes the approval without a Bitween session and sends the person
/// on to the app's return address. See <see cref="ConnectionTokens.StartApprovalAsync"/>.
/// </summary>
[HandlerName("approve")]
public class Approve(BitweenDbContext dbContext, RequestContext requestContext, ConnectionTokens tokens)
    : ICommandHandler<ConnectionApprove, ConnectionApproveResult>
{
    public async Task<ConnectionApproveResult> Handle(ConnectionApprove request)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.GlobalValues.Edit);
        if (string.IsNullOrWhiteSpace(request.Name))
            throw new SWValidationException("CONNECTION_NAME", "Name the connection to approve.");

        // A service token's name is its account's id; the account's display name says who it is.
        var user = requestContext.User;
        var caller = user?.Identity?.Name is { } name && name != requestContext.GetNameIdentifier()
            ? name
            : user?.FindFirst(ClaimTypes.GivenName)?.Value ?? requestContext.GetNameIdentifier();
        var onBehalfOf = new string((request.OnBehalfOf ?? "").Where(c => !char.IsControl(c)).ToArray()).Trim();
        if (onBehalfOf.Length > 100) onBehalfOf = onBehalfOf[..100];
        var actor = onBehalfOf.Length > 0 ? $"{onBehalfOf} (via {caller})" : caller;

        var start = await tokens.StartApprovalAsync(request.Name, request.ReturnUrl, actor, requestContext.GetNameIdentifier(),
            DateTimeOffset.UtcNow);
        return new ConnectionApproveResult { Url = start.Url, ExpiresOn = start.ExpiresOn };
    }
}
