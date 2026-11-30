using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Accounts;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.Accounts;

/// <summary>
/// The other partners a partner's person also works for, each with the role they hold there. Only our
/// team adds them; in the portal the person works as one partner at a time.
/// </summary>
[HandlerName("partneraccess")]
public class PartnerAccess(BitweenDbContext dbContext, RequestContext requestContext) : IGetHandler<int, object>
{
    public async Task<object> Handle(int key)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Users.View);
        return await (from access in dbContext.Set<AccountPartnerAccess>().AsNoTracking()
                join partner in dbContext.Set<Partner>() on access.PartnerId equals partner.Id
                join role in dbContext.Set<Role>() on access.RoleId equals role.Id
                where access.AccountId == key
                orderby partner.Name
                select new AccountPartnerAccessModel
                {
                    PartnerId = partner.Id, PartnerName = partner.Name, RoleId = role.Id, RoleName = role.Name
                })
            .ToListAsync();
    }
}

/// <summary>Adds another partner a partner's person works for, or changes the role they hold there.</summary>
[HandlerName("setpartneraccess")]
public class SetPartnerAccess(BitweenDbContext dbContext, RequestContext requestContext)
    : ICommandHandler<int, SetAccountPartnerAccess, object>
{
    public async Task<object> Handle(int key, SetAccountPartnerAccess request)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Users.Edit);
        var account = await Members.FindAsync(dbContext, key)
                      ?? throw new SWValidationException("ACCOUNT_NOT_FOUND", $"No account exists with the id {key}");
        if (account.PartnerId is not { } own)
            throw new SWValidationException("NOT_A_PARTNER_ACCOUNT",
                "Only a partner's person can work for other partners. Our team sees every partner already.");
        if (request.PartnerId == own)
            throw new SWValidationException("OWN_PARTNER", "That's their own partner. Change their role there instead.");
        if (!await dbContext.Set<Partner>().AnyAsync(p => p.Id == request.PartnerId))
            throw new SWValidationException("PARTNER_NOT_FOUND", "That partner no longer exists.");
        // A partner role ours or that partner's own, as for anyone at that partner.
        await AccountRoles.EnsureRolesSuit(dbContext, [request.RoleId], request.PartnerId);

        var access = await dbContext.Set<AccountPartnerAccess>()
            .SingleOrDefaultAsync(a => a.AccountId == key && a.PartnerId == request.PartnerId);
        if (access is null) dbContext.Add(new AccountPartnerAccess(key, request.PartnerId, request.RoleId));
        else access.SetRole(request.RoleId);
        await dbContext.SaveChangesAsync();
        return null;
    }
}

/// <summary>Stops a partner's person working for one of the other partners.</summary>
[HandlerName("removepartneraccess")]
public class RemovePartnerAccess(BitweenDbContext dbContext, RequestContext requestContext)
    : ICommandHandler<int, RemoveAccountPartnerAccess, object>
{
    public async Task<object> Handle(int key, RemoveAccountPartnerAccess request)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Users.Edit);
        var access = await dbContext.Set<AccountPartnerAccess>()
            .SingleOrDefaultAsync(a => a.AccountId == key && a.PartnerId == request.PartnerId);
        if (access is not null)
        {
            dbContext.Remove(access);
            await dbContext.SaveChangesAsync();
        }
        return null;
    }
}
