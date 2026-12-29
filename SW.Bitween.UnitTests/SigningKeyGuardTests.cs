using System;
using System.IO;
using System.Text.RegularExpressions;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using SW.Bitween.Services;

namespace SW.Bitween.UnitTests;

[TestClass]
public class SigningKeyGuardTests
{
    // The sample is public; it is assembled here so the source does not carry it whole.
    private static readonly string Sample = "6547" + "647654764764767657658658758765876532542";

    [TestMethod]
    public void A_missing_key_is_refused()
    {
        foreach (var key in new[] { null, "", "   " })
            StringAssert.Contains(Assert.ThrowsException<InvalidOperationException>(() => SigningKeyGuard.Check(key)).Message, "not configured");
    }

    [TestMethod]
    public void The_sample_key_is_refused()
    {
        StringAssert.Contains(Assert.ThrowsException<InvalidOperationException>(() => SigningKeyGuard.Check(Sample)).Message, "sample value");
    }

    [TestMethod]
    public void A_key_of_the_deployment_s_own_starts()
    {
        SigningKeyGuard.Check(Convert.ToBase64String(Guid.NewGuid().ToByteArray()) + Convert.ToBase64String(Guid.NewGuid().ToByteArray()));
    }

    [TestMethod]
    public void The_chart_no_longer_ships_a_key_and_refuses_to_install_without_one()
    {
        var root = AppContext.BaseDirectory;
        while (root != null && !Directory.Exists(Path.Combine(root, "charts"))) root = Path.GetDirectoryName(root);
        Assert.IsNotNull(root, "the charts folder was not found above the test output");

        var values = File.ReadAllText(Path.Combine(root, "charts", "default", "values.yaml"));
        var key = Regex.Match(values, @"token:\s*(?:#[^\n]*\s*)*key:\s*'([^']*)'").Groups[1];
        Assert.IsTrue(key.Success, "global.token.key was not found in values.yaml");
        Assert.AreEqual("", key.Value);

        var secret = File.ReadAllText(Path.Combine(root, "charts", "default", "templates", "secret.yaml"));
        StringAssert.Matches(secret, new Regex(@"tokenKey:\s*\{\{\s*required\s"));
    }

    [TestMethod]
    public void The_seeded_administrator_is_recognised_by_its_published_password_only()
    {
        Assert.IsTrue(SeededAdministrator.HoldsPublishedPassword(SecurePasswordHasher.Hash("Mtm@dmin!2")));
        Assert.IsFalse(SeededAdministrator.HoldsPublishedPassword(SecurePasswordHasher.Hash("Another-0ne!")));
        Assert.IsFalse(SeededAdministrator.HoldsPublishedPassword(null));
        Assert.IsFalse(SeededAdministrator.HoldsPublishedPassword("not a hash"));
    }
}
