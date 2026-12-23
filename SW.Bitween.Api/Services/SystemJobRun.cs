using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Quartz;
using Quartz.Impl.Matchers;
using SW.Scheduler;

namespace SW.Bitween;

/// <summary>One of Bitween's own scheduled jobs, as the scheduler has it: when it ran, when it runs next, and whether it is running.</summary>
/// <param name="States">The state of each of its triggers; none when it isn't scheduled.</param>
internal sealed record SystemJobRun(string Cron, DateTime? LastRanOn, DateTime? NextRunOn, bool RunningNow,
    IReadOnlyCollection<TriggerState> States)
{
    /// <summary>
    /// Running on this server or on another. This one knows what it is executing. For the others there is
    /// the trigger: these jobs never run twice at once, so the scheduler blocks a job's triggers in the
    /// database from when it starts until it ends.
    /// </summary>
    internal static async Task<SystemJobRun> ReadAsync(IScheduler scheduler, IScheduledJobDefinition job)
    {
        if (job == null) return new SystemJobRun(null, null, null, false, []);

        DateTime? next = null, previous = null;
        string cron = null;
        var states = new List<TriggerState>();
        foreach (var key in await scheduler.GetJobKeys(GroupMatcher<JobKey>.GroupEquals(job.Group)))
        foreach (var trigger in await scheduler.GetTriggersOfJob(key))
        {
            states.Add(await scheduler.GetTriggerState(trigger.Key));
            var n = trigger.GetNextFireTimeUtc()?.UtcDateTime;
            var p = trigger.GetPreviousFireTimeUtc()?.UtcDateTime;
            if (n != null && (next == null || n < next)) next = n;
            if (p != null && (previous == null || p > previous)) previous = p;
            cron ??= (trigger as ICronTrigger)?.CronExpressionString;
        }

        // By the job's group, not its type: the scheduler runs every job inside a type of its own.
        var here = (await scheduler.GetCurrentlyExecutingJobs()).Any(c => c.JobDetail.Key.Group == job.Group);
        return new SystemJobRun(cron, previous, next, here || states.Contains(TriggerState.Blocked), states);
    }
}
