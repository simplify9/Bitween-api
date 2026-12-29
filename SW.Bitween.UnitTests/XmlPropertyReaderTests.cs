using Microsoft.VisualStudio.TestTools.UnitTesting;

namespace SW.Bitween.UnitTests;

[TestClass]
public class XmlPropertyReaderTests
{


    [TestMethod]
    public void Test()
    {
        var samplePayload = @"
            <shipment>
            <name>samer</name>
            <country>Jordan</country>
            </shipment>";

        var propertyReader = new XmlExchangePayloadReader(samplePayload);

        propertyReader.TryGetValue("/shipment/name", out var name);
        propertyReader.TryGetValue("/shipment/country", out var country);
        
        Assert.AreEqual("samer",name);
        Assert.AreEqual("Jordan",country);

    }

    /// <summary>Escaping &lt; and quotes is how XML writes them; such a document used to be refused.</summary>
    [TestMethod]
    [DataRow("A &lt;n&gt; B", "A <n> B")]
    [DataRow("5 &lt; 6 &amp; 7", "5 < 6 & 7")]
    public void Escaped_markup_in_a_value_is_read(string sent, string expected)
    {
        var reader = new XmlExchangePayloadReader($"<order note=\"x &quot;y&quot;\"><name>{sent}</name></order>");

        Assert.IsTrue(reader.TryGetValue("/order/name", out var name));
        Assert.AreEqual(expected, name);
    }

    [TestMethod]
    public void A_document_sent_escaped_as_a_whole_is_still_read()
    {
        var reader = new XmlExchangePayloadReader("<envelope>&lt;order&gt;&lt;id&gt;7&lt;/id&gt;&lt;/order&gt;</envelope>");

        Assert.IsTrue(reader.TryGetValue("/envelope/order/id", out var id));
        Assert.AreEqual("7", id);
    }
}
