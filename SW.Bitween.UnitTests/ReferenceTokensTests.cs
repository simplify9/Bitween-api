using System.Collections.Generic;
using System.Linq;
using SW.Bitween.Domain;
using Microsoft.VisualStudio.TestTools.UnitTesting;

namespace SW.Bitween.UnitTests;

/// <summary>
/// Reading which global values and partner properties a set of adapter properties names, the way
/// the resolver will fill them in.
/// </summary>
[TestClass]
public class ReferenceTokensTests
{
    [TestMethod]
    public void Every_token_in_a_value_counts_wherever_it_sits()
    {
        var refs = StartupValuesFiller.ReferencesIn([
            "https://{{globals.spaces.host}}/{{globals.spaces.bucket}}?key={{partner.apiKey}}",
            null,
            "{{globals.mail.password}}"
        ]);

        CollectionAssert.AreEquivalent(new[] { "spaces", "mail" }, refs.Globals.Select(g => g.SetId).ToList());
        CollectionAssert.AreEquivalent(new[] { "host", "bucket" }, refs.Globals.Single(g => g.SetId == "spaces").Keys);
        CollectionAssert.AreEqual(new[] { "apiKey" }, refs.PartnerProperties);
    }

    /// <summary>
    /// A mapping rule reads a global value or a partner property by name, with no token anywhere. Counting
    /// tokens only called such a value unused, "safe to change or remove", and let its set be deleted.
    /// </summary>
    [TestMethod]
    public void What_a_mapping_rule_reads_counts_as_much_as_a_token()
    {
        const string rules = """
            {"version":1,
             "fields":[{"to":"account","from":{"kind":"partner","key":"accountNumber"}}],
             "lists":[{"to":"lines","from":"items","fields":[{"to":"region","from":{"kind":"global","setId":"defaults","key":"region"}}]}]}
            """;

        var refs = PartnerMappingRules.ReferencesIn(
            new Dictionary<string, string> { ["MappingRules"] = rules },
            new Dictionary<string, string> { ["Url"] = "{{globals.Defaults.url}}/{{partner.AccountNumber}}" },
            null);

        var set = refs.Globals.Single();
        CollectionAssert.AreEquivalent(new[] { "region", "url" }, set.Keys);
        Assert.AreEqual("accountnumber", refs.PartnerProperties.Single().ToLowerInvariant());
    }

    [TestMethod]
    public void Rules_that_cannot_be_read_name_nothing() =>
        Assert.AreEqual(0, PartnerMappingRules.ReferencesIn(new Dictionary<string, string> { ["MappingRules"] = "{oops" }).Globals.Count);

    [TestMethod]
    public void Spellings_that_differ_only_in_case_are_one_reference()
    {
        var refs = StartupValuesFiller.ReferencesIn([
            "{{globals.Spaces.secretKey}}", "{{GLOBALS.spaces.SECRETKEY}}", "{{partner.ApiKey}}", "{{Partner.apikey}}"
        ]);

        var set = refs.Globals.Single();
        Assert.AreEqual("Spaces", set.SetId);
        CollectionAssert.AreEqual(new[] { "secretKey" }, set.Keys);
        CollectionAssert.AreEqual(new[] { "ApiKey" }, refs.PartnerProperties);
    }

    /// <summary>Only what the globals and partner fillers would resolve - other tokens, and a globals token with no key, name nothing.</summary>
    [TestMethod]
    public void Other_tokens_and_a_globals_token_without_a_key_are_not_references()
    {
        var refs = StartupValuesFiller.ReferencesIn([
            "{{source.order.id}}", "{{connections.crm.authorization}}", "{{globals.spaces}}", "plain value"
        ]);

        Assert.AreEqual(0, refs.Globals.Count);
        Assert.AreEqual(0, refs.PartnerProperties.Count);
    }
}
