using System;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Accounts;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.Accounts;

/// <summary>
/// Who am I and what may I do. Deliberately ungated - every signed-in caller needs it, and the
/// permissions it returns are what the UI uses to decide which pages and actions to show.
/// </summary>
[HandlerName("profile")]
public class Profile(BitweenDbContext dbContext, RequestContext requestContext) : IQueryHandler<object>
{
    private readonly BitweenDbContext dbContext = dbContext;
    private readonly RequestContext requestContext = requestContext;

    public async Task<object> Handle()
    {
        var accountId = Convert.ToInt32(requestContext.GetNameIdentifier());

        var profile = await dbContext.Set<Account>()
            .AsNoTracking()
            .Where(a => a.Id == accountId)
            .Select(a => new ProfileModel
            {
                CreatedOn = a.CreatedOn,
                Email = a.Email,
                Name = a.DisplayName,
                Id = a.Id,
                Disabled = a.Disabled,
                Role = a.Role.ToString(),
                MustChangePassword = a.MustChangePassword,
                PartnerId = a.PartnerId,
                PartnerName = dbContext.Set<Partner>().Where(p => p.Id == a.PartnerId).Select(p => p.Name).FirstOrDefault()
            })
            .SingleOrDefaultAsync();

        if (profile is null)
            return null;

        profile.Roles = await AccountRoles.Of(dbContext, accountId);
        profile.Permissions = (await requestContext.GetPermissions(dbContext)).OrderBy(p => p).ToList();

        if (profile.PartnerId is { } own)
        {
            // Their own partner first, then the others they also work for, by name.
            var others = await (from access in dbContext.Set<AccountPartnerAccess>().AsNoTracking()
                    join partner in dbContext.Set<Partner>() on access.PartnerId equals partner.Id
                    join role in dbContext.Set<Role>() on access.RoleId equals role.Id
                    where access.AccountId == accountId
                    orderby partner.Name
                    select new ProfilePartner { Id = partner.Id, Name = partner.Name, RoleName = role.Name })
                .ToListAsync();
            profile.Partners =
            [
                new ProfilePartner { Id = own, Name = profile.PartnerName, RoleName = profile.Roles.FirstOrDefault()?.Name },
                ..others
            ];

            // The one this request works as, when it is another.
            if (requestContext.ActingPartnerId() is { } acting && others.FirstOrDefault(p => p.Id == acting) is { } chosen)
            {
                profile.PartnerId = chosen.Id;
                profile.PartnerName = chosen.Name;
            }
        }
        return profile;
    }
}
