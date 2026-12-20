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

        // The subscription the old version ran is gone: putting that route back can't be done.
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            db.Remove(await db.Set<Subscription>().SingleAsync(s => s.Id == erp));
            await db.SaveChangesAsync();
        }

        await Assert.ThrowsAnyAsync<Exception>(() =>
            Do<Restore>(h => h.Handle(new EntryPointRevisionRequest { EntryKind = "apiGateway", EntryId = gateway, Number = withRoute })));
        var kept = Assert.Single(await RoutesOf(r => r.ApiGatewayId == gateway));
        Assert.Equal(("New name", systemB), (kept.Name, kept.SubscriptionId));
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
            { RouteId = route, SubscriptionId = sub, NamePattern = "invoices_*" }));
        await Do<Resources.ScheduledJobs.Update>(h => h.Handle(job, new ScheduledJobUpdate
            { Name = "Renamed by mistake", DocumentId = docId, Inactive = true }));

        await Do<Restore>(h => h.Handle(new EntryPointRevisionRequest { EntryKind = "scheduledJob", EntryId = job, Number = good }));

        Assert.Equal("returns_*", Assert.Single(await RoutesOf(r => r.ScheduledJobId == job)).NamePattern);
        await using var read = fixture.CreateScope();
        var restored = await read.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<ScheduledJob>().AsNoTracking()
            .SingleAsync(j => j.Id == job);
        Assert.StartsWith("Versions job", restored.Name);
        Assert.True(restored.Inactive);
    }
}
