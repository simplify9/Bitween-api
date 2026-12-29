using System;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.IntegrationTests.Adapters;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>
/// A scheduled job's routes: an item goes to every route whose name pattern and condition it meets,
/// under one arrival; one no route takes goes to the fallback, or is left, dropped or fails the run.
/// The test receiver lists shipments_0613.json, returns_0613.json and invoice_0613.json.
/// </summary>
[Collection("Bitween")]
public class ScheduledJobRouteTests(BitweenFixture fixture)
{
    private async Task<int> NewDocument(BitweenDbContext db)
    {
        var document = new Document(null, $"Job routes {Guid.NewGuid():N}", DocumentFormat.Json);
        db.Add(document);
        await db.SaveChangesAsync();
        return document.Id;
    }

    [Fact]
    public async Task Each_item_goes_to_the_routes_its_name_matches_and_one_no_route_takes_is_left()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var (job, shipments) = await JobSetup.AddAsync(db, await NewDocument(db), nameof(NativeNamedTestReceiver));
        db.Attach(job);
        var first = job.Routes.Single();
        first.NamePattern = "shipments_*";
        await db.SaveChangesAsync();
        var (_, returns) = await JobSetup.AddRouteAsync(db, job, namePattern: "RETURNS_*");
        var (_, everything) = await JobSetup.AddRouteAsync(db, job, namePattern: "*_0613.json");
        fixture.App.Services.GetRequiredService<IInfolinkCache>().Revoke();
        NativeNamedTestReceiver.Deleted.Clear();

        await scope.ServiceProvider.GetRequiredService<ReceivingJob>().Execute(new ReceivingJobParams(job.Id, null));

        var exchanges = await db.Set<Xchange>().AsNoTracking()
            .Where(x => x.SubscriptionId == shipments.Id || x.SubscriptionId == returns.Id || x.SubscriptionId == everything.Id)
            .ToListAsync();
        Assert.Equal(["shipments_0613.json"], exchanges.Where(x => x.SubscriptionId == shipments.Id).Select(x => x.InputName));
        Assert.Equal(["returns_0613.json"], exchanges.Where(x => x.SubscriptionId == returns.Id).Select(x => x.InputName));
        Assert.Equal(3, exchanges.Count(x => x.SubscriptionId == everything.Id));
        // One arrival per item, whatever number of routes took it.
        Assert.Equal(3, exchanges.Select(x => x.ArrivalId).Distinct().Count());

        var attempt = await db.Set<ReceiveAttempt>().AsNoTracking().SingleAsync(a => a.ScheduledJobId == job.Id);
        Assert.Equal(ReceiveOutcome.Received, attempt.Outcome);
        Assert.Empty(attempt.Unrouted);
        Assert.Equal(5, attempt.ExchangeIds.Length);
    }

    [Theory]
    [InlineData(NoRouteAction.Leave, false, ReceiveOutcome.Received)]
    [InlineData(NoRouteAction.Drop, true, ReceiveOutcome.Received)]
    [InlineData(NoRouteAction.Fail, false, ReceiveOutcome.Failed)]
    public async Task An_item_no_route_takes_is_left_dropped_or_fails_the_run(NoRouteAction action, bool deleted,
        ReceiveOutcome outcome)
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var documentId = await NewDocument(db);
        var (job, _) = await JobSetup.AddAsync(db, documentId, nameof(NativeNamedTestReceiver), whenNoRoute: action);
        db.Attach(job);
        job.Routes.Single().NamePattern = "shipments_*";
        await db.SaveChangesAsync();
        fixture.App.Services.GetRequiredService<IInfolinkCache>().Revoke();
        NativeNamedTestReceiver.Deleted.Clear();

        await scope.ServiceProvider.GetRequiredService<ReceivingJob>().Execute(new ReceivingJobParams(job.Id, null));

        Assert.True(NativeNamedTestReceiver.Deleted.ContainsKey("shipments_0613.json"));
        Assert.Equal(deleted, NativeNamedTestReceiver.Deleted.ContainsKey("invoice_0613.json"));
        var attempt = await db.Set<ReceiveAttempt>().AsNoTracking().SingleAsync(a => a.ScheduledJobId == job.Id);
        Assert.Equal(outcome, attempt.Outcome);
        Assert.Equal(["returns_0613.json", "invoice_0613.json"], attempt.Unrouted.OrderByDescending(n => n));
        // Dropped, it still says it came: an arrival with nothing under it.
        var arrivals = await db.Set<Arrival>().AsNoTracking()
            .CountAsync(a => a.EntryId == job.Id && a.Kind == ArrivalKind.ScheduledJob && a.InputName == "invoice_0613.json");
        Assert.Equal(deleted ? 1 : 0, arrivals);
    }

    [Fact]
    public async Task The_fallback_takes_only_what_no_other_route_took()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var (job, shipments) = await JobSetup.AddAsync(db, await NewDocument(db), nameof(NativeNamedTestReceiver));
        db.Attach(job);
        job.Routes.Single().NamePattern = "shipments_*";
        await db.SaveChangesAsync();
        var (_, rest) = await JobSetup.AddRouteAsync(db, job, fallback: true);
        fixture.App.Services.GetRequiredService<IInfolinkCache>().Revoke();

        await scope.ServiceProvider.GetRequiredService<ReceivingJob>().Execute(new ReceivingJobParams(job.Id, null));

        Assert.Equal(["shipments_0613.json"], await db.Set<Xchange>().AsNoTracking()
            .Where(x => x.SubscriptionId == shipments.Id).Select(x => x.InputName).ToListAsync());
        Assert.Equal(["invoice_0613.json", "returns_0613.json"], (await db.Set<Xchange>().AsNoTracking()
            .Where(x => x.SubscriptionId == rest.Id).Select(x => x.InputName).ToListAsync()).OrderBy(n => n));
        var attempt = await db.Set<ReceiveAttempt>().AsNoTracking().SingleAsync(a => a.ScheduledJobId == job.Id);
        Assert.Empty(attempt.Unrouted);
    }

    [Fact]
    public async Task A_route_runs_as_its_partner()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var partner = new Partner($"Job partner {Guid.NewGuid():N}");
        db.Add(partner);
        await db.SaveChangesAsync();
        var (job, subscription) = await JobSetup.AddAsync(db, await NewDocument(db), nameof(NativeNamedTestReceiver),
            partnerId: partner.Id);
        fixture.App.Services.GetRequiredService<IInfolinkCache>().Revoke();

        await scope.ServiceProvider.GetRequiredService<ReceivingJob>().Execute(new ReceivingJobParams(job.Id, null));

        var partners = await db.Set<Xchange>().AsNoTracking().Where(x => x.SubscriptionId == subscription.Id)
            .Select(x => x.PartnerId).ToListAsync();
        Assert.Equal(3, partners.Count);
        Assert.All(partners, p => Assert.Equal(partner.Id, p));
    }

    [Fact]
    public async Task Saving_a_later_routes_subscription_the_old_way_leaves_the_job_alone()
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var (job, _) = await JobSetup.AddAsync(db, await NewDocument(db), nameof(NativeNamedTestReceiver));
        var (_, second) = await JobSetup.AddRouteAsync(db, job);
        var jobName = await db.Set<Domain.ScheduledJobs.ScheduledJob>().AsNoTracking()
            .Where(j => j.Id == job.Id).Select(j => j.Name).SingleAsync();

        var read = (SubscriptionGet)await ActivatorUtilities
            .CreateInstance<Resources.Subscriptions.Get>(scope.ServiceProvider).Handle(second.Id);
        read.Name = $"Returns {Guid.NewGuid():N}";
        read.Inactive = true;
        await ActivatorUtilities.CreateInstance<Resources.Subscriptions.Update>(scope.ServiceProvider).Handle(second.Id, read);

        var saved = await db.Set<Domain.ScheduledJobs.ScheduledJob>().AsNoTracking().SingleAsync(j => j.Id == job.Id);
        Assert.Equal(jobName, saved.Name);
        Assert.False(saved.Inactive);
    }

    [Fact]
    public async Task Turning_a_job_on_turns_on_the_subscription_that_stands_for_it()
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        // Installed off, as a kit's job is: the job and its subscription both.
        var (job, first) = await JobSetup.AddAsync(db, await NewDocument(db), nameof(NativeNamedTestReceiver), inactive: true);
        var (_, second) = await JobSetup.AddRouteAsync(db, job);
        first.Inactive = second.Inactive = true;
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        await ActivatorUtilities.CreateInstance<Resources.ScheduledJobs.Update>(scope.ServiceProvider).Handle(job.Id,
            new ScheduledJobUpdate
            {
                Name = job.Name, DocumentId = job.DocumentId, ReceiverId = job.ReceiverId, Inactive = false,
                Schedules = [new ScheduleView { Recurrence = Recurrence.Hourly, Minutes = 30 }],
            });

        Assert.False(await db.Set<Subscription>().AsNoTracking().Where(s => s.Id == first.Id).Select(s => s.Inactive).SingleAsync());
        // Another route's subscription is only itself: off, it stays off.
        Assert.True(await db.Set<Subscription>().AsNoTracking().Where(s => s.Id == second.Id).Select(s => s.Inactive).SingleAsync());

        await scope.ServiceProvider.GetRequiredService<ReceivingJob>().Execute(new ReceivingJobParams(job.Id, null));

        Assert.Equal(3, await db.Set<Xchange>().AsNoTracking().CountAsync(x => x.SubscriptionId == first.Id));
        var attempt = await db.Set<ReceiveAttempt>().AsNoTracking().SingleAsync(a => a.ScheduledJobId == job.Id);
        Assert.Empty(attempt.Unrouted);
    }

    [Fact]
    public async Task A_route_can_bring_its_own_new_subscription()
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var (job, _) = await JobSetup.AddAsync(db, await NewDocument(db), nameof(NativeNamedTestReceiver));

        var routeId = (int)await ActivatorUtilities.CreateInstance<Resources.ScheduledJobs.AddRoute>(scope.ServiceProvider)
            .Handle(job.Id, new ScheduledJobRouteCreate
            {
                Name = "Archive",
                NewIntegration = new InlineIntegrationCreate { Name = $"Archive {Guid.NewGuid():N}" },
            });

        var route = await db.Set<Route>().AsNoTracking().Include(r => r.Subscription).SingleAsync(r => r.Id == routeId);
        Assert.Equal(SubscriptionType.Receiving, route.Subscription.Type);
        Assert.Equal(job.DocumentId, route.Subscription.DocumentId);
        Assert.False(route.Subscription.Inactive);
    }

    [Fact]
    public async Task Reading_a_job_gives_each_route_what_the_canvas_draws()
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var (job, subscription) = await JobSetup.AddAsync(db, await NewDocument(db), nameof(NativeNamedTestReceiver));
        var tracked = await db.Set<Subscription>().SingleAsync(s => s.Id == subscription.Id);
        tracked.ResponseMessageTypeName = "job-route-reply";
        await db.SaveChangesAsync();

        var read = (ScheduledJobRow)await ActivatorUtilities
            .CreateInstance<Resources.ScheduledJobs.Get>(scope.ServiceProvider).Handle(job.Id);

        var route = Assert.Single(read.Routes);
        Assert.Equal(subscription.Id, route.SubscriptionId);
        Assert.Equal("job-route-reply", route.ResponseMessageTypeName);
        Assert.Empty(route.Then);
        Assert.False(route.OwnMapping);
    }

    [Fact]
    public async Task A_subscription_created_the_old_way_is_a_job_with_it_as_its_first_route()
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var documentId = await NewDocument(db);

        var subscriptionId = (int)await ActivatorUtilities.CreateInstance<Resources.Subscriptions.Create>(scope.ServiceProvider)
            .Handle(new SubscriptionCreate
            {
                Name = $"Old way {Guid.NewGuid():N}",
                Type = SubscriptionType.Receiving,
                DocumentId = documentId,
                Inactive = false,
                Schedules = [new ScheduleView { Recurrence = Recurrence.Hourly, Minutes = 30 }],
                ReceiverId = nameof(NativeNamedTestReceiver),
                ReceiverProperties = [new KeyAndValue { Key = "Folder", Value = "/in" }],
            });

        var job = await db.Set<Domain.ScheduledJobs.ScheduledJob>().AsNoTracking().Include(j => j.Routes)
            .SingleAsync(j => j.Routes.Any(r => r.SubscriptionId == subscriptionId));
        Assert.Equal(nameof(NativeNamedTestReceiver), job.ReceiverId);
        Assert.Equal("/in", job.ReceiverProperties["Folder"]);
        Assert.Single(job.Schedules);
        Assert.False(job.Inactive);

        // Read back the old way, it is what was sent.
        var read = (SubscriptionGet)await ActivatorUtilities
            .CreateInstance<Resources.Subscriptions.Get>(scope.ServiceProvider).Handle(subscriptionId);
        Assert.Equal(nameof(NativeNamedTestReceiver), read.ReceiverId);
        Assert.Single(read.Schedules);
        Assert.NotNull(read.ReceiveOn);

        // Deleting the subscription deletes the job that only ran it.
        await ActivatorUtilities.CreateInstance<Resources.Subscriptions.Delete>(scope.ServiceProvider).Handle(subscriptionId);
        Assert.False(await db.Set<Domain.ScheduledJobs.ScheduledJob>().AnyAsync(j => j.Id == job.Id));
    }
}
