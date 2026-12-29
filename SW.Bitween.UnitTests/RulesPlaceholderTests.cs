using System.Collections.Generic;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Newtonsoft.Json.Linq;
using SW.Bitween.Domain;

namespace SW.Bitween.UnitTests;

/// <summary>
/// A native mapper's rules are JSON, read after their <c>{{partner.KEY}}</c> and
/// <c>{{globals.SET.KEY}}</c> placeholders are filled. A value stays the text it is: it never
/// becomes rules, whatever a partner's person typed into a property they may change.
/// </summary>
[TestClass]
public class RulesPlaceholderTests
{
    const string Rules = """{"rules":[{"target":"note","from":{"kind":"fixed","value":"{{partner.Note}}"}}]}""";

    static Dictionary<string, string> Filled(string rules, string note, params GlobalAdapterValuesSet[] globals) =>
        new Dictionary<string, string> { [PartnerMappingRules.RulesKey] = rules }.Fill(
            new Partner("p") { AdapterProperties = new Dictionary<string, string> { ["Note"] = note } }, globals);

    [TestMethod]
    public void A_value_that_closes_the_string_and_adds_a_rule_stays_one_value()
    {
        const string note = """x"}},{"target":"leak","from":{"kind":"global","setId":"vault","key":"password"}},{"target":"b","from":{"kind":"fixed","value":"y""";

        var rules = JObject.Parse(Filled(Rules, note)[PartnerMappingRules.RulesKey]);

        var only = (JArray)rules["rules"]!;
        Assert.AreEqual(1, only.Count);
        Assert.AreEqual(note, (string)only[0]!["from"]!["value"]!);
    }

    [TestMethod]
    public void Backslashes_and_line_breaks_come_through_as_typed()
    {
        const string note = "C:\\inbox\\new\r\nsecond line\t\"quoted\"";

        var rules = JObject.Parse(Filled(Rules, note)[PartnerMappingRules.RulesKey]);

        Assert.AreEqual(note, (string)rules["rules"]![0]!["from"]!["value"]!);
    }

    [TestMethod]
    public void A_plain_value_fills_as_it_always_did()
    {
        Assert.AreEqual(Rules.Replace("{{partner.Note}}", "ACME-01"),
            Filled(Rules, "ACME-01")[PartnerMappingRules.RulesKey]);
    }

    [TestMethod]
    public void A_global_value_is_escaped_the_same_way()
    {
        var vault = new GlobalAdapterValuesSet { Id = "vault", Values = new Dictionary<string, string> { ["motto"] = "say \"hi\"" } };

        var rules = JObject.Parse(Filled(Rules.Replace("{{partner.Note}}", "{{globals.vault.motto}}"), "unused", vault)[PartnerMappingRules.RulesKey]);

        Assert.AreEqual("say \"hi\"", (string)rules["rules"]![0]!["from"]!["value"]!);
    }

    [TestMethod]
    public void A_placeholder_left_in_a_filled_value_is_not_filled_again()
    {
        var rules = JObject.Parse(Filled(Rules, "{{partner.Note}}")[PartnerMappingRules.RulesKey]);

        Assert.AreEqual("{{partner.Note}}", (string)rules["rules"]![0]!["from"]!["value"]!);
    }

    [TestMethod]
    public void Other_settings_are_filled_as_they_are()
    {
        var filled = new Dictionary<string, string> { ["Url"] = "https://example.test/?q={{partner.Note}}" }.Fill(
            new Partner("p") { AdapterProperties = new Dictionary<string, string> { ["Note"] = "a\"b\\c" } }, []);

        Assert.AreEqual("https://example.test/?q=a\"b\\c", filled["Url"]);
    }
}
