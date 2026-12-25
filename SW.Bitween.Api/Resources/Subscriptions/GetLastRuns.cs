using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using SW.Scheduler;

namespace SW.Bitween.Resources.Subscriptions;

/// <summary>
/// The newest run of every scheduled subscription, so a list can show a last-run
/// column without asking per row.
/// </summary>
[HandlerName("lastruns")]
public class GetLastRuns(
    BitweenDbContext dbContext,
    RequestContext requestContext,
    IScheduleRepository scheduleRepo,
    SchedulerOptions schedulerOptions) : IQueryHandler<SearchSubscriptionLastRunsModel, object>
{
    /// <summary>How many recent runs the success ratio is measured over.</summary>
    private const int RecentWindow = 20;

    private readonly BitweenDbContext dbContext = dbContext;
    private readonly RequestContext requestContext = requestContext;
    private readonly IScheduleRepository scheduleRepo = scheduleRepo;
    private readonly SchedulerOptions schedulerOptions = schedulerOptions;

    public async Task<object> Handle(SearchSubscriptionLastRunsModel request)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.View);

        // Aggregations by their subscription; scheduled jobs by the job, whose runs carry its id,
        // answered under its first subscription as the scheduled-jobs list names it.
        var subscriptions = await dbContext.Set<Subscription>()
            .AsNoTracking()
            .Where(s => s.Type == SubscriptionType.Aggregation)
            .Select(s => new { s.Id, ReportAs = s.Id, s.Type, JobId = (int?)null })
            .ToListAsync();
        subscriptions.AddRange(await dbContext.Set<Domain.ScheduledJobs.ScheduledJob>().AsNoTracking()
            .Select(j => new
            {
                j.Id,
                ReportAs = j.Routes.OrderBy(r => r.Id).Select(r => (int?)r.SubscriptionId).FirstOrDefault() ?? j.Id,
                Type = SubscriptionType.Receiving,
                JobId = (int?)j.Id
            })
            .ToListAsync());

        var since = DateTime.UtcNow.AddDays(-schedulerOptions.RetentionDays);
        var results = new List<SubscriptionLastRunModel>();

        // One small indexed query per scheduled subscription. The subscription id
        // only exists inside the execution's JSON parameter, so there is nothing to
        // GROUP BY - but each of these is an ordered top-N, and the alternative
        // (pulling a whole retention window of every job's executions and grouping
        // in memory) is far worse on an instance with chatty schedules.
        //
        // Taking the window rather than just the newest row gets the success ratio
        // out of the same query instead of a second aggregate per subscription.
        foreach (var s in subscriptions)
        {
            var job = scheduleRepo.GetJobDefinitions()
                .Single(d => d.JobType == SubscriptionRunHistory.JobTypeFor(s.Type));
            var manualPrefix = SubscriptionRunHistory.ManualPrefix(job);

            var window = await SubscriptionRunHistory
                .Query(dbContext, job, s.Id, since)
                .Take(RecentWindow)
                .Select(j => new
                {
                    j.StartTimeUtc,
                    j.EndTimeUtc,
                    j.DurationMs,
                    j.Success,
                    j.Error,
                    j.Node,
                    Manual = j.JobName.StartsWith(manualPrefix)
                })
                .ToListAsync();

            if (window.Count == 0) continue;

            // A run that failed inside itself - the source refused it, say - is caught and kept as its
            // attempt, so to the scheduler it went well.
            var oldest = window[^1].StartTimeUtc;
            var failures = await dbContext.Set<ReceiveAttempt>().AsNoTracking()
                .Where(a => (s.JobId != null ? a.ScheduledJobId == s.JobId : a.SubscriptionId == s.Id)
                            && a.StartedOn >= oldest && a.Outcome == ReceiveOutcome.Failed)
                .Select(a => new { a.StartedOn, a.ErrorMessage })
                .ToListAsync();
            var runs = window.Select(j =>
            {
                var failure = failures.FirstOrDefault(a => a.StartedOn >= j.StartTimeUtc && a.StartedOn <= j.EndTimeUtc);
                return new { Success = failure == null ? j.Success : false, Error = failure?.ErrorMessage ?? j.Error };
            }).ToList();

            var last = window[0];
            results.Add(new SubscriptionLastRunModel
            {
                SubscriptionId = s.ReportAs,
                ScheduledJobId = s.JobId,
                StartedOn = last.StartTimeUtc,
                EndedOn = last.EndTimeUtc,
                DurationMs = last.DurationMs,
                Success = runs[0].Success,
                Error = runs[0].Error,
                Node = last.Node,
                Manual = last.Manual,
                RecentTotal = runs.Count(j => j.Success != null),
                RecentSucceeded = runs.Count(j => j.Success == true)
            });
        }

        return results;
    }
}
