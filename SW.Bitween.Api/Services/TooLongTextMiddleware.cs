using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;

namespace SW.Bitween.Services;

/// <summary>
/// A request that failed to save because a text was longer than its column, answered as that: 400
/// naming what is too long and its limit. Few handlers check a length themselves, and the rest gave
/// a bare 500 for a long name.
/// </summary>
public class TooLongTextMiddleware(RequestDelegate next)
{
    public const string Code = "TOO_LONG";

    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await next(context);
        }
        catch (DbUpdateException ex) when (!context.Response.HasStarted && Problem(ex) is { } problem)
        {
            // As in DatabaseTimeoutMiddleware, the headers already set stay.
            context.Response.Headers.ContentLength = null;
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            context.Response.ContentType = "application/json";
            // The shape a handler's own refusal has.
            await context.Response.WriteAsync(JsonSerializer.Serialize(
                new System.Collections.Generic.Dictionary<string, string[]> { [Code] = [problem] }));
        }
    }

    /// <summary>What was too long, or null when that isn't why the save failed.</summary>
    internal static string Problem(DbUpdateException ex) => ex.Entries
        .SelectMany(entry => entry.Properties)
        .Where(p => p.CurrentValue is string text && p.Metadata.GetMaxLength() is { } limit && text.Length > limit)
        .Select(p => $"{Words(p.Metadata.Name)} can be at most {p.Metadata.GetMaxLength()} characters.")
        .FirstOrDefault();

    /// <summary>DisplayName as "Display name",.</summary>
    private static string Words(string name)
    {
        var words = Regex.Replace(name, "(?<=[a-z0-9])(?=[A-Z])", " ").ToLowerInvariant();
        return char.ToUpperInvariant(words[0]) + words[1..];
    }
}
