using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Model;

namespace SW.Bitween.Resources.Xchanges;

/// <summary>
/// Works out what a bulk retry would do: which exchanges the selection comes to, which of them
/// have already been retried and so hand over to a later attempt, and which cannot be retried at
/// all.
/// </summary>
/// <remarks>
/// Shared by the preview and the retry itself so that what someone confirms is what runs. Built by
/// hand rather than injected, like <c>RetryGroupBudget</c> - it is a piece of one request's work,
/// not a service.
/// </remarks>
internal sealed class BulkRetryPlanner
{
    /// <summary>
    /// The largest selection a retry asked directly carries out. Every exchange retried means reading
    /// its input back out of storage and writing a new exchange, in sequence, inside the one request -
    /// so the ceiling is about what can finish before something upstream gives up waiting, not about
    /// the database. A bigger selection is retried in rounds of this many, or in the background.
    /// </summary>
    internal const int Limit = 500;

    /// <summary>
    /// The largest selection a preview works out, and a retry in the background carries out - as the
    /// admin UI asks it. Past it the caller is asked to narrow the selection.
    /// </summary>
    /// <remarks>
    /// A retry this size doesn't put it all on the queues at once: it keeps <see cref="BulkRetry"/>'s
    /// window of exchanges waiting at most, so it goes at the pipeline's pace.
    /// </remarks>
    internal const int MaxSelection = 500_000;

    /// <summary>
    /// How many substitutions, and how many skips, a plan names; the rest are counted. A selection of
    /// hundreds of thousands would otherwise answer with tens of megabytes no one reads past the top.
    /// </summary>
    internal const int Listed = 1_000;

    /// <summary>
    /// Guards the walk to the newest attempt against a cycle in the data, the same way
    /// <see cref="RetryTree"/> does. No honest chain approaches it.
    /// </summary>
    private const int MaxDepth = 100;

    private readonly BitweenDbContext _dbContext;

    internal BulkRetryPlanner(BitweenDbContext dbContext) => _dbContext = dbContext;

    /// <summary>The plan to show or carry out, and the exchanges it would actually retry.</summary>
    internal sealed class Prepared
    {
        internal XchangeBulkRetryPlan Plan { get; init; }
        internal List<string> Targets { get; init; } = new List<string>();
    }

    /// <param name="upTo">
    /// The largest selection to work out: <see cref="Limit"/> for a retry, <see cref="MaxSelection"/>
    /// for a preview.
    /// </param>
    /// <param name="listTargets">
    /// Whether the plan lists <see cref="XchangeBulkRetryPlan.Targets"/>, for a caller retrying in rounds;
    /// one retrying in the background doesn't need them.
    /// </param>
    /// <param name="partnerId">A partner's own exchanges only, for the partner portal.</param>
    /// <param name="maxSelection">The largest selection the caller may retry, as the plan reports it.</param>
    /// <param name="onlyFinished">
    /// Leaves out an exchange that hasn't finished, as a partner's single retry does: only our team
    /// recovers the ones a broker outage left unprocessed.
    /// </param>
    internal async Task<Prepared> Prepare(XchangeBulkRetry request, int upTo, bool listTargets = true,
        int? partnerId = null, int maxSelection = MaxSelection, bool onlyFinished = false)
    {
        var selection = new XchangeSelection(_dbContext, partnerId);
        var selected = await selection.Resolve(request, upTo);

        if (selected.Count > upTo)
            return new Prepared
            {
                Plan = new XchangeBulkRetryPlan
                {
                    // A hand-picked list is already counted. A filter's selection was cut off at
                    // upTo + 1 to notice it was too long without reading it all, so that one is
                    // counted properly now - the caller is told how far past the line it is rather
                    // than just "501", and never a count of rows it did not ask about.
                    Selected = XchangeSelection.SearchOf(request) is null
                        ? selected.Count
                        : await selection.Count(request, upTo),
                    Limit = Limit,
                    MaxSelection = maxSelection,
                    OverLimit = true
                }
            };

        var newestAttempt = await FindNewestAttempts(selected);
        var state = await ReadState(newestAttempt.Values.Distinct().ToList());
        var reset = request.Reset;

        var plan = new XchangeBulkRetryPlan
        {
            Selected = selected.Count, Limit = Limit, MaxSelection = maxSelection, Listed = Listed
        };
        var targets = new List<string>();
        // The list keeps the order; the set answers "already in it" without walking up to MaxSelection entries.
        var targeted = new HashSet<string>();

        foreach (var selectedId in selected)
        {
            var targetId = newestAttempt[selectedId];

            if (targetId != selectedId)
                Substitute(plan, new XchangeRetrySubstitution
                {
                    SelectedId = selectedId,
                    RetryId = targetId
                });

            var reason = WhyNot(state.GetValueOrDefault(targetId), targetId != selectedId, reset, onlyFinished);
            if (reason != null)
            {
                Skip(plan, new XchangeRetrySkip { Id = targetId, Reason = reason });
                continue;
            }

            // Two selections in the same chain - an exchange and its own retry, say - come to the
            // same attempt, which is retried once.
            if (targeted.Add(targetId))
                targets.Add(targetId);
        }

        plan.WillRetry = targets.Count;
        if (listTargets) plan.Targets = targets;
        plan.Properties = await ReadPromotedProperties(plan);
        return new Prepared { Plan = plan, Targets = targets };
    }

    /// <summary>Counts a skip, and names it while fewer than <see cref="Listed"/> are named.</summary>
    internal static void Skip(XchangeBulkRetryPlan plan, XchangeRetrySkip skip)
    {
        plan.SkippedCount++;
        if (plan.Skipped.Count < Listed) plan.Skipped.Add(skip);
    }

    /// <summary>Counts a substitution, and names it while fewer than <see cref="Listed"/> are named.</summary>
    private static void Substitute(XchangeBulkRetryPlan plan, XchangeRetrySubstitution substitution)
    {
        plan.SubstitutedCount++;
        if (plan.Substituted.Count < Listed) plan.Substituted.Add(substitution);
    }

    /// <summary>
    /// Why this attempt will be left alone, or <c>null</c> when it will be retried. The wording
    /// says whose fault it is: the exchange the caller picked, or the later attempt standing in
    /// for it.
    /// </summary>
    private static string WhyNot(SelectionState state, bool substituted, bool reset, bool onlyFinished)
    {
        var subject = substituted ? "Its newest attempt" : "It";

        if (state == null)
            return "This exchange no longer exists.";

        // Only when the caller asked for the subscription's current configuration, which there is
        // no way to read once the subscription is gone. Checked here as well as at the moment of
        // retrying, because a plan that promises to retry something the retry then skips makes the
        // confirmation worthless - the whole point of showing it is that it is what will happen.
        if (reset && state.SubscriptionMissing)
            return $"{subject} cannot have its properties re-resolved: the subscription no longer exists.";

        if (state.ScheduledRetryOn != null)
            return $"{subject} already has an auto-retry scheduled. Run that now instead.";

        // An exchange with no result is deliberately not skipped as "still running". That is what
        // a broker outage leaves behind - hundreds of exchanges that were never processed and never
        // will be - and retrying those in bulk is the main thing a wide selection is for. Refusing
        // them would take the recovery path away to protect against double-running work that, in
        // the case anyone actually selects in bulk, is not running at all.

        if (state.Status == true && state.ResponseBad != true)
            return $"{subject} succeeded, so there is nothing to retry.";

        if (onlyFinished && state.Status == null)
            return $"{subject} hasn't finished yet.";

        return null;
    }

    /// <summary>
    /// The end of each selection's chain: for an exchange already retried, the attempt a retry
    /// would actually run, since the selected one is refused a second retry.
    /// </summary>
    /// <remarks>
    /// One query per round for the whole selection at once, rather than a walk per exchange -
    /// five hundred selections down a chain of four is four queries, not two thousand.
    /// </remarks>
    private async Task<Dictionary<string, string>> FindNewestAttempts(List<string> selected)
    {
        var newest = selected.ToDictionary(id => id, id => id);

        for (var depth = 0; depth < MaxDepth; depth++)
        {
            // Where each selection has got to so far. Asking about that frontier - rather than
            // about one level of the tree, tracking which nodes the walk had already seen - is what
            // keeps selections that sit in the same chain consistent with each other. With a seen
            // set, a selection lagging behind another stopped dead on a node the leader had already
            // stepped over, and was reported as "already retried, its newest attempt runs instead"
            // naming an attempt that had itself been retried. Retrying that then threw
            // ALREADY_RETRIED and took the whole bulk retry with it.
            var frontier = newest.Values.Distinct().ToList();

            var children = await _dbContext.Set<Xchange>().AsNoTracking()
                .Where(x => frontier.Contains(x.RetryFor))
                .Select(x => new { x.Id, x.RetryFor, x.StartedOn })
                .ToListAsync();

            if (children.Count == 0) break;

            // One retry per exchange is the rule, but exchanges retried before it was enforced can
            // have more than one. Follow the newest, and let the retry tree in the drawer be where
            // the fork is shown - a bulk retry has to choose something, and the newest attempt is
            // the one that reflects where the work actually got to.
            var step = children
                .GroupBy(c => c.RetryFor)
                .ToDictionary(g => g.Key, g => g.OrderByDescending(c => c.StartedOn).First().Id);

            var advanced = false;
            foreach (var key in newest.Keys.ToList())
                if (step.TryGetValue(newest[key], out var child) && child != newest[key])
                {
                    newest[key] = child;
                    advanced = true;
                }

            // Nothing moved, so every selection is at the end of its chain. This is also the way
            // out of a cycle in the data, which would otherwise keep advancing until MaxDepth.
            if (!advanced) break;
        }

        return newest;
    }

    /// <summary>
    /// What the payload promoted, for each exchange the plan names on either side of a
    /// substitution or in a skip - so the caller can describe them the way the exchange list does
    /// rather than by id alone.
    /// </summary>
    private async Task<Dictionary<string, IDictionary<string, string>>> ReadPromotedProperties(
        XchangeBulkRetryPlan plan)
    {
        var named = plan.Substituted.Select(s => s.SelectedId)
            .Concat(plan.Substituted.Select(s => s.RetryId))
            .Concat(plan.Skipped.Select(s => s.Id))
            .Distinct()
            .ToList();

        if (named.Count == 0)
            return new Dictionary<string, IDictionary<string, string>>();

        var rows = await (
            from promoted in _dbContext.Set<XchangePromotedProperties>()
            join xchange in _dbContext.Set<Xchange>() on promoted.Id equals xchange.Id
            join document in _dbContext.Set<Document>() on xchange.DocumentId equals document.Id
            where named.Contains(promoted.Id)
            select new { promoted.Id, promoted.Properties, Definition = document.PromotedProperties }
        ).AsNoTracking().ToListAsync();

        return rows.ToDictionary(r => r.Id,
            r => (IDictionary<string, string>)r.Properties.InDefinedOrder(r.Definition));
    }

    private sealed class SelectionState
    {
        public string Id { get; set; }
        public bool? Status { get; set; }
        public bool? ResponseBad { get; set; }
        public System.DateTime? ScheduledRetryOn { get; set; }

        /// <summary>
        /// Covers an exchange that never had a subscription - a document-only one - as well as one
        /// whose subscription has since been deleted. Both leave a reset with nothing to read.
        /// </summary>
        public bool SubscriptionMissing { get; set; }
    }

    private async Task<Dictionary<string, SelectionState>> ReadState(List<string> ids)
    {
        var rows = await (
            from xchange in _dbContext.Set<Xchange>()
            join result in _dbContext.Set<XchangeResult>() on xchange.Id equals result.Id into xr
            from result in xr.DefaultIfEmpty()
            join delayed in _dbContext.Set<DelayedRetry>() on xchange.Id equals delayed.Id into dr
            from delayed in dr.DefaultIfEmpty()
            where ids.Contains(xchange.Id)
            select new SelectionState
            {
                Id = xchange.Id,
                Status = result.Success,
                ResponseBad = result.ResponseBad,
                ScheduledRetryOn = delayed != null ? delayed.On : (System.DateTime?)null,
                SubscriptionMissing = xchange.SubscriptionId == null ||
                    !_dbContext.Set<Subscription>().Any(sub => sub.Id == xchange.SubscriptionId)
            }).AsNoTracking().ToListAsync();

        return rows.ToDictionary(r => r.Id);
    }
}
