using System;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using SW.Bitween.Services;
using SW.Serverless.Runtimes;

namespace SW.Bitween.UnitTests;

[TestClass]
public class AdapterIsolationTests
{
    // What this server keeps in its own environment, by the names its chart sets.
    private static readonly string[] TheServersOwn =
    [
        "ConnectionStrings__BitweenDb", "ConnectionStrings__RabbitMQ", "Token__Key", "CloudFiles__SecretAccessKey",
        "CloudFiles__AccessKeyId", "Bitween__SettingsEncryptionKey", "Bitween__InitialAdminPassword", "AWS_SECRET_ACCESS_KEY",
    ];

    private static AdapterRuntimeOptions Runtimes(BitweenOptions options)
    {
        var runtimes = new AdapterRuntimeOptions();
        AdapterIsolation.Apply(options, runtimes);
        return runtimes;
    }

    [TestMethod]
    public void Unset_adapters_are_started_as_they_always_were()
    {
        var options = new BitweenOptions();
        Assert.IsNull(AdapterIsolation.Problem(options));
        Assert.AreEqual(AdapterEnvironmentMode.Inherit, Runtimes(options).Environment);
    }

    [TestMethod]
    public void Minimal_keeps_the_server_s_own_settings_out_of_an_adapter()
    {
        foreach (var spelling in new[] { "Minimal", "minimal", " MINIMAL " })
        {
            var options = new BitweenOptions { AdapterEnvironment = spelling };
            Assert.IsNull(AdapterIsolation.Problem(options));
            var runtimes = Runtimes(options);
            Assert.AreEqual(AdapterEnvironmentMode.Minimal, runtimes.Environment);
            foreach (var name in TheServersOwn)
                Assert.IsFalse(AdapterEnvironment.Passes(name, runtimes.EnvironmentAllow), name);
            Assert.IsTrue(AdapterEnvironment.Passes("PATH", runtimes.EnvironmentAllow));
        }
    }

    [TestMethod]
    public void What_an_adapter_does_read_is_named_and_only_that_is_added()
    {
        // As indexed entries, or as one comma-separated value: both arrive from configuration.
        var runtimes = Runtimes(new BitweenOptions { AdapterEnvironment = "Minimal", AdapterEnvironmentAllow = ["ORDERS_REGION, AZURE_*", " "] });
        Assert.IsTrue(AdapterEnvironment.Passes("ORDERS_REGION", runtimes.EnvironmentAllow));
        Assert.IsTrue(AdapterEnvironment.Passes("AZURE_CLIENT_ID", runtimes.EnvironmentAllow));
        Assert.IsFalse(AdapterEnvironment.Passes("Token__Key", runtimes.EnvironmentAllow));
        Assert.IsFalse(AdapterEnvironment.Passes("ORDERS_REGION_2", runtimes.EnvironmentAllow));
    }

    [TestMethod]
    public void A_value_that_is_neither_is_a_startup_problem_not_a_silent_inherit()
    {
        var problem = AdapterIsolation.Problem(new BitweenOptions { AdapterEnvironment = "Minmal" });
        StringAssert.Contains(problem, "Bitween:AdapterEnvironment is 'Minmal'");
    }
}
