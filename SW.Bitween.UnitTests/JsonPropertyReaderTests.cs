using Microsoft.VisualStudio.TestTools.UnitTesting;

namespace SW.Bitween.UnitTests;

[TestClass]
public class JsonPropertyReaderTests
{
    
    
    [TestMethod]
    public void Test()
    {
        var samplePayload = "{\"name\":\"samer\",\"address\":{\"country\":\"Jordan\"}}";

        var propertyReader = new JsonExchangePayloadReader(samplePayload);

        propertyReader.TryGetValue("name", out var name);
        propertyReader.TryGetValue("address.country", out var country);
        
        Assert.AreEqual("samer",name);
        Assert.AreEqual("Jordan",country);

    }

    /// <summary>A document that starts with a space or a new line is still the same document.</summary>
    [TestMethod]
    [DataRow(" ")]
    [DataRow("\r\n\t")]
    public void White_space_before_an_object_does_not_hide_its_values(string before)
    {
        var reader = new JsonExchangePayloadReader(before + "{\"order\":{\"country\":\"JO\"}}");

        Assert.IsTrue(((IExchangePayloadReader)reader).CanGetValues());
        Assert.IsTrue(reader.TryGetValue("order.country", out var country));
        Assert.AreEqual("JO", country);
    }
}