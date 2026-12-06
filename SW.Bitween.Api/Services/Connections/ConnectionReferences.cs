using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain.Connections;
using SW.PrimitiveTypes;

namespace SW.Bitween.Services.Connections;

/// <summary>
/// Holds the settings being saved to connections that exist, and to what a connection gives.
/// </summary>
/// <remarks>
/// Without it a setting naming a connection that isn't there saves fine and then fails every
/// exchange that runs it. A connection can't be deleted or renamed while settings refer to it, so
/// once saved, a reference keeps pointing at something real.
/// </remarks>
public static class ConnectionReferences
{
    public const string Code = "CONNECTION_NOT_FOUND";

    /// <summary>Throws, naming every problem, when any of <paramref name="settings"/> refers to a connection that isn't there or to something no connection has.</summary>
    public static async Task EnsureExist(BitweenDbContext dbContext, params IReadOnlyDictionary<string, string>[] settings)
    {
        var references = ConnectionTokens.ReferencesIn(settings.Where(s => s != null).SelectMany(s => s.Values)).ToList();
        if (references.Count == 0) return;

        var problems = references
            .Where(r => !ConnectionTokens.IsField(r.Field))
            .Select(r => r.Text).Distinct()
            .Select(text => $"'{text}' names nothing a connection has: use .accessToken or .authorization.")
            .ToList();

        // As written, for the message; compared lowered, as references are resolved.
        var named = references.GroupBy(r => r.Name.ToLowerInvariant()).ToDictionary(g => g.Key, g => g.First().Name);
        var lowered = named.Keys.ToList();
        var known = await dbContext.Set<Connection>().Where(c => lowered.Contains(c.Name.ToLower())).Select(c => c.Name.ToLower()).ToListAsync();
        problems.AddRange(lowered.Except(known).Select(name =>
            $"There is no connection named '{named[name]}'. Add it on the Connections page first."));

        if (problems.Count > 0) throw new SWValidationException(Code, string.Join(" ", problems));
    }
}
