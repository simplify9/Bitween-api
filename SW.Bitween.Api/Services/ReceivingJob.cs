using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using SW.Bitween.Domain;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using SW.Scheduler;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using SW.Bitween.Services.Adapters;
using SW.Bitween.Domain.ScheduledJobs;

namespace SW.Bitween;

/// <param name="SubscriptionId">
/// The scheduled job's id. Named for what it was: these parameters are stored with every trigger in
/// the scheduler, and a job kept the id its Receiving subscription had, so the triggers registered
/// before jobs were their own still run it.
/// </param>
public record ReceivingJobParams(int SubscriptionId, string? CronExpression);

[ScheduleConfig(AllowConcurrentExecution = false, MisfireInstructions = MisfireInstructions.Skip)]
public class ReceivingJob(
    BitweenDbContext dbContext,
    RunFlagUpdater runFlagUpdater,
    IAdapterInvoker adapterInvoker,
    XchangeService xchangeService,
    FilterService filterService,
    IInfolinkCache cache,
    ILogger<ReceivingJob> logger,
    Services.ReceiverBookmarks bookmarks = null,
    BitweenOptions options = null) : IScheduledJob<ReceivingJobParams>
{
    /// <summary>A route that can take items now, with the subscription it runs them through.</summary>
    private record Taker(Domain.Gateway.Route Route, Subscription Subscription);

    public async Task Execute(ReceivingJobParams jobParams)
    {
        var job = await dbContext.Set<ScheduledJob>()
            .Include(j => j.Routes)
            .FirstOrDefaultAsync(j => j.Id == jobParams.SubscriptionId && !j.Inactive);

        if (job == null) return;

        // Routes that are on, running a subscription that is on and reads what the job picks up.
        var takers = new List<Taker>();
        foreach (var route in job.Routes.Where(r => !r.Inactive).OrderBy(r => r.Id))
        {
            var subscription = await cache.SubscriptionByIdAsync(route.SubscriptionId);
            if (subscription != null && subscription.DocumentId == job.DocumentId)
                takers.Add(new Taker(route, subscription));
        }

        if (Services.Mirror.MirrorTraffic.HoldsScheduledRun(options,
                takers.Count > 0 && takers.All(t => t.Subscription.PausedOn != null), jobParams.CronExpression))
        {
            // Held, but its next run still moves on, so its page doesn't show one in the past.
            try { job.SetSchedules(); await dbContext.SaveChangesAsync(); }
            catch (BitweenException) { }
            return;
        }

        // Atomic DB-level guard: returns false if another execution is already running.
        var isIdle = await runFlagUpdater.MarkJobAsRunning(job.Id);
        if (!isIdle) return;

        var startedOn = DateTime.UtcNow;
        // Populated as items come in, so a mid-loop failure still leaves the ones that
        // did make it through visible on the attempt record rather than orphaned.
        var createdExchangeIds = new List<string>();
        var unrouted = new List<string>();

        // Advances regardless of outcome: the Quartz trigger fires on its own cron no
        // matter what happens below, so "next run" has to track that, not the receive
        // step's success - otherwise a receiver that keeps failing freezes ReceiveOn
        // in the past forever while the job keeps firing on schedule underneath it.
        // Isolated in its own try: a schedule problem is unrelated to receiving and
        // must not stop the step below from running.
        try
        {
            job.SetSchedules();
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Could not advance the schedule for scheduled job {JobId}", job.Id);
        }

        try
        {
            var globals = await dbContext.Set<GlobalAdapterValuesSet>().ToArrayAsync();
            var receiverProperties = job.ReceiverProperties.ToDictionary();
            var everyPartner = StartupValuesFiller.NamesEveryPartner(receiverProperties) ? await cache.ListPartnersAsync() : null;
            var startupParameters = receiverProperties.Fill(null, globals, everyPartner)
                .WithDataSource(job.DataSourceId)
                // The receiver's cursor is namespaced by this. Without it, two jobs polling one
                // data source share a cursor and split the rows between them. The job's id is the
                // one its subscription had, so a cursor kept from before is still found.
                .WithSubscription(job.Id);

            // A receiver that keeps a bookmark is handed the one its last good run left.
            string bookmark = null;
            var keepsBookmark = bookmarks != null && await bookmarks.KeptByAsync(job.ReceiverRef);
            if (keepsBookmark)
            {
                bookmark = (await bookmarks.GetAsync(job.Id, job.ReceiverRef))?.Value;
                if (bookmark != null) startupParameters[Services.ReceiverBookmarks.StartupKey] = bookmark;
            }

            await RunReceiver(job, takers, startupParameters, createdExchangeIds, unrouted,
                keepsBookmark ? next => bookmarks.SetAsync(job.Id, job.ReceiverRef, next) : null, bookmark);

            if (unrouted.Count > 0 && job.WhenNoRoute == NoRouteAction.Fail)
                throw new NoRouteForItemsException(unrouted, leftAtSource: !keepsBookmark);

            job.SetHealth();
            RecordAttempt(job.Id, startedOn,
                createdExchangeIds.Count > 0 ? ReceiveOutcome.Received : ReceiveOutcome.NoNewData,
                null, createdExchangeIds, unrouted);
        }
        catch (Exception ex)
        {
            job.SetHealth(ex.ToString());
            RecordAttempt(job.Id, startedOn, ReceiveOutcome.Failed, ex.ToString(), createdExchangeIds, unrouted);
            logger.LogError(ex, "Error processing receiver for scheduled job {JobId}", job.Id);
        }
        finally
        {
            await runFlagUpdater.MarkJobAsIdle(job.Id);
        }

        await dbContext.SaveChangesAsync();
    }

    private void RecordAttempt(
        int jobId, DateTime startedOn, ReceiveOutcome outcome, string errorMessage,
        List<string> exchangeIds, List<string> unrouted)
    {
        dbContext.Add(new ReceiveAttempt
        {
            ScheduledJobId = jobId,
            StartedOn = startedOn,
            FinishedOn = DateTime.UtcNow,
            Outcome = outcome,
            ErrorMessage = errorMessage,
            ExchangeIds = exchangeIds.ToArray(),
            Unrouted = unrouted.ToArray(),
        });
    }

    /// <summary>
    /// The routes that take an item, each with the partner it runs as: every one whose name pattern
    /// and condition it meets, and that finds its partner when it looks for one by a value in the
    /// item; or, when none does, the fallback. A condition that can't be read from the item throws, as
    /// two partners with its value do, and the item is left at the source as one that could not be received.
    /// </summary>
    private async Task<List<(Domain.Gateway.Route, Subscription, Partner)>> TakersOf(ScheduledJob job,
        IReadOnlyList<Taker> takers, XchangeFile item)
    {
        var taking = new List<(Domain.Gateway.Route, Subscription, Partner)>();
        foreach (var taker in takers.Where(t => !t.Route.Fallback))
        {
            if (!NamePatterns.Matches(taker.Route.NamePattern, item.Filename)) continue;
            if (taker.Route.MatchExpression != null
                && !await filterService.Matches(job.DocumentId, item, taker.Route.MatchExpression)) continue;
            var partner = await PartnerOf(taker.Route);
            if (taker.Route.PartnerMatch is { } match)
            {
                var value = await filterService.PromotedValue(job.DocumentId, item, match.DocumentProperty);
                partner = Services.PartnerMatching.Find(await cache.ListPartnersAsync(), match, value);
                if (partner == null) continue;
            }
            taking.Add((taker.Route, taker.Subscription, partner));
        }

        if (taking.Count == 0 && takers.FirstOrDefault(t => t.Route.Fallback) is { } fallback)
            taking.Add((fallback.Route, fallback.Subscription, await PartnerOf(fallback.Route)));
        return taking;

        async Task<Partner> PartnerOf(Domain.Gateway.Route route) =>
            route.PartnerId is { } id ? await cache.PartnerByIdAsync(id) : null;
    }

    private async Task RunReceiver(
        ScheduledJob job, IReadOnlyList<Taker> takers, IDictionary<string, string> startupParameters,
        List<string> createdExchangeIds, List<string> unrouted, Func<string, Task> keepBookmark = null,
        string bookmark = null)
    {
        // One session for the whole run: Initialize, the listing, every GetFile and DeleteFile, and
        // Finalize all have to reach the SAME instance, or Initialize runs somewhere the listing
        // never sees. A resident receiver is rented from the pool and held for the duration; a
        // classic one is spawned; a native one is just an object. The pipeline cannot tell.
        await using var session = await adapterInvoker.BeginAsync(
            job.ReceiverRef, AdapterRole.Receiver, startupParameters);

        await session.InvokeAsync(nameof(IInfolinkReceiver.Initialize));

        // Finalize runs whatever happens in between: it is what closes the connection, and for POP3
        // what commits the deletes of the messages that were taken.
        var failed = new List<string>();
        try
        {
            var fileList = (await session.InvokeAsync<IEnumerable<string>>(nameof(IInfolinkReceiver.ListFiles))).ToList();

            logger.LogInformation("Scheduled job '{JobId}' found {Count} items for retrieval.", job.Id, fileList.Count);

            // One item at a time, each on its own. An item that could not be read or submitted used to
            // end the run, and since it stays at the source it ended every run after: one corrupt
            // file at the top of the listing and nothing behind it was ever received. Now it is left
            // where it is, reported, and the rest go through.
            foreach (var file in fileList)
            {
                IReadOnlyList<string> exchangeIds;
                try
                {
                    var xchangeFile = await session.InvokeAsync<XchangeFile>(nameof(IInfolinkReceiver.GetFile), file);
                    var taking = await TakersOf(job, takers, xchangeFile);
                    if (taking.Count == 0)
                    {
                        // No route takes it. Left, it stays for a route to come; dropped, it goes
                        // and only its arrival says it came. Failing the run leaves it too.
                        unrouted.Add(xchangeFile.Filename ?? file);
                        if (job.WhenNoRoute == NoRouteAction.Drop)
                        {
                            await xchangeService.RecordUnroutedJobItem(job.Id, job.DocumentId, xchangeFile);
                            await session.InvokeAsync(nameof(IInfolinkReceiver.DeleteFile), file);
                        }
                        continue;
                    }

                    logger.LogInformation("Submitting received item of scheduled job '{JobId}' to {Count} route(s).",
                        job.Id, taking.Count);
                    exchangeIds = await xchangeService.SubmitJobItem(job.Id, job.DocumentId, taking, xchangeFile);
                }
                catch (Exception ex)
                {
                    logger.LogError(ex, "Scheduled job {JobId} could not receive {File}; it is left at the source.", job.Id, file);
                    failed.Add($"{file}: {ex.Message}");
                    continue;
                }

                createdExchangeIds.AddRange(exchangeIds);
                // Only once every route's exchange exists: deleting first could lose the item to a
                // failure between the two.
                await session.InvokeAsync(nameof(IInfolinkReceiver.DeleteFile), file);
            }

            // Only once every item was taken in: a bookmark moved past one that failed would leave
            // it behind for good. Asked before Finalize, while the receiver still has the run. An
            // item no route took doesn't hold it back: a receiver that reads forward can't leave one.
            if (keepBookmark != null && failed.Count == 0)
            {
                var next = await session.InvokeAsync<string>(Services.ReceiverBookmarks.Method);
                if (!string.IsNullOrEmpty(next) && next != bookmark) await keepBookmark(next);
            }
        }
        finally
        {
            await session.InvokeAsync(nameof(IInfolinkReceiver.Finalize));
        }

        if (failed.Count > 0)
            throw new ReceiverPartlyFailedException(failed);
    }
}

/// <summary>Items no route took, on a job set to fail the run for them.</summary>
/// <remarks>A receiver that reads forward from a bookmark has moved past them; one that deletes what it takes has left them.</remarks>
public class NoRouteForItemsException(IReadOnlyCollection<string> names, bool leftAtSource = true)
    : Exception($"{names.Count} item(s) matched no route and " +
                (leftAtSource ? "were left at the source" : "were skipped: this receiver reads on from where it stopped") +
                ":\n" + string.Join("\n", names));

/// <summary>
/// Some items of a run could not be received. Thrown once the rest have been, so the run is
/// recorded as failed with each item's reason while the exchanges it did create are kept.
/// </summary>
public class ReceiverPartlyFailedException(IReadOnlyCollection<string> failures)
    : Exception($"{failures.Count} item(s) could not be received and were left at the source:\n" +
                string.Join("\n", failures));
