using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Domain.ScheduledJobs;

namespace SW.Bitween.Resources.ScheduledJobs;

/// <summary>
/// The scheduled job a Receiving subscription runs for: the job of its first job route. Old endpoints,
/// config files and clients still name a job by its subscription, and a job moved out of one kept
/// that subscription's id - so for those the two are the same number either way.
/// </summary>
internal static class JobLinks
{
    public static Task<int?> JobIdOf(BitweenDbContext dbContext, int subscriptionId) =>
        dbContext.Set<Route>().AsNoTracking()
            .Where(r => r.ScheduledJobId != null && r.SubscriptionId == subscriptionId)
            .OrderBy(r => r.ScheduledJobId)
            .Select(r => r.ScheduledJobId)
            .FirstOrDefaultAsync();

    /// <summary>Whether the subscription is the job's first route: the one that stands for the job when saved the old way.</summary>
    public static async Task<bool> LeadsAsync(BitweenDbContext dbContext, int jobId, int subscriptionId) =>
        await dbContext.Set<Route>().AsNoTracking()
            .Where(r => r.ScheduledJobId == jobId).OrderBy(r => r.Id)
            .Select(r => r.SubscriptionId).FirstOrDefaultAsync() == subscriptionId;

    /// <summary>How the job's first route finds its partner, when it runs this subscription: the one saved the old way.</summary>
    public static async Task<Model.PartnerMatch> PartnerMatchOf(BitweenDbContext dbContext, int jobId, int subscriptionId) =>
        await dbContext.Set<Route>().AsNoTracking().Where(r => r.ScheduledJobId == jobId).OrderBy(r => r.Id).FirstOrDefaultAsync()
            is { } first && first.SubscriptionId == subscriptionId ? first.PartnerMatch : null;

    public static async Task<ScheduledJob> JobOf(BitweenDbContext dbContext, int subscriptionId)
    {
        var id = await JobIdOf(dbContext, subscriptionId);
        return id == null ? null : await dbContext.Set<ScheduledJob>().FirstOrDefaultAsync(j => j.Id == id);
    }
}
