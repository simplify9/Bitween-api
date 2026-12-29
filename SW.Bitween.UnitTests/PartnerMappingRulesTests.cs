using System.Collections.Generic;
using System.Linq;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using SW.Bitween.Domain;
using SW.PrimitiveTypes;

namespace SW.Bitween.UnitTests;

[TestClass]
public class PartnerMappingRulesTests
{
    /// <summary>A second value's source is read only as the rules are walked, after they parsed.</summary>
    private const string BogusOperand = """
        { "fields": [ { "target": ["x"], "from": { "kind": "path", "path": "a" },
          "transform": { "fn": "multiply", "byFrom": { "kind": "bogus" } } } ] }
        """;

    [TestMethod]
    public void AnUnreadableSecondValue_IsUnreadableRules()
    {
        var ex = Assert.ThrowsException<SWValidationException>(() => PartnerMappingRules.Validate(
            new Dictionary<string, string> { [PartnerMappingRules.RulesKey] = BogusOperand },
            new Dictionary<string, string>(), new HashSet<string>()));
        StringAssert.Contains(ex.Message, "couldn't be read");
    }

    /// <summary>The subscription list reads every stored mapping, so one odd one must not stop it.</summary>
    [TestMethod]
    public void NothingForAList_OrInOne_IsSkipped_AndTheRestIsRead()
    {
        Assert.AreEqual(0, PartnerMappingRules.PartnerKeysIn("""{ "fields": null, "lists": null }""").Count);
        var found = PartnerMappingRules.PartnerKeysIn("""
            { "fields": [ null, { "target": ["x"], "from": { "kind": "partner", "key": "Code" } } ],
              "lists": [ null, { "target": ["l"], "fields": null, "lists": null, "fixed": null, "after": [ null, { "fields": null, "lists": null } ] } ] }
            """);
        CollectionAssert.AreEqual(new[] { "Code" }, found.ToArray());
    }
}
