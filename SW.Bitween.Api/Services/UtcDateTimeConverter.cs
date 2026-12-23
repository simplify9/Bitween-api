using System;
using Newtonsoft.Json;

namespace SW.Bitween.Services;

/// <summary>
/// Writes a date that doesn't say its time zone as the UTC it is. Bitween keeps every date in UTC, but
/// SQL Server and MySQL hand them back without saying so. They then went out with no <c>Z</c>, which a
/// browser reads as its own local time, hours off. Reading is left as it was.
/// </summary>
public sealed class UtcDateTimeConverter : JsonConverter
{
    public override bool CanConvert(Type objectType) => objectType == typeof(DateTime) || objectType == typeof(DateTime?);

    public override bool CanRead => false;

    public override object ReadJson(JsonReader reader, Type objectType, object existingValue, JsonSerializer serializer) =>
        throw new NotSupportedException();

    public override void WriteJson(JsonWriter writer, object value, JsonSerializer serializer)
    {
        var date = (DateTime)value;
        writer.WriteValue(date.Kind == DateTimeKind.Unspecified ? DateTime.SpecifyKind(date, DateTimeKind.Utc) : date);
    }
}
