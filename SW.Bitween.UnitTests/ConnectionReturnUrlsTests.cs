using System;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using SW.Bitween.Services;
using SW.Bitween.Services.Connections;

namespace SW.Bitween.UnitTests;

/// <summary>
/// Where an app may have a person sent back to after approving a connection it started: the
/// installation's list, by exact origin and whole path segments, https only. An open redirect here
/// would hand anyone a trusted Bitween address that lands on their own page.
/// </summary>
[TestClass]
public class ConnectionReturnUrlsTests
{
    static readonly string[] List = ["https://app.example.com/settings/mail", "https://portal.example.com", "http://localhost:5173"];

    [TestMethod]
    [DataRow("https://app.example.com/settings/mail")]
    [DataRow("https://app.example.com/settings/mail/")]
    [DataRow("https://app.example.com/settings/mail/inbox")]
    [DataRow("https://app.example.com/settings/mail?attempt=4f9c&x=1")]
    [DataRow("HTTPS://APP.EXAMPLE.COM/settings/mail")]
    [DataRow("https://app.example.com:443/settings/mail")]
    [DataRow("https://portal.example.com/")]
    [DataRow("https://portal.example.com/anything/at/all?q=1")]
    [DataRow("http://localhost:5173/callback")]
    public void An_address_on_the_list_is_allowed(string returnUrl) =>
        Assert.IsNotNull(ReturnUrls.Allowed(returnUrl, List));

    [TestMethod]
    [DataRow("https://evil.example.net/settings/mail", "another host")]
    [DataRow("https://app.example.com.evil.net/settings/mail", "a host that only starts the same")]
    [DataRow("https://evilapp.example.com/settings/mail", "a host that only ends the same")]
    [DataRow("https://app.example.com/settings/mailbox", "a path that only starts the same")]
    [DataRow("https://app.example.com/settings", "a shorter path")]
    [DataRow("https://app.example.com/Settings/mail", "a path in another case")]
    [DataRow("https://app.example.com/settings/mail/../../admin", "dot segments that climb out")]
    [DataRow("https://app.example.com/settings/mail/%2e%2e/%2e%2e/admin", "encoded dot segments that climb out")]
    [DataRow("https://app.example.com:8443/settings/mail", "another port")]
    [DataRow("http://app.example.com/settings/mail", "plain http to another machine")]
    [DataRow("http://localhost:5174/callback", "another local port")]
    [DataRow("https://user:pw@app.example.com/settings/mail", "a user name")]
    [DataRow("https://app.example.com@evil.net/settings/mail", "a user name that looks like the host")]
    [DataRow("https://app.example.com/settings/mail#done", "a fragment")]
    [DataRow("//evil.net/settings/mail", "a scheme-relative address")]
    [DataRow("/settings/mail", "a relative address")]
    [DataRow("javascript:alert(1)", "a script")]
    [DataRow("data:text/html,<script>alert(1)</script>", "data")]
    [DataRow("ftp://app.example.com/settings/mail", "another scheme")]
    [DataRow("", "nothing")]
    [DataRow(null, "nothing")]
    public void An_address_not_on_the_list_is_refused(string returnUrl, string why) =>
        Assert.IsNull(ReturnUrls.Allowed(returnUrl, List), why);

    [TestMethod]
    public void The_address_used_is_the_normalised_one_that_was_checked()
    {
        var allowed = ReturnUrls.Allowed("https://APP.example.com/settings/mail/./inbox/../sent?x=1", List);
        Assert.AreEqual("https://app.example.com/settings/mail/sent?x=1", allowed!.AbsoluteUri);
    }

    [TestMethod]
    public void An_empty_list_allows_nothing() =>
        Assert.IsNull(ReturnUrls.Allowed("https://app.example.com/settings/mail", []));

    [TestMethod]
    public void The_setting_takes_https_origins_and_paths_and_refuses_anything_else()
    {
        CollectionAssert.AreEqual(new[] { "https://a.example.com", "https://b.example.com/x" },
            ReturnUrls.Parse(" https://a.example.com,\nhttps://b.example.com/x "));
        CollectionAssert.AreEqual(Array.Empty<string>(), ReturnUrls.Parse(""));
        foreach (var bad in new[] { "http://a.example.com", "https://a.example.com/?x=1", "https://a.example.com/#x", "a.example.com", "https://u@a.example.com" })
            Assert.ThrowsException<FormatException>(() => ReturnUrls.Parse(bad), bad);

        // Through the catalog, as the Settings page saves it: a bad value never reaches the live options.
        var definition = SettingsCatalog.Find("Bitween.ConnectionReturnUrls");
        Assert.AreEqual(SettingAccess.Editable, definition.Access);
        Assert.AreEqual("API behavior", definition.Section);
        Assert.ThrowsException<FormatException>(() => SettingsService.Validate(definition, "http://a.example.com"));
        var target = new SettingsTarget(new BitweenOptions(), new ThemeOptions());
        definition.Write(target, "https://a.example.com, https://b.example.com/x");
        Assert.AreEqual("https://a.example.com, https://b.example.com/x", definition.Read(target));
    }
}
