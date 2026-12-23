using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace SW.Bitween.HttpTests;

/// <summary>GET /api/ops/background: the system jobs, scheduled at startup, and the outbox.</summary>
[Collection("Http")]
public class BackgroundTests(HttpFixture fixture)
{
    [Fact]
    public async Task The_system_jobs_are_scheduled_and_say_when_they_run_next()
    {
        using var admin = await fixture.AdminAsync();
        System.Text.Json.Nodes.JsonNode body = null;
        // Startup schedules them in the background; give it a moment on a busy machine.
        for (var i = 0; i < 40; i++)
        {
            body = await Api.Json(await admin.GetAsync("/api/ops/background"));
            if (body["jobs"]!.AsArray().All(j => (bool)j!["scheduled"]!)) break;
            await Task.Delay(250);
        }

        var jobs = body!["jobs"]!.AsArray();
        Assert.Equal(["Automatic retries", "Exchange retention", "Receive attempt clean-up", "Broker deduplication clean-up",
                "Queue snapshots", "Metrics clean-up", "Quiet subscriptions", "Exchange status fill"],
            jobs.Select(j => (string)j!["name"]).ToArray());
        Assert.All(jobs, j =>
        {
            Assert.True((bool)j!["scheduled"]!, (string)j["name"]);
            Assert.NotNull(j["nextRunOn"]);
            Assert.False(string.IsNullOrEmpty((string)j["cron"]));
        });

        var outbox = body["outbox"]!;
        Assert.True((int)outbox["pending"]! >= 0);
        Assert.True((int)outbox["publishedLastHour"]! >= 0);
    }

    [Fact]
    public async Task A_job_running_on_any_server_says_so()
    {
        using var admin = await fixture.AdminAsync();
        async Task<bool> Listed() => (bool)(await Api.Json(await admin.GetAsync("/api/ops/background")))["jobs"]!.AsArray()
            .Single(j => (string)j!["name"] == "Exchange retention")!["runningNow"]!;
        async Task<bool> OnSettings() => (bool)(await Api.Json(await admin.GetAsync("/api/retention/run")))["runningNow"]!;
        // What the scheduler does to a job's trigger on the server that starts it, and undoes when it ends.
        Task<int> Trigger(string state) => fixture.InDbAsync(db => db.Database.ExecuteSqlAsync(
            $"update infolink.qrtz_triggers set trigger_state = {state} where job_group like '%ExchangeRetentionJob%'"));

        for (var i = 0; i < 40 && await Trigger("WAITING") == 0; i++) await Task.Delay(250);
        Assert.False(await Listed());
        Assert.False(await OnSettings());
        try
        {
            Assert.Equal(1, await Trigger("BLOCKED"));
            Assert.True(await Listed());
            Assert.True(await OnSettings());
        }
        finally
        {
            await Trigger("WAITING");
        }
    }
}
