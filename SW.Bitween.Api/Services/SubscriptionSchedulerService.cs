using SW.Bitween.Domain;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using SW.Scheduler;
using System;
using System.Threading.Tasks;

using System.Collections.Generic;
using SW.Bitween.Domain.ScheduledJobs;

namespace SW.Bitween;

// Wraps IScheduleRepository with subscription-specific scheduling logic.
// Inject this (scoped) in command handlers and the seed service.
public class SubscriptionSchedulerService(IScheduleRepository scheduleRepo)
{
    // Unschedules all old schedule entries then schedules all new ones (if not inactive).
    // Capture entity.Schedules.ToList() BEFORE calling SetSchedules() to get the old set.
    public async Task Sync(Subscription sub, IReadOnlyCollection<Schedule> oldSchedules)
    {
        // A scheduled job's schedules are its own now: see the job overloads below.
        if (sub.Type != SubscriptionType.Aggregation)
            return;

        foreach (var s in oldSchedules)
            await TryUnschedule(sub.Type, sub.Id, s);

        if (!sub.Inactive)
            foreach (var s in sub.Schedules)
                await Schedule(sub.Type, sub.Id, s);
    }

    // Registers all schedules for a subscription (no-op if already registered or inactive).
    public async Task ScheduleAll(Subscription sub)
    {
        // A scheduled job's schedules are its own now: see the job overloads below.
        if (sub.Type != SubscriptionType.Aggregation)
            return;
        if (sub.Inactive)
            return;

        foreach (var s in sub.Schedules)
            await Schedule(sub.Type, sub.Id, s);
    }

    // Removes every schedule of a subscription, for one being deleted: its triggers would otherwise
    // stay in Quartz and fire a job for a subscription that no longer exists.
    public async Task UnscheduleAll(Subscription sub)
    {
        // A scheduled job's schedules are its own now: see the job overloads below.
        if (sub.Type != SubscriptionType.Aggregation)
            return;

        foreach (var s in sub.Schedules)
            await TryUnschedule(sub.Type, sub.Id, s);
    }

    // Triggers a one-time immediate execution outside the normal cron cadence.
    public async Task RunNow(Subscription sub)
    {
        if (sub.Type == SubscriptionType.Aggregation)
            await scheduleRepo.ScheduleOnce<AggregationJob, AggregationJobParams>(
                new AggregationJobParams(sub.Id, null));
    }

    // A scheduled job's triggers, keyed as its Receiving subscription's were - the job kept its id -
    // so the ones registered before jobs were their own are found, replaced and removed the same.

    public async Task Sync(ScheduledJob job, IReadOnlyCollection<Schedule> oldSchedules)
    {
        foreach (var s in oldSchedules)
            await TryUnschedule(SubscriptionType.Receiving, job.Id, s);

        if (!job.Inactive)
            foreach (var s in job.Schedules)
                await Schedule(SubscriptionType.Receiving, job.Id, s);
    }

    public async Task ScheduleAll(ScheduledJob job)
    {
        if (job.Inactive) return;
        foreach (var s in job.Schedules)
            await Schedule(SubscriptionType.Receiving, job.Id, s);
    }

    public async Task UnscheduleAll(ScheduledJob job)
    {
        foreach (var s in job.Schedules)
            await TryUnschedule(SubscriptionType.Receiving, job.Id, s);
    }

    public Task RunNow(ScheduledJob job) =>
        scheduleRepo.ScheduleOnce<ReceivingJob, ReceivingJobParams>(new ReceivingJobParams(job.Id, null));

    private async Task Schedule(SubscriptionType type, int subId, Schedule schedule)
    {
        var cron = schedule.ToCronExpression();

        if (type == SubscriptionType.Receiving)
        {
            var key = ScheduleToCronExtension.ScheduleKeyFor("receiver", subId, schedule);
            await scheduleRepo.ScheduleIfNotExists<ReceivingJob, ReceivingJobParams>(
                new ReceivingJobParams(subId, cron), cron, key);
        }
        else
        {
            var key = ScheduleToCronExtension.ScheduleKeyFor("aggregator", subId, schedule);
            await scheduleRepo.ScheduleIfNotExists<AggregationJob, AggregationJobParams>(
                new AggregationJobParams(subId, cron), cron, key);
        }
    }

    private async Task TryUnschedule(SubscriptionType type, int subId, Schedule schedule)
    {
        try
        {
            if (type == SubscriptionType.Receiving)
            {
                var key = ScheduleToCronExtension.ScheduleKeyFor("receiver", subId, schedule);
                await scheduleRepo.UnscheduleJob<ReceivingJob, ReceivingJobParams>(key);
            }
            else
            {
                var key = ScheduleToCronExtension.ScheduleKeyFor("aggregator", subId, schedule);
                await scheduleRepo.UnscheduleJob<AggregationJob, AggregationJobParams>(key);
            }
        }
        catch (SWValidationException)
        {
            // Schedule didn't exist in Quartz - nothing to remove.
        }
    }
}
