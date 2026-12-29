using System.Collections.Generic;
using System.Linq;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Newtonsoft.Json;
using SW.Bitween.Domain;
using SW.Bitween.Model;
using SW.Bitween.Services;
using SW.PrimitiveTypes;

namespace SW.Bitween.UnitTests;

/// <summary>A value of every partner in one property, <c>{{partners.KEY}}</c>, and finding the partner that has a value.</summary>
[TestClass]
public class EveryPartnerValuesTests
{
    static Partner With(string name, params (string Key, string Value)[] values)
    {
        var partner = new Partner(name) { AdapterProperties = new Dictionary<string, string>() };
        foreach (var (key, value) in values) partner.AdapterProperties[key] = value;
        return partner;
    }

    static string Filled(string property, Partner own, GlobalAdapterValuesSet[] globals, params Partner[] everyone) =>
        new Dictionary<string, string> { ["P"] = property }.Fill(own, globals, everyone)["P"];

    [TestMethod]
    public void It_is_a_json_list_of_what_each_partner_has()
    {
        var a = With("A", ("Database", " AAA "));
        Assert.AreEqual("[\"AAA\",\"B,\\\"B\",\"aaa\"]", Filled("{{partners.database}}", a, [], a, With("B", ("DATABASE", "B,\"B")),
            With("Same", ("Database", "aaa")), With("Empty", ("Database", " ")), With("None")));
        Assert.AreEqual("[]", Filled("{{partners.Nothing}}", a, [], a));
    }

    [TestMethod]
    public void One_partners_value_and_every_partners_value_stand_side_by_side()
    {
        var (a, b) = (With("A", ("Database", "AAA")), With("B", ("Database", "BBB")));
        Assert.AreEqual("BBB of [\"AAA\",\"BBB\"]", Filled("{{partner.Database}} of {{partners.Database}}", b, [], a, b));
    }

    [TestMethod]
    public void A_secret_value_is_left_out()
    {
        var a = With("A", ("Key", "hidden"));
        a.SecretProperties = ["key"];
        Assert.AreEqual("[\"open\"]", Filled("{{partners.Key}}", a, [], a, With("B", ("Key", "open"))));
    }

    /// <summary>A partner's people can change a value in the portal, so one is never read as a token.</summary>
    [TestMethod]
    public void A_token_written_in_a_partners_value_stays_text()
    {
        GlobalAdapterValuesSet[] globals = [new() { Id = "set", Values = new Dictionary<string, string> { ["password"] = "secret" } }];
        var a = With("A", ("X", "{{globals.set.password}} {{partner.Y}} {{partners.Y}} {{connections.c.accessToken}}"), ("Y", "why"));

        var list = Filled("{{partners.X}}", a, globals, a);
        Assert.IsFalse(list.Contains("{{") || list.Contains("secret") || list.Contains("why"), list);
        // Whoever reads the list still gets the value as it was written.
        Assert.AreEqual(a.AdapterProperties["X"], JsonConvert.DeserializeObject<string[]>(list)![0]);

        // The partner's own value naming every partner's isn't filled either.
        a.AdapterProperties["Mine"] = "{{partners.Y}}";
        Assert.AreEqual("{{partners.Y}}", Filled("{{partner.Mine}}", a, globals, a));
    }

    [TestMethod]
    public void Without_the_partners_the_token_stays_and_only_properties_naming_them_ask_for_them()
    {
        var properties = new Dictionary<string, string> { ["P"] = "{{partners.X}}", ["Q"] = null };
        Assert.AreEqual("{{partners.X}}", properties.Fill(null, [])["P"]);
        Assert.IsTrue(StartupValuesFiller.NamesEveryPartner(properties));
        Assert.IsFalse(StartupValuesFiller.NamesEveryPartner(new Dictionary<string, string> { ["P"] = "{{partner.X}}", ["Q"] = null }));
        Assert.IsFalse(StartupValuesFiller.NamesEveryPartner(null));
    }

    [TestMethod]
    public void The_partner_is_the_one_with_the_value_ignoring_case_and_spaces()
    {
        var match = new PartnerMatch { PartnerProperty = "vesselid", DocumentProperty = "vessel" };
        var (a, b) = (With("A", ("VesselId", "1F0E")), With("B", ("VesselId", " 2ABC ")));
        Partner[] partners = [a, b, With("None"), With("Blank", ("VesselId", ""))];

        Assert.AreSame(a, PartnerMatching.Find(partners, match, "1f0e"));
        Assert.AreSame(b, PartnerMatching.Find(partners, match, " 2abc"));
        Assert.IsNull(PartnerMatching.Find(partners, match, "3"));
        // No value isn't a match with a partner that has none.
        Assert.IsNull(PartnerMatching.Find(partners, match, ""));
        Assert.IsNull(PartnerMatching.Find(partners, match, null));
    }

    [TestMethod]
    public void Two_partners_with_the_value_are_refused_by_name()
    {
        var match = new PartnerMatch { PartnerProperty = "VesselId", DocumentProperty = "vessel" };
        var refused = Assert.ThrowsException<SWValidationException>(() =>
            PartnerMatching.Find([With("North", ("VesselId", "1")), With("South", ("VesselId", "1"))], match, "1"));
        StringAssert.Contains(string.Join(' ', refused.Validations.Select(v => v.Value)), "North, South");
    }
}
