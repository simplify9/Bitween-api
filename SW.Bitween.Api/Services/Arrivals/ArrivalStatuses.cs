using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Model;

namespace SW.Bitween.Services.Arrivals;

/// <summary>
/// How an arrival's deliveries went, worked out from its exchanges when it is read. An arrival keeps
/// no status of its own, so two deliveries finishing at once can never leave it wrong.
/// </summary>
/// <remarks>
/// Only each exchange's latest attempt counts (<see cref="Xchange.Retried"/> blank): a failure that a
/// retry then delivered is a success. The routing step of a bus or partner-endpoint document - the
/// exchange with no subscription - counts towards the status, since it can fail, but is not a delivery.
/// </remarks>
public static class ArrivalStatuses
{
    public const string Failed = "Failed";
    public const string BadResponse = "BadResponse";
    public const string OnHold = "OnHold";
    public const string Processing = "Processing";
    public const string Success = "Success";
    public const string NoRoute = "NoRoute";

    /// <summary>Fills in <see cref="ArrivalRow.Status"/> and its counts for each row. One query for all of them.</summary>
    public static async Task FillAsync(BitweenDbContext db, IReadOnlyCollection<ArrivalRow> rows,
        CancellationToken cancellation = default)
    {
        if (rows.Count == 0) return;
        var ids = rows.Select(r => r.Id).ToList();

        var counts = await db.Set<Xchange>().AsNoTracking()
            .Where(x => x.ArrivalId != null && ids.Contains(x.ArrivalId) && x.Retried == null)
            .GroupBy(x => x.ArrivalId)
            .Select(g => new
            {
                Id = g.Key,
                Deliveries = g.Count(x => x.SubscriptionId != null),
                Failed = g.Count(x => x.Status == XchangeStatus.Failed),
                BadResponse = g.Count(x => x.Status == XchangeStatus.BadResponse),
                Processing = g.Count(x => x.Status == XchangeStatus.Processing),
            })
            .ToDictionaryAsync(c => c.Id, cancellation);

        var held = await db.Set<OnHoldXchange>().AsNoTracking()
            .Where(x => x.ArrivalId != null && ids.Contains(x.ArrivalId))
            .GroupBy(x => x.ArrivalId)
            .Select(g => new { Id = g.Key, Count = g.Count() })
            .ToDictionaryAsync(c => c.Id, c => c.Count, cancellation);

        foreach (var row in rows)
        {
            if (counts.TryGetValue(row.Id, out var c))
            {
                row.Deliveries = c.Deliveries;
                row.Failed = c.Failed;
                row.BadResponse = c.BadResponse;
                row.Processing = c.Processing;
            }

            row.OnHold = held.GetValueOrDefault(row.Id);
            row.Status = StatusOf(row);
        }
    }

    /// <summary>The worst first. An arrival nothing matched, once routed, is <see cref="NoRoute"/>.</summary>
    public static string StatusOf(ArrivalRow row) =>
        row.Failed > 0 ? Failed
        : row.BadResponse > 0 ? BadResponse
        : row.OnHold > 0 ? OnHold
        : row.Processing > 0 ? Processing
        : row.Deliveries == 0 ? NoRoute
        : Success;
}
