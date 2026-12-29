using System;
using System.IO;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Newtonsoft.Json;
using SW.Bitween.Services;

namespace SW.Bitween.UnitTests;

[TestClass]
public class UtcDateTimeConverterTests
{
    static string Write(object value)
    {
        var serializer = new JsonSerializer();
        serializer.Converters.Add(new UtcDateTimeConverter());
        using var writer = new StringWriter();
        serializer.Serialize(writer, value);
        return writer.ToString();
    }

    [TestMethod]
    public void A_date_that_does_not_say_its_zone_goes_out_as_utc()
    {
        // As SQL Server and MySQL hand one back.
        var on = new DateTime(2026, 12, 24, 2, 0, 0, DateTimeKind.Unspecified);
        Assert.AreEqual("{\"on\":\"2026-12-24T02:00:00Z\",\"maybe\":\"2026-12-24T02:00:00Z\",\"none\":null}",
            Write(new { on, maybe = (DateTime?)on, none = (DateTime?)null }));
    }

    [TestMethod]
    public void One_already_in_utc_is_written_as_before()
    {
        var on = new DateTime(2026, 12, 24, 2, 0, 0, DateTimeKind.Utc).AddTicks(1234560);
        Assert.AreEqual(JsonConvert.SerializeObject(on), Write(on));
    }
}
