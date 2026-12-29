using System.Linq;
using System.Threading.Tasks;
using SW.Bitween.Model;
using SW.Bitween.Services;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.Settings;

/// <summary>
/// The settings that decide who can sign in as whom (<see cref="SettingDefinition.ControlsSignIn"/>)
/// change only for someone who already holds everything: with one of them, anyone could become an
/// administrator, so <c>settings.edit</c> on a custom role must not reach them.
/// </summary>
/// <remarks>
/// The same rule as <see cref="Accounts.GrantLimits"/>: nobody hands out more than they hold. An
/// administrator holds the whole catalog, so nothing an administrator could do before is refused.
/// </remarks>
internal static class SignInSettings
{
    public static async Task EnsureCallerMayChange(BitweenDbContext dbContext, RequestContext requestContext,
        SettingDefinition definition)
    {
        if (!definition.ControlsSignIn) return;

        var granted = await requestContext.GetPermissions(dbContext);
        if (PermissionCatalog.AllKeys.Any(p => !granted.Contains(p)))
            throw new SWValidationException("SETTING_NEEDS_ADMINISTRATOR",
                $"{definition.Label} decides how people sign in, so only an administrator can change it.");
    }
}
