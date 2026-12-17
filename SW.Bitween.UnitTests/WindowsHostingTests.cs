using System;
using System.IO;
using System.Linq;
using System.Security.AccessControl;
using System.Security.Principal;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using SW.Bitween.Services.Adapters;
using SW.Serverless.Contract.Catalog;

namespace SW.Bitween.UnitTests;

/// <summary>Running Bitween as a Windows service: where adapters are unpacked, and which ones can run.</summary>
[TestClass]
public class WindowsHostingTests
{
    private static readonly string InstallFolder = Path.Combine(Path.GetTempPath(), "bitween-install");

    [TestMethod]
    public void The_adapter_cache_is_never_taken_from_the_working_directory()
    {
        // A service's working directory is System32; the install folder is where Bitween is.
        Assert.AreEqual(Path.Combine(InstallFolder, "adapters"), AdapterCache.Resolve(null, InstallFolder, windowsService: false));
        Assert.AreEqual(Path.Combine(InstallFolder, "cache"), AdapterCache.Resolve("cache", InstallFolder, windowsService: true));
    }

    [TestMethod]
    public void A_service_unpacks_adapters_under_ProgramData_unless_told_otherwise()
    {
        var programData = Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData);

        Assert.AreEqual(Path.Combine(programData, "Bitween", "adapters"), AdapterCache.Resolve(" ", InstallFolder, windowsService: true));
        var chosen = Path.Combine(Path.GetTempPath(), "elsewhere");
        Assert.AreEqual(chosen, AdapterCache.Resolve(chosen, InstallFolder, windowsService: true));
    }

    [TestMethod]
    public void A_cache_folder_that_can_be_written_is_no_problem_and_is_created()
    {
        var folder = Path.Combine(Path.GetTempPath(), "bitween-cache-test", Guid.NewGuid().ToString("N"));
        try
        {
            Assert.IsNull(AdapterCache.Problem(folder));
            Assert.IsTrue(Directory.Exists(folder));
            Assert.AreEqual(0, Directory.GetFiles(folder).Length, "the write check cleans up after itself");
        }
        finally
        {
            Directory.Delete(folder, recursive: true);
        }
    }

    [TestMethod]
    public void A_cache_folder_that_cannot_be_created_is_a_startup_problem_naming_the_setting()
    {
        var file = Path.GetTempFileName();
        try
        {
            // A file where the folder should be: no account can create the folder.
            var problem = AdapterCache.Problem(Path.Combine(file, "adapters"));

            StringAssert.Contains(problem, file);
            StringAssert.Contains(problem, "Bitween:AdapterCachePath");
        }
        finally
        {
            File.Delete(file);
        }
    }

    [TestMethod]
    public void On_Windows_the_cache_is_closed_to_everyone_but_the_service_SYSTEM_and_administrators()
    {
        if (!OperatingSystem.IsWindows())
        {
            Assert.Inconclusive("Folder permissions are Windows only; the Windows job runs this.");
            return;
        }
        var folder = Path.Combine(Path.GetTempPath(), "bitween-cache-acl", Guid.NewGuid().ToString("N"));
        try
        {
            Assert.IsNull(AdapterCache.Problem(folder));
            Assert.IsNull(AdapterCache.Secure(folder));

            var security = new DirectoryInfo(folder).GetAccessControl();
            Assert.IsTrue(security.AreAccessRulesProtected, "nothing inherited from %ProgramData%, which lets users create folders");
            var allowed = new System.Collections.Generic.HashSet<SecurityIdentifier>();
            foreach (FileSystemAccessRule rule in security.GetAccessRules(true, true, typeof(SecurityIdentifier)))
                allowed.Add((SecurityIdentifier)rule.IdentityReference);
            CollectionAssert.AreEquivalent(new[]
            {
                new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
                new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null),
                WindowsIdentity.GetCurrent().User,
            }.Distinct().ToArray(), allowed.ToArray());
            // Still usable by the service afterwards.
            Assert.IsNull(AdapterCache.Problem(folder));
        }
        finally
        {
            Directory.Delete(folder, recursive: true);
        }
    }

    [TestMethod]
    public void On_Windows_Python_and_Node_adapters_are_unsupported_and_NET_adapters_must_be_NET_10()
    {
        StringAssert.Contains(HostRuntimeSupport.UnsupportedReason(AdapterManifest.PythonRuntime, windows: true), "Windows");
        StringAssert.Contains(HostRuntimeSupport.UnsupportedReason("NODE", windows: true), "Windows");
        Assert.IsNull(HostRuntimeSupport.UnsupportedReason(AdapterManifest.DotnetRuntime, windows: true));
        StringAssert.Contains(HostRuntimeSupport.Note(AdapterManifest.DotnetRuntime, windows: true), ".NET 10");
        Assert.IsNull(HostRuntimeSupport.Note(AdapterManifest.PythonRuntime, windows: true));
    }

    [TestMethod]
    public void Elsewhere_every_runtime_is_supported_with_nothing_to_note()
    {
        foreach (var runtime in HostRuntimeSupport.Reported)
        {
            Assert.IsNull(HostRuntimeSupport.UnsupportedReason(runtime, windows: false), runtime);
            Assert.IsNull(HostRuntimeSupport.Note(runtime, windows: false), runtime);
        }
    }
}
