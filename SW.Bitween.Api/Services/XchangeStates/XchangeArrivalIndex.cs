using System;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Logging;
using SW.Bitween.Domain;

namespace SW.Bitween.Services.XchangeStates;

/// <summary>
/// The index an arrival's exchanges are found through: <see cref="Xchange.ArrivalId"/>. Built by the
/// same job as <see cref="XchangePartnerIndex"/>, and never by a migration (see <see cref="RuntimeIndex"/>).
/// </summary>
/// <remarks>
/// On Postgres it covers only the exchanges that carry an arrival, which no exchange from before
/// arrivals does, so on a big table it is small. Until it is built the Exchanges page doesn't offer
/// grouping by arrival: without it every arrival on a page would read the whole exchange table.
/// </remarks>
public static class XchangeArrivalIndex
{
    public const string Name = "ix_xchange_arrival";

    internal const long BuildLock = 7_311_240_003;

    private static readonly RuntimeIndex Index = new(Name, BuildLock,
        [nameof(Xchange.ArrivalId)], nameof(Xchange.ArrivalId));

    /// <summary>Set once this node has seen it built, so later runs don't ask the database again.</summary>
    private static volatile bool built;

    /// <summary>
    /// Whether it is there to use. Remembered once true, so the grouped view asks the database only
    /// until it has seen it built, on any node.
    /// </summary>
    public static async Task<bool> IsReadyAsync(BitweenDbContext db, BitweenOptions options,
        CancellationToken cancellation = default)
    {
        if (built) return true;
        if (await Index.IsUsableAsync(db, cancellation)) built = true;
        return built;
    }

    /// <summary>
    /// Builds it if it isn't there. Quick once built; until then it may take the whole run, or wait
    /// for the quiet hour or for another node, and a later run tries again.
    /// </summary>
    public static async Task EnsureAsync(BitweenDbContext db, BitweenOptions options, ILogger logger,
        CancellationToken cancellation = default)
    {
        if (built) return;
        var startedAt = DateTime.UtcNow;
        if (!await Index.EnsureAsync(db, options, cancellation)) return;
        built = true;
        var seconds = (DateTime.UtcNow - startedAt).TotalSeconds;
        if (seconds > 1)
            logger.LogInformation("Exchange arrival index {Index} ready in {Seconds:0.#} s.", Name, seconds);
    }

    /// <summary>Asks the database again next time. For tests, which drop it under it.</summary>
    internal static void Forget() => built = false;
}
