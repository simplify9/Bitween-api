using Microsoft.EntityFrameworkCore;
using SW.EfCoreExtensions;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.PrimitiveTypes;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace SW.Bitween.Resources.Subscriptions
{
public class Delete(BitweenDbContext dbContext, RequestContext requestContext, IInfolinkCache cache,
        SubscriptionSchedulerService scheduler)
        : IDeleteHandler<int,object>
    {
        public async Task<object> Handle(int key)
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.Delete);

            await EnsureNothingPointsAtIt(key);

            // Read before it goes, for its schedules; unscheduled only once the delete has succeeded,
            // so a refused delete leaves the subscription running as it was.
            var subscription = await dbContext.Set<Subscription>().AsNoTracking().FirstOrDefaultAsync(s => s.Id == key);

            // Its own Then steps go with it, in the same save: what runs after a delivery that can no
            // longer happen is nothing to keep.
            dbContext.RemoveRange(await dbContext.Set<Route>().Where(r => r.AfterSubscriptionId == key).ToListAsync());
            // A scheduled job that runs only this goes with it: deleting a job's subscription is how
            // a job was deleted before jobs were their own. One that runs others too refused above.
            var jobs = await dbContext.Set<Domain.ScheduledJobs.ScheduledJob>().Include(j => j.Routes)
                .Where(j => j.Routes.Any(r => r.SubscriptionId == key)).ToListAsync();
            foreach (var job in jobs)
            {
                dbContext.RemoveRange(job.Routes);
                dbContext.Remove(job);
            }
            await dbContext.DeleteByKeyAsync<Subscription>(key);
            if (subscription != null)
                await scheduler.UnscheduleAll(subscription);
            foreach (var job in jobs)
                await scheduler.UnscheduleAll(job);
            await cache.BroadcastRevoke();
            return null;
        }

        /// <summary>
        /// Says what still points at the integration, before the database says it less politely.
        /// </summary>
        /// <remarks>
        /// All four references are <c>RESTRICT</c>, so the delete was already refused - but as a
        /// foreign key violation surfacing as a 500, which tells the operator nothing about which
        /// route or gateway is holding it, and reads like a broken screen rather than a decision.
        /// Exchanges are deliberately not checked: their reference is nullable and history is not
        /// a reason to keep configuration alive.
        /// </remarks>
        private async Task EnsureNothingPointsAtIt(int key)
        {
            var heldBy = new List<string>();

            var routeGateways = await dbContext.Set<Route>()
                .Where(r => r.SubscriptionId == key && r.BusGatewayId != null)
                .Select(r => r.BusGateway.Name)
                .Distinct()
                .ToArrayAsync();
            if (routeGateways.Length > 0)
                heldBy.Add($"a route on {Join(routeGateways)}");

            var attachmentGateways = await dbContext.Set<Route>()
                .Where(r => r.SubscriptionId == key && r.ApiGatewayId != null)
                .Select(r => r.ApiGateway.Name)
                .Distinct()
                .ToArrayAsync();
            if (attachmentGateways.Length > 0)
                heldBy.Add($"a route on {Join(attachmentGateways)}");

            var sharedJobs = await dbContext.Set<Domain.ScheduledJobs.ScheduledJob>()
                .Where(j => j.Routes.Any(r => r.SubscriptionId == key) && j.Routes.Any(r => r.SubscriptionId != key))
                .Select(j => j.Name)
                .ToArrayAsync();
            if (sharedJobs.Length > 0)
                heldBy.Add($"a route on the scheduled job {Join(sharedJobs)}");

            var fedBy = await dbContext.Set<Route>()
                .Where(r => r.SubscriptionId == key && r.AfterSubscriptionId != null)
                .Select(r => r.AfterSubscription.Name)
                .Distinct()
                .ToArrayAsync();
            if (fedBy.Length > 0)
                heldBy.Add($"a Then step of {Join(fedBy)}");

            var aggregatedBy = await dbContext.Set<Subscription>()
                .Where(s => s.AggregationForId == key)
                .Select(s => s.Name)
                .ToArrayAsync();
            if (aggregatedBy.Length > 0)
                heldBy.Add($"the aggregation {Join(aggregatedBy)}");

            if (heldBy.Count == 0)
                return;

            throw new SWValidationException("SUBSCRIPTION_IN_USE",
                $"This integration is still used by {Join(heldBy.ToArray())}. " +
                "Remove that first, or point it at another integration.");
        }

        private static string Join(string[] names) =>
            names.Length == 1
                ? names[0]
                : $"{string.Join(", ", names[..^1])} and {names[^1]}";
    }
}
