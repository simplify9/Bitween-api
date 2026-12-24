using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Newtonsoft.Json;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using SW.Bitween.Services.XchangeStates;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>
/// What came in, and the exchanges it led to: every delivery, retry and response of one message
/// carries its arrival, and the arrival's status is the worst of their latest attempts.
/// </summary>
/// <remarks>
/// Before arrivals, the routing exchange of a bus message said Success as soon as it had created
/// its deliveries, even when every one of them then failed, and nothing linked it to them.
/// </remarks>
[Collection("Bitween")]
public class ArrivalTests(BitweenFixture fixture)
{
    private const string Responder = nameof(Adapters.NativeTestResponder);
    private const string Payload = "{\"awb\":\"AWB-1\"}";

    [Fact]
    public async Task A_bus_message_and_every_delivery_it_leads_to_share_one_arrival()
    {
        var (docId, subs) = await Routes(2);

        var arrival = await Submit(docId);
        var exchanges = await ExchangesOf(arrival.Id);

        // The routing step and both deliveries.
        Assert.Equal(3, exchanges.Count);
        Assert.Single(exchanges, x => x.SubscriptionId == null);
        Assert.Equal(subs.Order(), exchanges.Where(x => x.SubscriptionId != null).Select(x => x.SubscriptionId!.Value).Order());
        Assert.Equal(ArrivalKind.InternalBus, arrival.Kind);
        Assert.Equal(docId, arrival.DocumentId);

        foreach (var x in exchanges.Where(x => x.SubscriptionId != null)) await Run(x.Id);
        var row = await Row(arrival.Id);
        Assert.Equal("Success", row.Status);
        Assert.Equal(2, row.Deliveries);
    }

    [Fact]
    public async Task One_failed_delivery_makes_the_arrival_failed_until_a_retry_delivers_it()
    {
        var (docId, subs) = await Routes(2, failing: 1);
        var arrival = await Submit(docId);
        foreach (var x in (await ExchangesOf(arrival.Id)).Where(x => x.SubscriptionId != null)) await Run(x.Id);

        var failed = await Row(arrival.Id);
        Assert.Equal("Failed", failed.Status);
        Assert.Equal(1, failed.Failed);

        // Fix the subscription, then retry with its current settings: the retry joins the arrival,
        // and only the latest attempt counts, so the arrival now succeeded and still has two deliveries.
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var sub = await db.Set<Subscription>().SingleAsync(s => s.Id == subs[1]);
            sub.MapperId = null;
            await db.SaveChangesAsync();
        }

        var failedId = (await ExchangesOf(arrival.Id)).Single(x => x.SubscriptionId == subs[1]).Id;
        await using (var scope = fixture.CreateScope())
        {
            scope.ServiceProvider.GetRequiredService<IInfolinkCache>().Revoke();
            scope.Superuser();
            await ActivatorUtilities.CreateInstance<Resources.Xchanges.Retry>(scope.ServiceProvider)
                .Handle(failedId, new XchangeRetry { Reason = "test", Reset = true });
            await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().SaveChangesAsync();
        }

        var retry = (await ExchangesOf(arrival.Id)).Single(x => x.RetryFor == failedId);
        await Run(retry.Id);

        var delivered = await Row(arrival.Id);
        Assert.Equal("Success", delivered.Status);
        Assert.Equal(2, delivered.Deliveries);
    }

    [Fact]
    public async Task A_delivery_held_for_a_paused_subscription_keeps_its_arrival_and_correlation_id()
    {
        var (docId, subs) = await Routes(2, paused: 1);
        var arrival = await Submit(docId, "held-order-7");

        var held = await Row(arrival.Id);
        Assert.Equal(1, held.OnHold);

        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var sub = await db.Set<Subscription>().SingleAsync(s => s.Id == subs[1]);
            sub.UnPause();
            await db.SaveChangesAsync();
            scope.ServiceProvider.GetRequiredService<IInfolinkCache>().Revoke();
            await scope.ServiceProvider.GetRequiredService<XchangeService>()
                .Process(new SubscriptionUnpausedEvent { Id = subs[1] });
        }

        var released = await ExchangesOf(arrival.Id);
        Assert.Equal("held-order-7", released.Single(x => x.SubscriptionId == subs[1]).CorrelationId);
        Assert.Equal(0, (await Row(arrival.Id)).OnHold);
    }

    [Fact]
    public async Task A_response_exchange_joins_the_arrival_of_the_delivery_it_answers()
    {
        int docId, sourceId, targetId;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var doc = new Document(null, Unique("Arrival response doc"), DocumentFormat.Json);
            db.Add(doc);
            await db.SaveChangesAsync();
            docId = doc.Id;
            var target = new Subscription(Unique("Arrival response target"), docId, SubscriptionType.Response)
                { Inactive = false, HandlerId = Responder };
            target.SetDictionaries(Props(("Url", "http://host")), Props(), Props(), Props());
            db.Add(target);
            await db.SaveChangesAsync();
            targetId = target.Id;
            var source = new Subscription(Unique("Arrival response source"), docId, SubscriptionType.BusGateway)
                { Inactive = false, HandlerId = Responder };
            source.SetDictionaries(Props(("Body", "{\"ok\":true}")), Props(), Props(), Props());
            db.Add(source);
            db.Add(new Route { AfterSubscription = source, SubscriptionId = targetId });
            var gateway = new BusGateway { Name = Unique("Arrival response bus"), DocumentId = docId };
            db.Add(gateway);
            await db.SaveChangesAsync();
            sourceId = source.Id;
            db.Add(new Route { BusGatewayId = gateway.Id, SubscriptionId = sourceId });
            await db.SaveChangesAsync();
        }

        var arrival = await Submit(docId);
        await Run((await ExchangesOf(arrival.Id)).Single(x => x.SubscriptionId == sourceId).Id);

        var response = Assert.Single(await ExchangesOf(arrival.Id), x => x.SubscriptionId == targetId);
        Assert.NotNull(response.SourceXchangeId);
    }

    [Fact]
    public async Task A_message_nothing_matched_is_no_route_not_a_success()
    {
        int docId;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var doc = new Document(null, Unique("Arrival unrouted doc"), DocumentFormat.Json);
            db.Add(doc);
            await db.SaveChangesAsync();
            docId = doc.Id;
        }

        var arrival = await Submit(docId);
        Assert.Equal("NoRoute", (await Row(arrival.Id)).Status);
    }

    [Fact]
    public async Task The_grouped_list_finds_arrivals_by_their_deliveries_and_success_means_all_of_them()
    {
        var (docId, subs) = await Routes(2, failing: 1);
        var mixed = await Submit(docId);
        foreach (var x in (await ExchangesOf(mixed.Id)).Where(x => x.SubscriptionId != null)) await Run(x.Id);

        var (cleanDoc, _) = await Routes(1);
        var clean = await Submit(cleanDoc);
        foreach (var x in (await ExchangesOf(clean.Id)).Where(x => x.SubscriptionId != null)) await Run(x.Id);

        // By a delivery's subscription: the arrival it belongs to.
        Assert.Equal([mixed.Id], await Grouped($"SubscriptionId:1:{subs[1]}"));
        // Failed: the arrival with a failed delivery, not the clean one.
        var failed = await Grouped("StatusFilter:1:3", $"DocumentId:9:numeric|{docId}|{cleanDoc}");
        Assert.Equal([mixed.Id], failed);
        // Success: only the arrival whose every delivery succeeded, though the mixed one has a success too.
        var success = await Grouped("StatusFilter:1:1", $"DocumentId:9:numeric|{docId}|{cleanDoc}");
        Assert.Equal([clean.Id], success);
    }

    [Fact]
    public async Task An_arrival_whose_only_delivery_is_held_is_still_listed()
    {
        // Every route paused, on a type that keeps no routing exchange: all the arrival has is a hold.
        var (docId, subs) = await Routes(1, paused: 0);
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            (await db.Set<Document>().SingleAsync(d => d.Id == docId)).DisregardsUnfilteredMessages = true;
            await db.SaveChangesAsync();
            scope.ServiceProvider.GetRequiredService<IInfolinkCache>().Revoke();
            await scope.ServiceProvider.GetRequiredService<XchangeService>()
                .SubmitFilterXchange(docId, new XchangeFile(Payload));
        }

        string arrivalId;
        await using (var scope = fixture.CreateScope())
        {
            arrivalId = await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Arrival>()
                .Where(a => a.DocumentId == docId).Select(a => a.Id).SingleAsync();
        }
        Assert.Empty(await ExchangesOf(arrivalId));

        Assert.Equal([arrivalId], await Grouped($"DocumentId:1:{docId}"));
        Assert.Equal([arrivalId], await Grouped($"SubscriptionId:1:{subs[0]}"));
        // A filter only exchanges can match leaves it out.
        Assert.Empty(await Grouped("StatusFilter:1:3", $"DocumentId:1:{docId}"));
        Assert.Equal(1, (await Row(arrivalId)).OnHold);
    }

    [Fact]
    public async Task Exchanges_from_before_arrivals_are_listed_on_their_own()
    {
        var (docId, _) = await Routes(2, failing: 1);
        var arrival = await Submit(docId);
        foreach (var x in (await ExchangesOf(arrival.Id)).Where(x => x.SubscriptionId != null)) await Run(x.Id);
        var exchanges = await ExchangesOf(arrival.Id);
        // As an upgrade leaves them: no arrival recorded.
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            await db.Set<Xchange>().Where(x => x.ArrivalId == arrival.Id)
                .ExecuteUpdateAsync(u => u.SetProperty(x => x.ArrivalId, (string)null));
            await db.Set<Arrival>().Where(a => a.Id == arrival.Id).ExecuteDeleteAsync();
        }

        var rows = await GroupedRows($"DocumentId:1:{docId}");
        Assert.Equal(exchanges.Select(x => x.Id).Order(), rows.Select(r => r.Id).Order());
        Assert.All(rows, r => Assert.Equal(("Exchange", r.Id), (r.Kind, r.XchangeId)));
        var failing = exchanges.Single(x => x.SubscriptionId != null && x.Status == XchangeStatus.Failed);
        Assert.Equal("Failed", rows.Single(r => r.Id == failing.Id).Status);
        Assert.Equal(0, rows.Single(r => r.Id == exchanges.Single(x => x.SubscriptionId == null).Id).Deliveries);

        Assert.Equal([failing.Id], await Grouped("StatusFilter:1:3", $"DocumentId:1:{docId}"));
        Assert.DoesNotContain(failing.Id, await Grouped("StatusFilter:1:1", $"DocumentId:1:{docId}"));
        Assert.Equal(2, (await Grouped("StatusFilter:1:1", $"DocumentId:1:{docId}")).Length);
    }

    // --- arrange and run ---

    /// <summary>
    /// An information type and a bus gateway with <paramref name="count"/> catch-all routes. The
    /// <paramref name="failing"/>-th fails mapping; the <paramref name="paused"/>-th is paused.
    /// </summary>
    private async Task<(int DocId, int[] Subs)> Routes(int count, int? failing = null, int? paused = null)
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var doc = new Document(null, Unique("Arrival doc"), DocumentFormat.Json);
        db.Add(doc);
        await db.SaveChangesAsync();
        var gateway = new BusGateway { Name = Unique("Arrival bus"), DocumentId = doc.Id };
        db.Add(gateway);
        var subs = new List<Subscription>();
        for (var i = 0; i < count; i++)
        {
            var sub = new Subscription(Unique("Arrival route"), doc.Id, SubscriptionType.BusGateway) { Inactive = false };
            // A mapper with no rules fails, quickly and every time.
            if (i == failing)
            {
                sub.MapperId = "NativeMapper";
                sub.SetDictionaries(Props(), Props(("MappingRules", "")), Props(), Props());
            }
            if (i == paused) sub.Pause();
            subs.Add(sub);
        }
        db.AddRange(subs);
        await db.SaveChangesAsync();
        db.AddRange(subs.Select(s => new Route { BusGatewayId = gateway.Id, SubscriptionId = s.Id }));
        await db.SaveChangesAsync();
        return (doc.Id, subs.Select(s => s.Id).ToArray());
    }

    /// <summary>A message for the type, as the bus hands it over, routed: the arrival it made.</summary>
    private async Task<Arrival> Submit(int docId, string correlationId = null)
    {
        await using (var scope = fixture.CreateScope())
        {
            scope.ServiceProvider.GetRequiredService<IInfolinkCache>().Revoke();
            await scope.ServiceProvider.GetRequiredService<XchangeService>()
                .SubmitFilterXchange(docId, new XchangeFile(Payload), correlationId: correlationId);
        }

        Arrival arrival;
        await using (var scope = fixture.CreateScope())
        {
            arrival = await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Arrival>().AsNoTracking()
                .Where(a => a.DocumentId == docId).OrderByDescending(a => a.ReceivedOn).FirstAsync();
        }

        var routing = (await ExchangesOf(arrival.Id)).Single(x => x.SubscriptionId == null);
        await Run(routing.Id);
        return arrival;
    }

    private async Task Run(string xchangeId)
    {
        await using var scope = fixture.CreateScope();
        scope.ServiceProvider.GetRequiredService<IInfolinkCache>().Revoke();
        await scope.ServiceProvider.GetRequiredService<XchangeService>()
            .Process("XchangeCreated", JsonConvert.SerializeObject(new { Id = xchangeId }));
    }

    private async Task<List<Xchange>> ExchangesOf(string arrivalId)
    {
        await using var scope = fixture.CreateScope();
        return await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Xchange>().AsNoTracking()
            .Where(x => x.ArrivalId == arrivalId).ToListAsync();
    }

    private async Task<ArrivalRow> Row(string arrivalId)
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        return (ArrivalRow)await ActivatorUtilities.CreateInstance<Resources.Arrivals.Get>(scope.ServiceProvider)
            .Handle(arrivalId);
    }

    [Fact]
    public async Task The_deliveries_of_a_page_of_arrivals_are_read_in_one_search()
    {
        var (docId, subs) = await Routes(2);
        var first = await Submit(docId);
        var second = await Submit(docId);

        await using var scope = fixture.CreateScope();
        var search = new SW.Bitween.Resources.Xchanges.Search(scope.ServiceProvider.GetRequiredService<BitweenDbContext>(),
            scope.ServiceProvider.GetRequiredService<XchangeService>(), scope.Superuser());
        var response = (SearchyResponse<XchangeRow>)await search.Handle(
            new SearchyRequest([$"ArrivalId:9:text|{first.Id}|{second.Id}", "LatestOnly:1:true"]) { PageSize = 50 });

        var rows = response.Result.Where(r => r.SubscriptionId != null).ToList();
        Assert.Equal(4, rows.Count);
        Assert.Equal(new[] { first.Id, second.Id }.Order(), rows.Select(r => r.ArrivalId).Distinct().Order());
    }

    private async Task<string[]> Grouped(params string[] filters) =>
        (await GroupedRows(filters)).Select(r => r.Id).ToArray();

    private async Task<List<ArrivalRow>> GroupedRows(params string[] filters)
    {
        await using var scope = fixture.CreateScope();
        var sp = scope.ServiceProvider;
        await XchangeArrivalIndex.EnsureAsync(sp.GetRequiredService<BitweenDbContext>(), sp.GetRequiredService<BitweenOptions>(),
            NullLogger.Instance);
        scope.Superuser();
        var response = (SearchyResponse<ArrivalRow>)await ActivatorUtilities.CreateInstance<Resources.Arrivals.Search>(sp)
            .Handle(new SearchyRequest(filters) { PageSize = 50, CountRows = true });
        Assert.Equal(response.Result.Count(), response.TotalCount);
        return response.Result.ToList();
    }

    private static Dictionary<string, string> Props(params (string Key, string Value)[] pairs) =>
        pairs.ToDictionary(p => p.Key, p => p.Value);

    private static string Unique(string name) => $"{name} {Guid.NewGuid():N}";
}
