using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SW.Bitween.Domain.Accounts;

namespace SW.Bitween.Services;

/// <summary>
/// Keeps a partner's people inside the partner portal: their requests reach <c>/api/portal</c> and
/// the few self-service endpoints signing in needs, and nothing else - not the admin API, not /mcp.
/// </summary>
/// <remarks>
/// <para>
/// Enforced here, once, rather than left to each handler. Partner roles hold no admin permission,
/// but many admin reads ask for none, and every new handler would be one more place to forget.
/// The portal's own handlers then scope to the caller's partner themselves.
/// </para>
/// <para>
/// Read from the account rather than from a claim, so it holds for every way of signing in, whatever
/// each puts in its token. An account's partner never changes, so each node remembers the answer
/// for good after the first request.
/// </para>
/// </remarks>
public class PartnerPortalGate(RequestDelegate next)
{
    public const string PortalPath = "/api/portal";
    private const string BackgroundPath = "/api/background";

    /// <summary>Who an account is, for the gate. Never changes once known: a partner stays one, and a removed account stays removed.</summary>
    private enum Side { Ours, Partner, Gone }

    private static readonly ConcurrentDictionary<int, (Side Side, int? Partner)> SideByAccount = new();

    /// <summary>
    /// The password links, which act by their token alone: whoever is signed in on the browser, and
    /// whichever partner it last worked as, has nothing to do with them.
    /// </summary>
    private static readonly HashSet<string> PasswordLinks = new(StringComparer.OrdinalIgnoreCase)
    {
        "/api/accounts/passwordlink",
        "/api/accounts/usepasswordlink",
        "/api/accounts/forgotpassword",
    };

    /// <summary>
    /// What a partner's person may call outside the portal: signing in and out, themselves, and the
    /// password links, which act by their token alone, so an invite opened while another account is
    /// signed in on the browser still works.
    /// </summary>
    private static readonly HashSet<string> SelfService = new(new[]
    {
        "/api/accounts/login",
        "/api/accounts/logout",
        "/api/accounts/profile",
        "/api/accounts/changepassword",
        "/api/settings/config",
        "/api/settings/myversion",
    }.Concat(PasswordLinks), StringComparer.OrdinalIgnoreCase);

    public async Task InvokeAsync(HttpContext context)
    {
        if (context.User.Identity?.IsAuthenticated == true &&
            (context.Request.Path.StartsWithSegments("/api") || context.Request.Path.StartsWithSegments(Mcp.McpTokenHandler.Path)) &&
            int.TryParse(context.User.FindFirstValue(ClaimTypes.NameIdentifier), out var accountId))
        {
            var (side, partner) = await SideOfAsync(context, accountId);
            // A token can outlive its account - an AI app's, say, is checked by its signature alone. With
            // no account behind it, it is refused here too, rather than reaching reads that ask for no
            // permission.
            if (side is Side.Gone or Side.Partner && !Allowed(context.Request.Path) ||
                // A partner chosen in this tab that they no longer work for doesn't stop a password link.
                side is Side.Partner && !PasswordLinks.Contains(context.Request.Path.Value!.TrimEnd('/')) &&
                !await ActAsAsync(context, accountId, partner!.Value))
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                return;
            }
        }

        await next(context);
    }

    /// <summary>
    /// The partner a partner's person works as for this request: their own, or another they also
    /// work for (<see cref="AccountPartnerAccess"/>), named in the header and checked here, once, so
    /// the permissions and the portal's handlers read it as a claim. False for a partner they don't
    /// work for.
    /// </summary>
    private static async Task<bool> ActAsAsync(HttpContext context, int accountId, int own)
    {
        var asked = context.Request.Headers[RequestContextExtensions.ActingPartnerHeader].ToString();
        if (string.IsNullOrEmpty(asked) || !int.TryParse(asked, out var partnerId) || partnerId == own) return true;

        var db = context.RequestServices.GetRequiredService<BitweenDbContext>();
        if (!await db.Set<AccountPartnerAccess>().AsNoTracking().AnyAsync(a => a.AccountId == accountId && a.PartnerId == partnerId))
            return false;

        context.User.AddIdentity(new ClaimsIdentity([new Claim(RequestContextExtensions.ActingPartnerClaim, partnerId.ToString())]));
        return true;
    }

    // A file link carries its own signature, which is what lets it be opened at all; the portal
    // hands out links only to the files of the partner's own exchanges.
    private static bool Allowed(PathString path) =>
        path.StartsWithSegments(PortalPath) || path.StartsWithSegments("/" + FileLinks.RoutePrefix) ||
        // Their own work carried on in the background, such as a bulk retry: each answers only its owner.
        path.StartsWithSegments(BackgroundPath) ||
        SelfService.Contains(path.Value!.TrimEnd('/'));

    private static async Task<(Side Side, int? Partner)> SideOfAsync(HttpContext context, int accountId)
    {
        if (SideByAccount.TryGetValue(accountId, out var known)) return known;

        var db = context.RequestServices.GetRequiredService<BitweenDbContext>();
        var account = await db.Set<Account>().AsNoTracking()
            .Where(a => a.Id == accountId)
            .Select(a => new { a.PartnerId, a.Deleted })
            .SingleOrDefaultAsync();
        var side = account is null || account.Deleted ? Side.Gone : account.PartnerId is null ? Side.Ours : Side.Partner;
        SideByAccount[accountId] = (side, account?.PartnerId);
        return (side, account?.PartnerId);
    }
}
