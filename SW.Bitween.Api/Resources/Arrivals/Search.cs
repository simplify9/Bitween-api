using System;
using System.Collections.Generic;
using System.Data;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.EfCoreExtensions;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.Bitween.Resources.Xchanges;
using SW.Bitween.Services.Arrivals;
using SW.Bitween.Services.XchangeStates;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.Arrivals;

/// <summary>
/// The Exchanges page grouped by arrival: the arrivals whose exchanges match the list's filter,
/// newest first, each with how its deliveries went. Takes the same filters as the exchange search.
/// </summary>
/// <remarks>
/// <para>
/// A filter selects exchanges, as on the flat list, and an arrival is listed when any of its
/// exchanges is selected. So a promoted value, a subscription or a partner finds the arrivals that
/// had a matching delivery. The Success tab is the exception: it lists arrivals whose every delivery
/// succeeded, not arrivals with one success among failures, so it agrees with the status each row shows.
/// </para>
/// <para>
/// Refused with <c>ARRIVALS_NOT_READY</c> until the index over <see cref="Xchange.ArrivalId"/> is
/// built (see <see cref="XchangeArrivalIndex"/>): without it each arrival would read the whole table.
/// Exchanges from before arrivals carry none, so they are only on the flat list.
/// </para>
/// </remarks>
public class Search(BitweenDbContext dbContext, BitweenOptions options, RequestContext requestContext)
    : ISearchyHandler
{
    public async Task<object> Handle(SearchyRequest searchyRequest, bool lookup = false, string searchPhrase = null)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Exchanges.View);
        if (!await XchangeArrivalIndex.IsReadyAsync(dbContext, options))
            throw new SWValidationException("ARRIVALS_NOT_READY",
                "Grouping by arrival is available once its index is built, a few minutes after an upgrade.");

        var successOnly = TakeSuccessFilter(searchyRequest);
        // Read before the exchange filters are applied: applying them takes the special ones out.
        var heldCanMatch = !successOnly && (searchyRequest.Conditions ?? [])
            .All(c => c.Filters.All(f => HeldFields.Contains(f.Field)));
        var rows = await XchangeFilters.FilteredRowsAsync(dbContext, searchyRequest);
        var held = heldCanMatch ? HeldRows(searchyRequest) : null;
        var pageSize = searchyRequest.PageSize > 0 ? searchyRequest.PageSize : 20;
        var wanted = Math.Max(0, searchyRequest.PageIndex) * pageSize + pageSize;

        await using var _ = await dbContext.Database.BeginTransactionAsync(IsolationLevel.ReadUncommitted);
        var ids = await NewestArrivalIdsAsync(rows, held, wanted, successOnly);
        var pageIds = ids.Skip(wanted - pageSize).ToList();
        var arrivals = await dbContext.Set<Arrival>().AsNoTracking().Where(a => pageIds.Contains(a.Id)).ToListAsync();
        var ordered = pageIds.Select(id => arrivals.FirstOrDefault(a => a.Id == id)).Where(a => a != null).ToList();

        return new SearchyResponse<ArrivalRow>
        {
            Result = await ArrivalRows.FromAsync(dbContext, ordered),
            // Capped like the exchange search's: "10,000+" past it.
            TotalCount = searchyRequest.CountRows
                ? (await NewestArrivalIdsAsync(rows, held, Xchanges.Search.CountCap + 1, successOnly)).Count
                : 0,
        };
    }

    /// <summary>
    /// The arrivals of the newest matching exchanges, newest first, until there are
    /// <paramref name="wanted"/> of them or no more match.
    /// </summary>
    /// <remarks>
    /// Read from the exchanges, newest first, through whatever index answers the filter, a few more
    /// each round. Starting from the arrivals instead walked every one of them for a filter that few
    /// exchanges match: a second on 400,000 arrivals for a partner with one call. An arrival is placed
    /// by its newest matching exchange, which is when it came in unless a later retry matched.
    /// </remarks>
    private async Task<List<string>> NewestArrivalIdsAsync(IQueryable<XchangeRow> rows, IQueryable<XchangeRow> held,
        int wanted, bool successOnly)
    {
        var found = new List<(string Id, DateTime On)>();
        var seen = new HashSet<string>();
        var read = 0;
        var batch = Math.Max(wanted * 4, 100);
        while (found.Count < wanted)
        {
            var next = await rows.Where(r => r.ArrivalId != null)
                .OrderByDescending(r => r.StartedOn).ThenByDescending(r => r.Id)
                .Skip(read).Take(batch).Select(r => new { r.ArrivalId, r.StartedOn }).ToListAsync();
            read += next.Count;
            var fresh = next.Where(r => seen.Add(r.ArrivalId)).ToList();
            var kept = successOnly ? (await AllDeliveredAsync(fresh.Select(r => r.ArrivalId).ToList())).ToHashSet() : null;
            found.AddRange(fresh.Where(r => kept == null || kept.Contains(r.ArrivalId)).Select(r => (r.ArrivalId, r.StartedOn)));
            if (next.Count < batch) break;
            batch = Math.Min(batch * 2, 20_000);
        }

        if (held != null)
        {
            // An arrival whose matching deliveries are all on hold has no exchange to be found by.
            // The newest `wanted` of these and of the above are enough for the newest `wanted` of both.
            var holds = await held.OrderByDescending(r => r.StartedOn)
                .Take(wanted * 4).Select(r => new { r.ArrivalId, r.StartedOn }).ToListAsync();
            found.AddRange(holds.Where(h => seen.Add(h.ArrivalId)).Select(h => (h.ArrivalId, h.StartedOn)));
        }

        return found.OrderByDescending(f => f.On).Select(f => f.Id).Take(wanted).ToList();
    }

    /// <summary>The filters a held delivery can be tested against. Status, error and promoted values are exchanges' only.</summary>
    private static readonly HashSet<string> HeldFields =
        ["SubscriptionId", "PartnerId", "DocumentId", "StartedOn", "CorrelationId", "ArrivalId", "LatestOnly"];

    /// <summary>
    /// Held deliveries, shaped as exchange rows so the list's own filters apply to them as they are:
    /// placed at the time their arrival came in.
    /// </summary>
    private IQueryable<XchangeRow> HeldRows(SearchyRequest searchyRequest) =>
        (from hold in dbContext.Set<OnHoldXchange>()
         where hold.ArrivalId != null
         join arrival in dbContext.Set<Arrival>() on hold.ArrivalId equals arrival.Id
         select new XchangeRow
         {
             Id = hold.ArrivalId,
             SubscriptionId = hold.SubscriptionId,
             DocumentId = arrival.DocumentId,
             StartedOn = arrival.ReceivedOn,
             CorrelationId = hold.CorrelationId,
             ArrivalId = hold.ArrivalId,
             PartnerId = hold.PartnerId ?? arrival.PartnerId,
         }).AsNoTracking().Search(searchyRequest.Conditions);

    /// <summary>Of these arrivals, those whose every delivery succeeded, in the same order.</summary>
    private async Task<List<string>> AllDeliveredAsync(List<string> ids)
    {
        if (ids.Count == 0) return ids;
        var notYet = await dbContext.Set<Xchange>().AsNoTracking()
            .Where(x => x.ArrivalId != null && ids.Contains(x.ArrivalId) && x.Retried == null && x.Status != null)
            .Select(x => x.ArrivalId).Distinct().ToListAsync();
        var held = await dbContext.Set<OnHoldXchange>().AsNoTracking()
            .Where(x => x.ArrivalId != null && ids.Contains(x.ArrivalId))
            .Select(x => x.ArrivalId).Distinct().ToListAsync();
        var delivered = await dbContext.Set<Xchange>().AsNoTracking()
            .Where(x => x.ArrivalId != null && ids.Contains(x.ArrivalId) && x.SubscriptionId != null)
            .Select(x => x.ArrivalId).Distinct().ToListAsync();
        var bad = notYet.Concat(held).ToHashSet();
        var any = delivered.ToHashSet();
        return ids.Where(id => any.Contains(id) && !bad.Contains(id)).ToList();
    }

    /// <summary>
    /// Takes a Success status filter out of the request, for the arrivals to be narrowed by instead:
    /// as an exchange filter it would select arrivals with any successful delivery.
    /// </summary>
    private static bool TakeSuccessFilter(SearchyRequest searchyRequest)
    {
        var condition = searchyRequest.Conditions?.FirstOrDefault();
        var success = condition?.Filters
            .Where(f => f.Field == "StatusFilter" && f.Value?.ToString() == "1").ToList() ?? [];
        foreach (var filter in success) condition!.Filters.Remove(filter);
        return success.Count > 0;
    }
}

/// <summary>Arrivals as the API returns them: names looked up, status worked out.</summary>
internal static class ArrivalRows
{
    public static async Task<List<ArrivalRow>> FromAsync(BitweenDbContext db, IReadOnlyCollection<Arrival> arrivals)
    {
        var rows = arrivals.Select(a => new ArrivalRow
        {
            Id = a.Id,
            Kind = a.Kind.ToString(),
            EntryId = a.EntryId,
            DocumentId = a.DocumentId,
            PartnerId = a.PartnerId,
            ReceivedOn = a.ReceivedOn,
            InputName = a.InputName,
            InputSize = a.InputSize,
            CorrelationId = a.CorrelationId,
        }).ToList();
        if (rows.Count == 0) return rows;

        var documentIds = arrivals.Select(a => a.DocumentId).Distinct().ToList();
        var documents = await db.Set<Document>().AsNoTracking().Where(d => documentIds.Contains(d.Id))
            .ToDictionaryAsync(d => d.Id, d => d.Name);
        var partnerIds = arrivals.Where(a => a.PartnerId != null).Select(a => a.PartnerId!.Value).Distinct().ToList();
        var partners = await db.Set<Partner>().AsNoTracking().Where(p => partnerIds.Contains(p.Id))
            .ToDictionaryAsync(p => p.Id, p => p.Name);

        List<int> Entries(ArrivalKind kind) => arrivals.Where(a => a.Kind == kind && a.EntryId != null)
            .Select(a => a.EntryId!.Value).Distinct().ToList();
        var apiIds = Entries(ArrivalKind.ApiGateway);
        var busIds = Entries(ArrivalKind.Broker);
        var jobIds = Entries(ArrivalKind.ScheduledJob);
        var apiGateways = await db.Set<ApiGateway>().AsNoTracking().Where(g => apiIds.Contains(g.Id))
            .ToDictionaryAsync(g => g.Id, g => g.Name);
        var busGateways = await db.Set<BusGateway>().AsNoTracking().Where(g => busIds.Contains(g.Id))
            .ToDictionaryAsync(g => g.Id, g => g.Name);
        var jobs = await db.Set<Subscription>().AsNoTracking().Where(s => jobIds.Contains(s.Id))
            .ToDictionaryAsync(s => s.Id, s => s.Name);

        foreach (var row in rows)
        {
            row.DocumentName = documents.GetValueOrDefault(row.DocumentId);
            row.PartnerName = row.PartnerId is { } p ? partners.GetValueOrDefault(p) : null;
            row.EntryName = (row.Kind, row.EntryId) switch
            {
                (nameof(ArrivalKind.ApiGateway), { } id) => apiGateways.GetValueOrDefault(id),
                (nameof(ArrivalKind.Broker), { } id) => busGateways.GetValueOrDefault(id),
                (nameof(ArrivalKind.ScheduledJob), { } id) => jobs.GetValueOrDefault(id),
                (nameof(ArrivalKind.InternalBus), _) => "Internal bus",
                (nameof(ArrivalKind.PartnerEndpoint), _) => "Partner endpoint",
                (nameof(ArrivalKind.ByHand), _) => "Created by hand",
                (nameof(ArrivalKind.Rehearsal), _) => "Mirror rehearsal",
                _ => null,
            };
        }

        await ArrivalStatuses.FillAsync(db, rows);
        return rows;
    }
}
