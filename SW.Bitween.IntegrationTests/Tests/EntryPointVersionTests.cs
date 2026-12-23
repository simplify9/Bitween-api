using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Domain.ScheduledJobs;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using SW.Bitween.Resources.EntryPointVersions;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>
/// An entry point's versions: every save that changes its settings, checks, callers or routes is one,
/// and restoring one puts all of them back in one go, as one more version.
/// </summary>
[Collection("Bitween")]
public class EntryPointVersionTests(BitweenFixture fixture)
{
    private static int _seq;
    private static string Unique(string prefix) => $"{prefix}-{Interlocked.Increment(ref _seq)}";

    private async Task<T> Run<T>(Func<IServiceProvider, Task<T>> act)
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        scope.ServiceProvider.GetRequiredService<IInfolinkCache>().Revoke();
        return await act(scope.ServiceProvider);
    }

    private Task<object> Do<THandler>(Func<THandler, Task<object>> act) =>
        Run(sp => act(ActivatorUtilities.CreateInstance<THandler>(sp)));

    private async Task<List<EntryPointRevisionRow>> History(string kind, int id) =>
        (List<EntryPointRevisionRow>)await Do<History>(h => h.Handle(new EntryPointHistoryRequest { EntryKind = kind, EntryId = id }));

    private async Task<List<Route>> RoutesOf(Func<Route, bool> where)
    {
        await using var scope = fixture.CreateScope();
        return (await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Route>().AsNoTracking()
            .Include(r => r.Callers).ToListAsync()).Where(where).OrderBy(r => r.Id).ToList();
    }

    [Fact]
    public async Task An_api_gateway_is_restored_whole_settings_callers_and_routes_as_one_more_version()
    {
        int docId, erp, systemB, partner, other;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var doc = new Document(null, Unique("Versions doc"), DocumentFormat.Json);
            var p = new Partner(Unique("Versions partner"));
            var o = new Partner(Unique("Versions other"));
            db.AddRange(doc, p, o);
            await db.SaveChangesAsync();
            var a = new Subscription(Unique("Versions ERP"), doc.Id, SubscriptionType.GatewayApiCall) { Inactive = false };
            var b = new Subscription(Unique("Versions System B"), doc.Id, SubscriptionType.GatewayApiCall) { Inactive = false };
            db.AddRange(a, b);
            await db.SaveChangesAsync();
            (docId, erp, systemB, partner, other) = (doc.Id, a.Id, b.Id, p.Id, o.Id);
        }

        var gateway = (int)await Do<Resources.ApiGateways.Create>(h => h.Handle(new ApiGatewayCreate
            { Name = Unique("Versions gateway"), UrlName = Unique("versions").ToLowerInvariant() }));
        await Do<Resources.ApiGateways.AddCaller>(h => h.Handle(gateway, new ApiGatewayCallerCreate { PartnerId = partner, DocumentId = docId }));
        var first = (int)await Do<Resources.ApiGateways.AddRoute>(h => h.Handle(gateway, new ApiGatewayRouteCreate
            { Name = "To ERP", SubscriptionId = erp, AnswersCaller = true }));
        var good = (await History("apiGateway", gateway)).First().Number;

        // A bad change: another caller, a new answering route, the first one gone.
        await Do<Resources.ApiGateways.AddCaller>(h => h.Handle(gateway, new ApiGatewayCallerCreate { PartnerId = other, DocumentId = docId }));
        await Do<Resources.ApiGateways.AddRoute>(h => h.Handle(gateway, new ApiGatewayRouteCreate
            { Name = "To System B", SubscriptionId = systemB, AnswersCaller = true, TakeAnswer = true }));
        await Do<Resources.ApiGateways.RemoveRoute>(h => h.Handle(gateway, new RemoveRouteRequest { RouteId = first }));

        var history = await History("apiGateway", gateway);
        Assert.Contains("a route removed", history.First().Changed);
        Assert.True(history.Count >= 5);

        await Do<Restore>(h => h.Handle(new EntryPointRevisionRequest { EntryKind = "apiGateway", EntryId = gateway, Number = good }));

        var routes = await RoutesOf(r => r.ApiGatewayId == gateway);
        var back = Assert.Single(routes);
        Assert.Equal(("To ERP", erp, true), (back.Name, back.SubscriptionId, back.AnswersCaller));
        Assert.NotEqual(first, back.Id);
        await using (var scope = fixture.CreateScope())
        {
            var callers = await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<ApiGatewayCaller>()
                .AsNoTracking().Where(c => c.ApiGatewayId == gateway).Select(c => c.PartnerId).ToListAsync();
            Assert.Equal([partner], callers);
        }

        var after = await History("apiGateway", gateway);
        Assert.Equal(history.Count + 1, after.Count);
        Assert.Contains("callers", after.First().Changed);
    }

    [Fact]
    public async Task A_restore_that_cant_be_made_changes_nothing()
    {
        int docId, erp, systemB, partner;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var doc = new Document(null, Unique("Versions atomic doc"), DocumentFormat.Json);
            var p = new Partner(Unique("Versions atomic partner"));
            db.AddRange(doc, p);
            await db.SaveChangesAsync();
            var a = new Subscription(Unique("Versions atomic ERP"), doc.Id, SubscriptionType.GatewayApiCall) { Inactive = false };
            var b = new Subscription(Unique("Versions atomic B"), doc.Id, SubscriptionType.GatewayApiCall) { Inactive = false };
            db.AddRange(a, b);
            await db.SaveChangesAsync();
            (docId, erp, systemB, partner) = (doc.Id, a.Id, b.Id, p.Id);
        }

        var gateway = (int)await Do<Resources.ApiGateways.Create>(h => h.Handle(new ApiGatewayCreate
            { Name = Unique("Versions atomic"), UrlName = Unique("versions-atomic").ToLowerInvariant() }));
        await Do<Resources.ApiGateways.AddCaller>(h => h.Handle(gateway, new ApiGatewayCallerCreate { PartnerId = partner, DocumentId = docId }));
        var route = (int)await Do<Resources.ApiGateways.AddRoute>(h => h.Handle(gateway, new ApiGatewayRouteCreate { Name = "Old name", SubscriptionId = erp }));
        var withRoute = (await History("apiGateway", gateway)).First().Number;
        await Do<Resources.ApiGateways.UpdateRoute>(h => h.Handle(gateway, new ApiGatewayRouteUpdate { RouteId = route, Name = "New name", SubscriptionId = systemB }));
        // Changes the restore puts back before it reaches the route it can't: a new name, a caller
        // gone, a route added since.
        var renamed = Unique("Versions atomic renamed");
        await Do<Resources.ApiGateways.Update>(h => h.Handle(gateway, new ApiGatewayUpdate
            { Name = renamed, UrlName = Unique("versions-atomic").ToLowerInvariant() }));
        await Do<Resources.ApiGateways.RemoveCaller>(h => h.Handle(gateway, new RemoveApiGatewayCallerRequest { PartnerId = partner }));
        var extra = (int)await Do<Resources.ApiGateways.AddRoute>(h => h.Handle(gateway, new ApiGatewayRouteCreate { Name = "Extra", SubscriptionId = systemB }));
        var versions = (await History("apiGateway", gateway)).Count;

        // The subscription the old version ran is gone: putting that route back can't be done.
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            db.Remove(await db.Set<Subscription>().SingleAsync(s => s.Id == erp));
            await db.SaveChangesAsync();
        }

        await Assert.ThrowsAnyAsync<Exception>(() =>
            Do<Restore>(h => h.Handle(new EntryPointRevisionRequest { EntryKind = "apiGateway", EntryId = gateway, Number = withRoute })));
        var kept = await RoutesOf(r => r.ApiGatewayId == gateway);
        Assert.Equal([(route, "New name", systemB), (extra, "Extra", systemB)], kept.Select(r => (r.Id, r.Name, r.SubscriptionId)));
        await using (var read = fixture.CreateScope())
        {
            var db = read.ServiceProvider.GetRequiredService<BitweenDbContext>();
            Assert.Equal(renamed, (await db.Set<ApiGateway>().AsNoTracking().SingleAsync(g => g.Id == gateway)).Name);
            Assert.False(await db.Set<ApiGatewayCaller>().AnyAsync(c => c.ApiGatewayId == gateway));
        }
        Assert.Equal(versions, (await History("apiGateway", gateway)).Count);
    }

    [Fact]
    public async Task A_caller_goes_back_to_the_type_it_sent_with_the_route_that_names_it()
    {
        int d1, d2, onD1, onD2, partner;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var x = new Document(null, Unique("Versions type 1"), DocumentFormat.Json);
            var y = new Document(null, Unique("Versions type 2"), DocumentFormat.Json);
            var p = new Partner(Unique("Versions mover"));
            db.AddRange(x, y, p);
            await db.SaveChangesAsync();
            var a = new Subscription(Unique("Versions on 1"), x.Id, SubscriptionType.GatewayApiCall) { Inactive = false };
            var b = new Subscription(Unique("Versions on 2"), y.Id, SubscriptionType.GatewayApiCall) { Inactive = false };
            db.AddRange(a, b);
            await db.SaveChangesAsync();
            (d1, d2, onD1, onD2, partner) = (x.Id, y.Id, a.Id, b.Id, p.Id);
        }

        var gateway = (int)await Do<Resources.ApiGateways.Create>(h => h.Handle(new ApiGatewayCreate
            { Name = Unique("Versions mover"), UrlName = Unique("versions-mover").ToLowerInvariant() }));
        await Do<Resources.ApiGateways.AddCaller>(h => h.Handle(gateway, new ApiGatewayCallerCreate { PartnerId = partner, DocumentId = d1 }));
        var route = (int)await Do<Resources.ApiGateways.AddRoute>(h => h.Handle(gateway, new ApiGatewayRouteCreate
            { SubscriptionId = onD1, Callers = [partner] }));
        var good = (await History("apiGateway", gateway)).First().Number;

        // The partner moves to type 2, its route with it.
        await Do<Resources.ApiGateways.UpdateRoute>(h => h.Handle(gateway, new ApiGatewayRouteUpdate { RouteId = route, SubscriptionId = onD1 }));
        await Do<Resources.ApiGateways.UpdateCaller>(h => h.Handle(gateway, new ApiGatewayCallerCreate { PartnerId = partner, DocumentId = d2 }));
        await Do<Resources.ApiGateways.UpdateRoute>(h => h.Handle(gateway, new ApiGatewayRouteUpdate
            { RouteId = route, SubscriptionId = onD2, Callers = [partner] }));

        await Do<Restore>(h => h.Handle(new EntryPointRevisionRequest { EntryKind = "apiGateway", EntryId = gateway, Number = good }));

        var back = Assert.Single(await RoutesOf(r => r.ApiGatewayId == gateway));
        Assert.Equal((onD1, partner), (back.SubscriptionId, Assert.Single(back.Callers).PartnerId));
        await using var read = fixture.CreateScope();
        Assert.Equal(d1, (await read.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<ApiGatewayCaller>()
            .AsNoTracking().SingleAsync(c => c.ApiGatewayId == gateway)).DocumentId);
    }

    [Fact]
    public async Task A_refused_job_restore_leaves_its_triggers_as_they_were()
    {
        int docId, first, second;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var doc = new Document(null, Unique("Versions trigger doc"), DocumentFormat.Json);
            db.Add(doc);
            await db.SaveChangesAsync();
            var a = new Subscription(Unique("Versions trigger A"), doc.Id) { Inactive = false };
            var b = new Subscription(Unique("Versions trigger B"), doc.Id) { Inactive = false };
            db.AddRange(a, b);
            await db.SaveChangesAsync();
            (docId, first, second) = (doc.Id, a.Id, b.Id);
        }
        ScheduledJobUpdate Settings(string name, int minutes) => new()
        {
            Name = name, DocumentId = docId, ReceiverId = nameof(Adapters.NativeNamedTestReceiver),
            Schedules = [new ScheduleView { Recurrence = Recurrence.Hourly, Minutes = minutes }],
        };

        var name = Unique("Versions trigger job");
        var job = (int)await Do<Resources.ScheduledJobs.Create>(h => h.Handle(Settings(name, 15)));
        var route = (int)await Do<Resources.ScheduledJobs.AddRoute>(h => h.Handle(job, new ScheduledJobRouteCreate { SubscriptionId = first }));
        var good = (await History("scheduledJob", job)).First().Number;
        await Do<Resources.ScheduledJobs.Update>(h => h.Handle(job, Settings(name, 45)));
        await Do<Resources.ScheduledJobs.UpdateRoute>(h => h.Handle(job, new ScheduledJobRouteUpdate { RouteId = route, SubscriptionId = second }));
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            db.Remove(await db.Set<Subscription>().SingleAsync(s => s.Id == first));
            await db.SaveChangesAsync();
        }

        await Assert.ThrowsAnyAsync<Exception>(() =>
            Do<Restore>(h => h.Handle(new EntryPointRevisionRequest { EntryKind = "scheduledJob", EntryId = job, Number = good })));

        await using var read = fixture.CreateScope();
        var triggers = (RecordingScheduleRepository)read.ServiceProvider.GetRequiredService<SW.Scheduler.IScheduleRepository>();
        string Key(int minutes) => ScheduleToCronExtension.ScheduleKeyFor("receiver", job, new Schedule(Recurrence.Hourly, TimeSpan.FromMinutes(minutes)));
        Assert.True(triggers.Scheduled.ContainsKey(Key(45)));
        Assert.False(triggers.Scheduled.ContainsKey(Key(15)));
    }

    [Fact]
    public async Task A_job_revision_stores_no_receiver_value_its_adapter_doesnt_call_safe()
    {
        int docId;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var doc = new Document(null, Unique("Versions secret doc"), DocumentFormat.Json);
            db.Add(doc);
            await db.SaveChangesAsync();
            docId = doc.Id;
        }

        // The test receiver describes no settings, so none is known not to be a secret.
        var job = (int)await Do<Resources.ScheduledJobs.Create>(h => h.Handle(new ScheduledJobCreate
        {
            Name = Unique("Versions secret job"), DocumentId = docId, Inactive = true,
            ReceiverId = nameof(Adapters.NativeNamedTestReceiver),
            ReceiverProperties = [new KeyAndValue { Key = "Password", Value = "p@ss-not-stored" }],
        }));

        await using var read = fixture.CreateScope();
        var stored = await read.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<EntryPointRevision>().AsNoTracking()
            .Where(r => r.Kind == EntryPointKind.ScheduledJob && r.EntryId == job).Select(r => r.Snapshot).ToListAsync();
        Assert.NotEmpty(stored);
        Assert.All(stored, s => Assert.DoesNotContain("p@ss-not-stored", s));
    }

    [Fact]
    public async Task A_bus_gateways_fallback_moves_back_with_its_checks()
    {
        int docId, a, b;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var doc = new Document(null, Unique("Versions bus doc"), DocumentFormat.Json);
            db.Add(doc);
            await db.SaveChangesAsync();
            var x = new Subscription(Unique("Versions bus A"), doc.Id, SubscriptionType.BusGateway) { Inactive = false };
            var y = new Subscription(Unique("Versions bus B"), doc.Id, SubscriptionType.BusGateway) { Inactive = false };
            db.AddRange(x, y);
            await db.SaveChangesAsync();
            (docId, a, b) = (doc.Id, x.Id, y.Id);
        }

        var gateway = (int)await Do<Resources.BusGateways.Create>(h => h.Handle(new BusGatewayCreate { Name = Unique("Versions bus"), DocumentId = docId }));
        var routeA = (int)await Do<Resources.BusGateways.AddRoute>(h => h.Handle(gateway, new BusGatewayRouteCreate { SubscriptionId = a, Fallback = true }));
        var routeB = (int)await Do<Resources.BusGateways.AddRoute>(h => h.Handle(gateway, new BusGatewayRouteCreate { SubscriptionId = b }));
        var good = (await History("busGateway", gateway)).First().Number;

        await Do<Resources.BusGateways.UpdateRoute>(h => h.Handle(gateway, new BusGatewayRouteUpdate { RouteId = routeA, SubscriptionId = a }));
        await Do<Resources.BusGateways.UpdateRoute>(h => h.Handle(gateway, new BusGatewayRouteUpdate { RouteId = routeB, SubscriptionId = b, Fallback = true }));
        await Do<Resources.EntryChecks.Save>(h => h.Handle(new EntryChecksSave
        {
            EntryKind = "busGateway",
            EntryId = gateway,
            Checks = new Model.EntryChecks { SchemaCheck = false },
        }));
        Assert.Contains("checks", (await History("busGateway", gateway)).First().Changed);

        await Do<Restore>(h => h.Handle(new EntryPointRevisionRequest { EntryKind = "busGateway", EntryId = gateway, Number = good }));

        var routes = await RoutesOf(r => r.BusGatewayId == gateway);
        Assert.Equal([true, false], routes.Select(r => r.Fallback));
        await using var read = fixture.CreateScope();
        Assert.True((await read.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<BusGateway>().AsNoTracking()
            .SingleAsync(g => g.Id == gateway)).SchemaCheck);
    }

    [Fact]
    public async Task A_scheduled_jobs_routes_and_settings_come_back_and_running_or_off_is_left_alone()
    {
        int docId, sub;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var doc = new Document(null, Unique("Versions job doc"), DocumentFormat.Json);
            db.Add(doc);
            await db.SaveChangesAsync();
            var s = new Subscription(Unique("Versions job route"), doc.Id) { Inactive = false };
            db.Add(s);
            await db.SaveChangesAsync();
            (docId, sub) = (doc.Id, s.Id);
        }

        var job = (int)await Do<Resources.ScheduledJobs.Create>(h => h.Handle(new ScheduledJobCreate
            { Name = Unique("Versions job"), DocumentId = docId, Inactive = true }));
        var route = (int)await Do<Resources.ScheduledJobs.AddRoute>(h => h.Handle(job, new ScheduledJobRouteCreate
            { SubscriptionId = sub, NamePattern = "returns_*" }));
        var good = (await History("scheduledJob", job)).First().Number;

        await Do<Resources.ScheduledJobs.UpdateRoute>(h => h.Handle(job, new ScheduledJobRouteUpdate
            { RouteId = route, Name = "Named since", SubscriptionId = sub, NamePattern = "invoices_*" }));
        await Do<Resources.ScheduledJobs.Update>(h => h.Handle(job, new ScheduledJobUpdate
        {
            Name = "Renamed by mistake", DocumentId = docId, Inactive = true,
            Schedules = [new ScheduleView { Recurrence = Recurrence.Hourly, Minutes = 15 }],
        }));

        await Do<Restore>(h => h.Handle(new EntryPointRevisionRequest { EntryKind = "scheduledJob", EntryId = job, Number = good }));

        var back = Assert.Single(await RoutesOf(r => r.ScheduledJobId == job));
        // Unnamed then, so unnamed again.
        Assert.Equal(("returns_*", null), (back.NamePattern, back.Name));
        await using var read = fixture.CreateScope();
        var restored = await read.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<ScheduledJob>().AsNoTracking()
            .SingleAsync(j => j.Id == job);
        Assert.StartsWith("Versions job", restored.Name);
        Assert.True(restored.Inactive);
        Assert.Empty(restored.Schedules);
    }
}
