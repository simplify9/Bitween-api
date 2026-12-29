using System.Collections.Generic;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using SW.Bitween.Domain;
using SW.Bitween.Services.Connections;

namespace SW.Bitween.UnitTests;

/// <summary>
/// A connection reference gets a live access token as the adapter starts. One written where our
/// team configures things is a reference; one that arrives in a document's values, or in a property
/// a partner's people may change, is text and is passed on as written.
/// </summary>
[TestClass]
public class ConnectionReferenceLiteralTests
{
    const string Reference = "{{connections.crm.accessToken}}";

    static Partner PartnerWith(string key, string value, string access = null)
    {
        var partner = new Partner("p") { AdapterProperties = new Dictionary<string, string> { [key] = value } };
        if (access != null) partner.PortalAccess = new Dictionary<string, string> { [key] = access };
        return partner;
    }

    static string Filled(Partner partner) =>
        new Dictionary<string, string> { ["Header"] = "X-Note: {{partner.Note}}" }.Fill(partner, [])["Header"];

    [TestMethod]
    public void A_reference_in_a_property_the_partner_may_change_is_not_one_any_more()
    {
        var filled = Filled(PartnerWith("Note", Reference, PartnerPortalAccess.Editable));

        Assert.IsFalse(ConnectionTokens.Refers([filled]));
        Assert.AreEqual("X-Note: " + Reference, ConnectionTokens.Restore(new Dictionary<string, string> { ["Header"] = filled })["Header"]);
    }

    [TestMethod]
    public void However_it_is_cased_or_repeated()
    {
        var filled = Filled(PartnerWith("Note", "a {{CONNECTIONS.crm.authorization}} b {{Connections.erp.accessToken}}", PartnerPortalAccess.Editable));

        Assert.IsFalse(ConnectionTokens.Refers([filled]));
    }

    [TestMethod]
    public void A_reference_in_a_property_only_our_team_sets_still_is_one()
    {
        Assert.IsTrue(ConnectionTokens.Refers([Filled(PartnerWith("Note", Reference))]));
        Assert.IsTrue(ConnectionTokens.Refers([Filled(PartnerWith("Note", Reference, PartnerPortalAccess.Visible))]));
    }

    [TestMethod]
    public void A_reference_in_a_value_from_the_document_is_not_one()
    {
        var filled = new Dictionary<string, string> { ["Url"] = "https://example.test/{{source.orderId}}" }
            .FillSource(new Dictionary<string, string> { ["orderId"] = Reference })["Url"];

        Assert.IsFalse(ConnectionTokens.Refers([filled]));
        Assert.AreEqual("https://example.test/" + Reference,
            ConnectionTokens.Restore(new Dictionary<string, string> { ["Url"] = filled })["Url"]);
    }

    [TestMethod]
    public void The_setting_s_own_reference_beside_it_still_is_one()
    {
        var filled = new Dictionary<string, string> { ["Header"] = Reference + " {{partner.Note}}" }
            .Fill(PartnerWith("Note", Reference, PartnerPortalAccess.Editable), [])["Header"];

        CollectionAssert.AreEqual(new[] { "crm" }, new List<string>(ConnectionTokens.NamesIn([filled])));
        Assert.AreEqual(1, System.Text.RegularExpressions.Regex.Matches(filled, "\uE000").Count);
    }

    [TestMethod]
    public void Other_values_are_filled_as_they_were_and_nothing_marked_is_the_same_dictionary()
    {
        Assert.AreEqual("X-Note: plain {{globals.a.b}}", Filled(PartnerWith("Note", "plain {{globals.a.b}}", PartnerPortalAccess.Editable)));

        var plain = new Dictionary<string, string> { ["Url"] = "https://x.test", ["Empty"] = null };
        Assert.AreSame(plain, ConnectionTokens.Restore(plain));
        Assert.IsNull(ConnectionTokens.Restore(null));
    }

    [TestMethod]
    public void A_mark_someone_typed_themselves_comes_out_as_text_too()
    {
        var typed = "{{\uE000connections.crm.accessToken}}";

        Assert.IsFalse(ConnectionTokens.Refers([typed]));
        Assert.AreEqual(Reference, ConnectionTokens.Restore(new Dictionary<string, string> { ["V"] = typed })["V"]);
    }
}
