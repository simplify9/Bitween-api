using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Threading.Tasks;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Quartz;
using SW.Bitween.Resources.Subscriptions;
using SW.Scheduler;

namespace SW.Bitween.UnitTests;

/// <summary>Which subscriptions the scheduler is running right now, next to Bitween's own jobs.</summary>
[TestClass]
public class RunningSubscriptionsTests
{
    [TestMethod]
    public async Task A_system_job_running_does_not_hide_the_subscriptions_that_are()
    {
        var jobs = new[] { Job("retention"), Job("receiving") };
        var scheduler = Fake.Of<IScheduler>(nameof(IScheduler.GetCurrentlyExecutingJobs), Task.FromResult<IReadOnlyCollection<IJobExecutionContext>>(
        [
            // A system job takes no parameters.
            Running("retention", null),
            Running("receiving", """{"subscriptionId":7}"""),
        ]));

        var busy = await GetScheduleHealth.CurrentlyRunningSubscriptionIds(scheduler, jobs.Zip([typeof(int), typeof(string)])
            .ToDictionary(p => p.Second, p => p.First));

        CollectionAssert.AreEqual(new[] { 7 }, busy.ToArray());
    }

    static IScheduledJobDefinition Job(string group) =>
        Fake.Of<IScheduledJobDefinition>("get_" + nameof(IScheduledJobDefinition.Group), group);

    static IJobExecutionContext Running(string group, string parameters)
    {
        var detail = JobBuilder.Create<Nothing>().WithIdentity("MAIN", group);
        if (parameters != null) detail.UsingJobData("JobParams", parameters);
        return Fake.Of<IJobExecutionContext>("get_" + nameof(IJobExecutionContext.JobDetail), detail.Build());
    }

    sealed class Nothing : IJob
    {
        public Task Execute(IJobExecutionContext context) => Task.CompletedTask;
    }

    /// <summary>An interface that answers one of its members, and fails on any other.</summary>
    public class Fake : DispatchProxy
    {
        string member;
        object answer;

        public static T Of<T>(string member, object answer) where T : class
        {
            var proxy = Create<T, Fake>();
            ((Fake)(object)proxy).member = member;
            ((Fake)(object)proxy).answer = answer;
            return proxy;
        }

        protected override object Invoke(MethodInfo method, object[] args) =>
            method!.Name == member ? answer : throw new NotSupportedException(method.Name);
    }
}
