using System;
using System.IO;
using System.Runtime.Versioning;
using System.Security.AccessControl;
using System.Security.Principal;

namespace SW.Bitween.Services.Adapters;

/// <summary>The local folder downloaded adapter packages are unpacked into and run from.</summary>
public static class AdapterCache
{
    /// <summary>
    /// <paramref name="configured"/> (<c>Bitween:AdapterCachePath</c>) taken from
    /// <paramref name="contentRoot"/>, the folder Bitween is installed in; or, unset, <c>adapters</c>
    /// there, except under a Windows service, which gets <c>%ProgramData%\Bitween\adapters</c>.
    /// </summary>
    /// <remarks>
    /// Never left to SW-Serverless's own default, <c>./adapters</c>, which it takes from the working
    /// directory: C:\Windows\System32 for a service. Nor is a service's default the install folder,
    /// which under Program Files its account can't write.
    /// </remarks>
    public static string Resolve(string configured, string contentRoot, bool windowsService)
    {
        if (!string.IsNullOrWhiteSpace(configured)) return Path.GetFullPath(configured, contentRoot);
        if (!windowsService) return Path.GetFullPath("adapters", contentRoot);
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Bitween", "adapters");
    }

    /// <summary>
    /// What stops Bitween using <paramref name="folder"/>, or null when it can create the folder and
    /// write in it. Checked at startup: otherwise the first exchange needing a custom adapter finds out.
    /// </summary>
    public static string Problem(string folder)
    {
        var probe = Path.Combine(folder, $".write-check-{Guid.NewGuid():N}");
        try
        {
            Directory.CreateDirectory(folder);
            File.WriteAllText(probe, "");
            File.Delete(probe);
            return null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or NotSupportedException or ArgumentException)
        {
            return $"Bitween can't write the folder it unpacks custom adapters into, {folder}: {ex.Message} " +
                   "Give the account Bitween runs as permission to modify it, or set Bitween:AdapterCachePath " +
                   "to a folder it can write.";
        }
    }

    /// <summary>
    /// Lets only the service's own account, SYSTEM and administrators into <paramref name="folder"/>,
    /// or says why it couldn't. For the adapter cache: SW-Serverless runs an adapter from the folder
    /// named after its package's hash whenever that folder exists, without unpacking it again, and
    /// under %ProgramData% any local user may create folders. Whoever could create one could have
    /// their code run as the service.
    /// </summary>
    [SupportedOSPlatform("windows")]
    public static string Secure(string folder)
    {
        var trusted = new[]
        {
            new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
            new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null),
            WindowsIdentity.GetCurrent().User!,
        };
        try
        {
            var directory = new DirectoryInfo(folder);
            // Someone else's folder, made before the service first ran: its owner could grant
            // themselves access again whatever is set here.
            var owner = directory.GetAccessControl().GetOwner(typeof(SecurityIdentifier));
            if (Array.IndexOf(trusted, owner) < 0)
                return $"The folder Bitween unpacks custom adapters into, {folder}, belongs to {Name(owner)}, not to the " +
                       "account Bitween runs as or to administrators, so others could put programs in it for Bitween to " +
                       "run. Delete the folder and start Bitween again, or set Bitween:AdapterCachePath to another one.";

            var security = new DirectorySecurity();
            security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
            foreach (var sid in trusted)
                security.AddAccessRule(new FileSystemAccessRule(sid, FileSystemRights.FullControl,
                    InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None,
                    AccessControlType.Allow));
            directory.SetAccessControl(security);
            return null;
        }
        catch (Exception ex) when (ex is UnauthorizedAccessException or IOException or PrivilegeNotHeldException or InvalidOperationException)
        {
            return $"Bitween can't restrict who may use {folder}, the folder it unpacks custom adapters into: {ex.Message} " +
                   "Give the account Bitween runs as full control of it, or set Bitween:AdapterCachePath to a folder it owns.";
        }
    }

    [SupportedOSPlatform("windows")]
    private static string Name(IdentityReference sid)
    {
        try
        {
            return sid.Translate(typeof(NTAccount)).Value;
        }
        catch (IdentityNotMappedException)
        {
            return sid.Value;
        }
    }
}
