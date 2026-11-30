using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain.Accounts;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween
{
    public static class RequestContextExtensions
    {
        /// <summary>
        /// Grants everything to an identity with no account behind it, so there are no roles to
        /// resolve from the database. Only the integration test fixture mints it.
        /// </summary>
        /// <remarks>
        /// It used to mark the token from <c>POST /login</c>, which signed in against a username
        /// and password held in configuration. That defaulted to a working pair published in our
        /// public repository, neither UI ever called it, and a penetration test used it to take
        /// full control of a deployment. The endpoint is gone.
        /// <para>
        /// The claim stays because it is how a caller with no account is granted anything at all.
        /// Minting one needs the signing key, which is enough to impersonate anybody anyway.
        /// </para>
        /// </remarks>
        public const string SuperuserClaim = "bitween_superuser";

        /// <summary>
        /// Present on a token issued to an account whose password nobody has chosen. Such a token
        /// authenticates but grants nothing, so the account can reach self-service - changing the
        /// password - and nothing else.
        /// </summary>
        /// <remarks>
        /// A sign-in has to succeed for the password to be changeable at all: the change requires
        /// the current password and the caller's own identity, so refusing the sign-in outright
        /// would leave the account with no way out but an administrator who may not exist. Granting
        /// nothing is the same thing said in the only place that can act on it.
        /// </remarks>
        public const string MustChangePasswordClaim = "bitween_must_change_password";

        /// <summary>
        /// The partner a partner's person works as for this request, when it is one of the others
        /// they also work for (<see cref="AccountPartnerAccess"/>) rather than their own. Never in a
        /// token: <see cref="Services.PartnerPortalGate"/> adds it per request, from the
        /// <see cref="ActingPartnerHeader"/> it has checked they may use.
        /// </summary>
        public const string ActingPartnerClaim = "bitween_acting_partner";

        /// <summary>The header a partner's person names the partner they work as with.</summary>
        public const string ActingPartnerHeader = "X-Bitween-Partner";

        /// <summary>The other partner this request works as; null for their own, or for anyone else.</summary>
        public static int? ActingPartnerId(this RequestContext requestContext) =>
            int.TryParse(requestContext.User?.FindFirst(ActingPartnerClaim)?.Value, out var id) ? id : null;

        /// <summary>
        /// Throws unless the caller holds at least one of <paramref name="anyOf"/>. CqApi renders
        /// the exception as a 401; for a signed-in caller the web host rewrites that to 403 on the
        /// way out (see Startup), so a client can tell "not allowed" from "not signed in" and does
        /// not spend a token refresh on a refusal.
        /// </summary>
        public static async Task EnsurePermission(this RequestContext requestContext, BitweenDbContext dbContext,
            params string[] anyOf)
        {
            var granted = await requestContext.GetPermissions(dbContext);
            if (!anyOf.Any(granted.Contains))
                throw new SWUnauthorizedException("INSUFFICIENT_PERMISSIONS");
        }

        public static async Task<bool> HasPermission(this RequestContext requestContext, BitweenDbContext dbContext,
            string permission)
        {
            var granted = await requestContext.GetPermissions(dbContext);
            return granted.Contains(permission);
        }

        /// <summary>
        /// The union of every permission the caller's roles grant. Resolved from the database on
        /// each call rather than carried in the token, so revoking a role takes effect immediately
        /// instead of at token expiry. Handlers guard once, so that's one small indexed query.
        /// </summary>
        public static async Task<HashSet<string>> GetPermissions(this RequestContext requestContext,
            BitweenDbContext dbContext)
        {
            // Checked ahead of everything, superuser included: a password nobody chose is not a
            // basis for any grant, whatever else the token claims.
            if (requestContext.User?.FindFirst(MustChangePasswordClaim) is not null)
                return [];

            if (requestContext.User?.FindFirst(SuperuserClaim) is not null)
                return PermissionCatalog.AllKeys.ToHashSet();

            // Fail closed: no identifiable account means no grants.
            if (!int.TryParse(requestContext.GetNameIdentifier(), out var accountId))
                throw new SWUnauthorizedException("INSUFFICIENT_PERMISSIONS");

            // A token outlives the account's state: disabling someone has to take effect now, not
            // when their last token expires. Same for an account that has since been removed.
            var account = await dbContext.Set<Account>().AsNoTracking()
                .Where(a => a.Id == accountId && !a.Disabled && !a.Deleted)
                .Select(a => new { a.PartnerId })
                .SingleOrDefaultAsync();
            if (account is null)
                return [];

            // Working as another partner they also work for: the role they hold there, and only it.
            if (account.PartnerId is not null && requestContext.ActingPartnerId() is { } acting)
                return await PermissionsOf(dbContext, accountId, true, await dbContext.Set<AccountPartnerAccess>()
                    .AsNoTracking()
                    .Where(a => a.AccountId == accountId && a.PartnerId == acting)
                    .Select(a => (int?)a.RoleId)
                    .SingleOrDefaultAsync() ?? -1);

            return await PermissionsOf(dbContext, accountId, account.PartnerId is not null);
        }

        public static async Task<HashSet<string>> GetPermissionsOf(BitweenDbContext dbContext, int accountId)
        {
            var isPartner = await dbContext.Set<Account>().AsNoTracking()
                .AnyAsync(a => a.Id == accountId && a.PartnerId != null);
            return await PermissionsOf(dbContext, accountId, isPartner);
        }

        /// <param name="onlyRole">The one role to read, for another partner they work as; otherwise the account's own.</param>
        private static async Task<HashSet<string>> PermissionsOf(BitweenDbContext dbContext, int accountId, bool isPartner,
            int? onlyRole = null)
        {
            // Only the roles that suit the account's side count. Assigning checks the same, so this
            // only matters if a row got past it - and then it fails closed rather than open.
            var roles = onlyRole is { } roleId
                ? await dbContext.Set<Role>().AsNoTracking()
                    .Where(role => role.Id == roleId && role.ForPartners)
                    .Select(role => new { role.Id, role.IsSystem, role.PresetKey, role.Permissions })
                    .ToListAsync()
                : await (from link in dbContext.Set<AccountRoleLink>()
                        join role in dbContext.Set<Role>() on link.RoleId equals role.Id
                        where link.AccountId == accountId && role.ForPartners == isPartner
                        select new { role.Id, role.IsSystem, role.PresetKey, role.Permissions })
                    .AsNoTracking()
                    .ToListAsync();

            var granted = new HashSet<string>();
            foreach (var role in roles)
                granted.UnionWith(role.IsSystem ? Role.BuiltInPermissions(role.Id, role.PresetKey) : role.Permissions ?? []);

            // A partner's person holds partner portal permissions and nothing else, whatever a
            // role was edited to say.
            if (isPartner)
                granted.IntersectWith(PermissionCatalog.PortalKeys);
            return granted;
        }
    }
}
