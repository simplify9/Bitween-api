using System;
using System.Threading.Tasks;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Domain.ScheduledJobs;
using SW.Bitween.Model;

namespace SW.Bitween.IntegrationTests;

/// <summary>
/// A scheduled job for tests that build one in the database: the job reading <paramref name="receiverId"/>
/// on an hourly schedule, with one route running a Receiving subscription - what a scheduled job was.
/// </summary>
public static class JobSetup
{
    public static async Task<(ScheduledJob Job, Subscription Subscription)> AddAsync(BitweenDbContext db,
        int documentId, string receiverId, bool inactive = false, int? partnerId = null,
        NoRouteAction whenNoRoute = NoRouteAction.Leave, bool withSchedule = true)
    {
        var subscription = new Subscription($"Job subscription {Guid.NewGuid():N}", documentId) { Inactive = false };
        var job = new ScheduledJob($"Job {Guid.NewGuid():N}", documentId)
        {
            ReceiverId = receiverId,
            Inactive = inactive,
            WhenNoRoute = whenNoRoute,
        };
        if (withSchedule) job.SetSchedules([new Schedule(Recurrence.Hourly, TimeSpan.FromMinutes(30))]);
        job.Routes.Add(new Route { Subscription = subscription, PartnerId = partnerId });
        db.AddRange(subscription, job);
        await db.SaveChangesAsync();
        return (job, subscription);
    }

    /// <summary>Another route on the job, running a new Receiving subscription of the job's type.</summary>
    public static async Task<(Route Route, Subscription Subscription)> AddRouteAsync(BitweenDbContext db,
        ScheduledJob job, string namePattern = null, bool fallback = false, int? partnerId = null)
    {
        var subscription = new Subscription($"Job subscription {Guid.NewGuid():N}", job.DocumentId) { Inactive = false };
        var route = new Route
        {
            ScheduledJobId = job.Id, Subscription = subscription, NamePattern = namePattern, Fallback = fallback,
            PartnerId = partnerId,
        };
        db.AddRange(subscription, route);
        await db.SaveChangesAsync();
        return (route, subscription);
    }
}
