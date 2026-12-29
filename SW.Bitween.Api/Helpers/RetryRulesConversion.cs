using System.Text.Json;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace SW.Bitween;

public static class RetryRulesConversion
{
    /// <summary>
    /// Stores retry rules as JSON with the type of each matcher and delay, as the PostgreSQL model does.
    /// <c>StoreAsJson</c> leaves the types out, and then can't read an abstract matcher back.
    /// </summary>
    public static PropertyBuilder<T> HasRetryRulesConversion<T>(this PropertyBuilder<T> builder) where T : class =>
        builder.HasConversion(
            rules => Write(rules),
            json => Read<T>(json),
            new ValueComparer<T>(
                (a, b) => Write(a) == Write(b),
                rules => (Write(rules) ?? "").GetHashCode(),
                rules => Read<T>(Write(rules))));

    static string Write<T>(T rules) where T : class => rules == null ? null : JsonSerializer.Serialize(rules);

    static T Read<T>(string json) where T : class => json == null ? null : JsonSerializer.Deserialize<T>(json);
}
