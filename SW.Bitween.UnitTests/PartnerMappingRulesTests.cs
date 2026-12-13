using System.Collections.Generic;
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
}
