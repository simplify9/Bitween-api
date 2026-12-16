using System;
using System.Collections.Generic;
using System.Data;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.EfCoreExtensions;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Domain.ScheduledJobs;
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
/// </para>
/// <para>
/// Exchanges from before arrivals carry none. Each is listed on its own, as a row of kind
/// <c>Exchange</c>, in its place by date, so grouping hides nothing an upgrade left behind.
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
        var page = (await NewestAsync(rows, held, wanted, successOnly)).Skip(wanted - pageSize).ToList();
        var arrivalIds = page.Where(f => !f.Single).Select(f => f.Id).ToList();
        var arrivals = await dbContext.Set<Arrival>().AsNoTracking().Where(a => arrivalIds.Contains(a.Id)).ToListAsync();
        var built = (await ArrivalRows.FromAsync(dbContext, arrivals))
            .Concat(await ArrivalRows.FromXchangesAsync(dbContext, page.Where(f => f.Single).Select(f => f.Id).ToList()))
            .ToDictionary(r => (r.Id, r.XchangeId != null));

        return new SearchyResponse<ArrivalRow>
        {
            Result = page.Select(f => built.GetValueOrDefault((f.Id, f.Single))).Where(r => r != null).ToList(),
            // Capped like the exchange search's: "10,000+" past it.
            TotalCount = searchyRequest.CountRows
                ? (await NewestAsync(rows, held, Xchanges.Search.CountCap + 1, successOnly)).Count
                : 0,
        };
    }

    /// <summary>A row of the grouped list: an arrival, or an exchange from before arrivals on its own.</summary>
    private readonly record struct Found(string Id, bool Single, DateTime On);

    /// <summary>
    /// The arrivals of the newest matching exchanges, newest first, until there are
    /// <paramref name="wanted"/> of them or no more match. An exchange with no arrival counts as
    /// one on its own.
    /// </summary>
    /// <remarks>
    /// Read from the exchanges, newest first, through whatever index answers the filter, a few more
    /// each round. Starting from the arrivals instead walked every one of them for a filter that few
    /// exchanges match: a second on 400,000 arrivals for a partner with one call. An arrival is placed
    /// by its newest matching exchange, which is when it came in unless a later retry matched.
    /// </remarks>
    private async Task<List<Found>> NewestAsync(IQueryable<XchangeRow> rows, IQueryable<XchangeRow> held,
        int wanted, bool successOnly)
    {
        var found = new List<Found>();
        var seen = new HashSet<string>();
        // A little over what's wanted, then twice as many each round: a filter whose exchanges are
        // mostly of different arrivals is done in one, and one that isn't doesn't read the table.
        var batch = Math.Max(wanted + wanted / 4, 100);
        DateTime? lastOn = null;
        string lastId = null;
        while (found.Count < wanted)
        {
            // Carries on after the last row read rather than skipping past everything read so far,
            // which made each round read the earlier ones again.
            var after = lastOn is { } on
                ? rows.Where(r => r.StartedOn <= on && !(r.StartedOn == on && string.Compare(r.Id, lastId) >= 0))
                : rows;
            var next = await after
                .OrderByDescending(r => r.StartedOn).ThenByDescending(r => r.Id)
                .Take(batch).Select(r => new { r.Id, r.ArrivalId, r.StartedOn }).ToListAsync();
            if (next.Count > 0) (lastOn, lastId) = (next[^1].StartedOn, next[^1].Id);
            var fresh = next.Where(r => r.ArrivalId == null || seen.Add(r.ArrivalId))
                .Select(r => new Found(r.ArrivalId ?? r.Id, r.ArrivalId == null, r.StartedOn)).ToList();
            if (successOnly)
            {
                var delivered = (await AllDeliveredAsync(fresh.Where(f => !f.Single).Select(f => f.Id).ToList())).ToHashSet();
                var succeeded = (await SucceededAsync(fresh.Where(f => f.Single).Select(f => f.Id).ToList())).ToHashSet();
                fresh = fresh.Where(f => f.Single ? succeeded.Contains(f.Id) : delivered.Contains(f.Id)).ToList();
            }
            found.AddRange(fresh);
            if (next.Count < batch) break;
            batch = Math.Min(batch * 2, 20_000);
        }

        if (held != null)
        {
            // An arrival whose matching deliveries are all on hold has no exchange to be found by.
            // The newest `wanted` of these and of the above are enough for the newest `wanted` of both.
            // Counted by arrival, not by hold: one arrival can hold many deliveries.
            var holds = await held.GroupBy(r => r.ArrivalId)
                .Select(g => new { ArrivalId = g.Key, StartedOn = g.Max(r => r.StartedOn) })
                .OrderByDescending(h => h.StartedOn).Take(wanted).ToListAsync();
            found.AddRange(holds.Where(h => seen.Add(h.ArrivalId)).Select(h => new Found(h.ArrivalId, false, h.StartedOn)));
        }

        return found.OrderByDescending(f => f.On).Take(wanted).ToList();
    }

    /// <summary>Of these exchanges, those that succeeded: what the Success tab keeps of the ones listed on their own.</summary>
    private async Task<List<string>> SucceededAsync(List<string> ids) =>
        ids.Count == 0
            ? ids
            : await dbContext.Set<XchangeResult>().AsNoTracking()
                .Where(r => ids.Contains(r.Id) && r.Success && !r.ResponseBad)
                .Select(r => r.Id).ToListAsync();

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
        var jobs = await db.Set<ScheduledJob>().AsNoTracking().Where(j => jobIds.Contains(j.Id))
            .ToDictionaryAsync(j => j.Id, j => j.Name);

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

    /// <summary>
    /// Exchanges from before arrivals, each as a row of its own: its subscription where an arrival
    /// shows its entry point, and its own outcome as the status.
    /// </summary>
    public static async Task<List<ArrivalRow>> FromXchangesAsync(BitweenDbContext db, IReadOnlyCollection<string> ids)
    {
        if (ids.Count == 0) return [];
        var found = await (from x in db.Set<Xchange>().AsNoTracking()
                           where ids.Contains(x.Id)
                           join result in db.Set<XchangeResult>() on x.Id equals result.Id into xr
                           from result in xr.DefaultIfEmpty()
                           join subscriber in db.Set<Subscription>() on x.SubscriptionId equals subscriber.Id into xs
                           from subscriber in xs.DefaultIfEmpty()
                           join document in db.Set<Document>() on x.DocumentId equals document.Id into xd
                           from document in xd.DefaultIfEmpty()
                           select new
                           {
                               x.Id,
                               x.SubscriptionId,
                               SubscriptionName = subscriber.Name,
                               x.DocumentId,
                               DocumentName = document.Name,
                               // The same fallback the exchange list makes for rows older than the column.
                               PartnerId = x.PartnerId ?? subscriber.PartnerId,
                               x.StartedOn,
                               x.InputName,
                               x.InputSize,
                               x.CorrelationId,
                               HasResult = result != null,
                               Success = result != null && result.Success,
                               ResponseBad = result != null && result.ResponseBad,
                           }).ToListAsync();

        var partnerIds = found.Where(x => x.PartnerId != null).Select(x => x.PartnerId!.Value).Distinct().ToList();
        var partners = await db.Set<Partner>().AsNoTracking().Where(p => partnerIds.Contains(p.Id))
            .ToDictionaryAsync(p => p.Id, p => p.Name);

        return found.Select(x =>
        {
            var status = !x.HasResult ? ArrivalStatuses.Processing
                : !x.Success ? ArrivalStatuses.Failed
                : x.ResponseBad ? ArrivalStatuses.BadResponse
                : ArrivalStatuses.Success;
            return new ArrivalRow
            {
                Id = x.Id,
                XchangeId = x.Id,
                Kind = "Exchange",
                EntryId = x.SubscriptionId,
                EntryName = x.SubscriptionName,
                DocumentId = x.DocumentId,
                DocumentName = x.DocumentName,
                PartnerId = x.PartnerId,
                PartnerName = x.PartnerId is { } p ? partners.GetValueOrDefault(p) : null,
                ReceivedOn = x.StartedOn,
                InputName = x.InputName,
                InputSize = x.InputSize,
                CorrelationId = x.CorrelationId,
                Status = status,
                Deliveries = x.SubscriptionId != null ? 1 : 0,
                Failed = status == ArrivalStatuses.Failed ? 1 : 0,
                BadResponse = status == ArrivalStatuses.BadResponse ? 1 : 0,
                Processing = status == ArrivalStatuses.Processing ? 1 : 0,
            };
        }).ToList();
    }
}
