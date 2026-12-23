using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.Xchanges;

/// <summary>
/// The exchanges a bulk action on the exchange list covers - a bulk retry, a files export: the rows
/// picked by hand, or everything a "select all matching" filter matches minus the rows unticked after.
/// </summary>
/// <remarks>
/// Built by hand rather than injected, like <see cref="BulkRetryPlanner"/>: a piece of one request's
/// work, not a service.
/// </remarks>
/// <param name="partnerId">A partner's own exchanges only, for the partner portal: anything else picked or matched is left out.</param>
internal sealed class XchangeSelection(BitweenDbContext dbContext, int? partnerId = null)
{
    /// <summary>
    /// The search a "select all matching" came from, or null for a hand-picked list. The one place
    /// that reads it, so what a caller is checked against is always what is then selected.
    /// </summary>
    internal static SearchyRequest SearchOf(IXchangeSelection request) =>
        request.Filters is { Count: > 0 } ? new SearchyRequest(request.Filters.ToArray())
        : string.IsNullOrWhiteSpace(request.Filter) ? null
        : new SearchyRequest(request.Filter);

    /// <summary>
    /// The selected ids. For a filter, at most <paramref name="limit"/> + 1 of them: one past the limit
    /// is all it takes to know the selection is too big, and stops a "select all" over a wide filter
    /// from reading a million ids to refuse them.
    /// </summary>
    internal async Task<List<string>> Resolve(IXchangeSelection request, int limit)
    {
        if (SearchOf(request) is null)
        {
            var ids = (request.Ids ?? new List<string>()).Where(id => id != null).Distinct().ToList();
            if (partnerId is not { } partner) return ids;
            // Someone else's exchange is simply not in a partner's selection.
            var theirs = (await dbContext.Set<SW.Bitween.Domain.Xchange>().AsNoTracking()
                .Where(x => ids.Contains(x.Id) && x.PartnerId == partner).Select(x => x.Id).ToListAsync()).ToHashSet();
            return ids.Where(theirs.Contains).ToList();
        }

        var exclude = request.ExcludeIds ?? new List<string>();

        return await (await Query(request))
            .Where(r => !exclude.Contains(r.Id))
            .Select(r => r.Id)
            .Take(limit + 1)
            .ToListAsync();
    }

    /// <summary>
    /// How many exchanges a filter's selection really holds, for saying how far past
    /// <paramref name="limit"/> it is: counted to ten times past it at most.
    /// </summary>
    internal async Task<int> Count(IXchangeSelection request, int limit)
    {
        var exclude = request.ExcludeIds ?? new List<string>();
        return await (await Query(request))
            .Where(r => !exclude.Contains(r.Id))
            // Same reason the search caps its own count: counting every match has to visit every
            // matching row. The number is only being used to say "too many", so it stops well past
            // the limit - far enough that the number said is never one under it.
            .Take(Math.Max(Search.CountCap, limit * 10) + 1)
            .CountAsync();
    }

    /// <summary>
    /// The exchanges a "select all matching" came from, filtered exactly as the search would have
    /// filtered them.
    /// </summary>
    /// <remarks>
    /// The query itself lives in <see cref="XchangeFilters.FilteredRowsAsync"/>, shared with the
    /// summary so the counts above the list and the set a bulk action acts on are the same rows -
    /// read its remarks before filtering on a new column.
    /// </remarks>
    private Task<IQueryable<XchangeRow>> Query(IXchangeSelection request) =>
        XchangeFilters.FilteredRowsAsync(dbContext, SearchOf(request), partnerId: partnerId);
}
