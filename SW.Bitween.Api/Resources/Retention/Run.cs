using System.Linq;
using System.Threading.Tasks;
using Quartz;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using SW.Scheduler;

namespace SW.Bitween.Resources.Retention;

/// <summary>
/// Whether the retention job is running, for the settings page to keep asking while it's open. Apart
/// from <see cref="Get"/>, which counts exchanges and is too much to ask every few seconds.
/// </summary>
[HandlerName("run")]
public class Run(BitweenDbContext dbContext, RequestContext requestContext, IScheduleRepository scheduleRepo,
    ISchedulerFactory schedulerFactory) : IQueryHandler<object>
{
    public async Task<object> Handle()
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Settings.View);

        var job = scheduleRepo.GetJobDefinitions().SingleOrDefault(d => d.JobType == typeof(ExchangeRetentionJob));
        var run = await SystemJobRun.ReadAsync(await schedulerFactory.GetScheduler(), job);
        return new RetentionRun { RunningNow = run.RunningNow, LastRanOn = run.LastRanOn, NextRunOn = run.NextRunOn };
    }
}
