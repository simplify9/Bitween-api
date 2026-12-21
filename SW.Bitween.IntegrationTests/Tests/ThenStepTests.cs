using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Newtonsoft.Json;
using SW.Bitween.Domain;
using SW.Bitween.Domain.DataSources;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>
/// What runs after a delivery - several Then steps, each with the reply or the original file, a
/// condition and a partner - and which routes a bus message reaches, by where it came from.
/// </summary>
[Collection("Bitween")]
public class ThenStepTests(BitweenFixture fixture)
{
    private const string Responder = nameof(Adapters.NativeTestResponder);

    /// <summary>What every source delivers.</summary>
    private const string Delivered = "{\"order\":{\"number\":\"1001\"}}";

    [Fact]
    public async Task Every_step_runs_with_what_it_passes_on_under_the_same_arrival()
    {
        var w = await Arrange("{\"status\":\"OK\"}");
        await AddSteps(w.Source,
            new Route { SubscriptionId = w.ReplyTarget },
            new Route { SubscriptionId = w.OriginalTarget, PassOn = ThenPassOn.Original });

        var result = await Deliver(w);

        Assert.True(result.Success, result.Exception);
        var started = await Started(w.Source);
        Assert.Equal(2, started.Count);
        Assert.Equal("{\"status\":\"OK\"}", await Input(started.Single(x => x.SubscriptionId == w.ReplyTarget).Id));
        Assert.Equal(Delivered, await Input(started.Single(x => x.SubscriptionId == w.OriginalTarget).Id));
        // Both are part of what came in, and run as the partner the delivery was made for.
        Assert.All(started, x => Assert.Equal(w.Partner, x.PartnerId));
        Assert.Single(started.Select(x => x.ArrivalId).Distinct());
        Assert.Contains(started, x => x.Id == result.ResponseXchangeId);
    }

    [Fact]
    public async Task The_original_file_is_passed_on_when_the_delivery_answers_nothing()
    {
        var w = await Arrange(null, silent: true);
        await AddSteps(w.Source,
            new Route { SubscriptionId = w.ReplyTarget },
            new Route { SubscriptionId = w.OriginalTarget, PassOn = ThenPassOn.Original });

        var result = await Deliver(w);

        Assert.True(result.Success, result.Exception);
        var started = Assert.Single(await Started(w.Source));
        Assert.Equal(w.OriginalTarget, started.SubscriptionId);
    }

    [Fact]
    public async Task A_step_with_a_condition_runs_only_when_what_it_passes_on_meets_it()
    {
        foreach (var (reply, runs) in new[] { ("{\"status\":\"OK\"}", false), ("{\"status\":\"REJECTED\"}", true) })
        {
            var w = await Arrange(reply);
            await AddSteps(w.Source,
                new Route { SubscriptionId = w.ReplyTarget, MatchExpression = new OneOfSpec("$.status", ["REJECTED"]) });

            var result = await Deliver(w);

            Assert.True(result.Success, result.Exception);
            Assert.Equal(runs ? 1 : 0, (await Started(w.Source)).Count);
        }
    }

    [Fact]
    public async Task The_fallback_step_runs_only_when_no_other_steps_condition_matched()
    {
        foreach (var (reply, fallbackRuns) in new[] { ("{\"status\":\"OK\"}", true), ("{\"status\":\"REJECTED\"}", false) })
        {
            var w = await Arrange(reply);
            await AddSteps(w.Source,
                new Route { SubscriptionId = w.ReplyTarget, MatchExpression = new OneOfSpec("$.status", ["REJECTED"]) },
                new Route { SubscriptionId = w.OtherReplyTarget, Fallback = true });

            var result = await Deliver(w);

            Assert.True(result.Success, result.Exception);
            var started = Assert.Single(await Started(w.Source));
            Assert.Equal(fallbackRuns ? w.OtherReplyTarget : w.ReplyTarget, started.SubscriptionId);
        }
    }

    [Fact]
    public async Task A_step_naming_a_partner_runs_as_that_partner()
    {
        var w = await Arrange("{\"status\":\"OK\"}");
        int other;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var partner = new Partner(Unique("Then partner"));
            db.Add(partner);
            await db.SaveChangesAsync();
            other = partner.Id;
        }
        await AddSteps(w.Source, new Route { SubscriptionId = w.ReplyTarget, PartnerId = other });

        await Deliver(w);

        Assert.Equal(other, Assert.Single(await Started(w.Source)).PartnerId);
    }

    [Fact]
    public async Task Steps_are_saved_and_read_through_the_subscription_and_the_response_link_still_works()
    {
        var w = await Arrange("{}");

        // The old way: one response subscription, read back as both.
        await Update(w.Source, new SubscriptionUpdate { Name = "Old way", HandlerId = Responder, ResponseSubscriptionId = w.ReplyTarget });
        var read = await Read(w.Source);
        Assert.Equal(w.ReplyTarget, read.ResponseSubscriptionId);
        Assert.Equal(w.ReplyTarget, Assert.Single(read.Then!).SubscriptionId);

        // Read, change the link, save the whole thing back: the link is what changed.
        read.ResponseSubscriptionId = w.OtherReplyTarget;
        await Update(w.Source, read);
        read = await Read(w.Source);
        Assert.Equal(w.OtherReplyTarget, read.ResponseSubscriptionId);

        // Two steps: there is no single response link to read.
        read.Then = [
            new ThenStep { SubscriptionId = w.ReplyTarget, Name = "  Reply  " },
            new ThenStep { SubscriptionId = w.OriginalTarget, PassOn = ThenPassOn.Original, MatchExpression = new OneOfSpec("$.order.number", ["1001"]) },
        ];
        await Update(w.Source, read);
        read = await Read(w.Source);
        Assert.Null(read.ResponseSubscriptionId);
        Assert.Equal(["Reply", null], read.Then!.Select(s => s.Name));
        Assert.Equal([ThenPassOn.Reply, ThenPassOn.Original], read.Then!.Select(s => s.PassOn));
        Assert.NotNull(read.Then![1].MatchExpression);

        // Saved back as read, nothing changes; naming one response subscription there is refused.
        await Update(w.Source, read);
        Assert.Equal(2, (await Read(w.Source)).Then!.Count);
        await Assert.ThrowsAsync<SWValidationException>(() => Update(w.Source,
            new SubscriptionUpdate { Name = "Old way", HandlerId = Responder, ResponseSubscriptionId = w.ReplyTarget }));

        // The version recorded holds the steps, so a restore brings them back.
        await using var scope = fixture.CreateScope();
        var snapshot = await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<SubscriptionRevision>().AsNoTracking()
            .Where(r => r.SubscriptionId == w.Source).OrderByDescending(r => r.Number).Select(r => r.Snapshot).FirstAsync();
        Assert.Contains("\"then\":[", snapshot);
        Assert.DoesNotContain("subscriptionName", snapshot);
    }

    [Fact]
    public async Task A_save_of_the_steps_alone_keeps_them_and_two_steps_with_one_id_stay_two()
    {
        var w = await Arrange("{}");
        var plain = new ThenStep { SubscriptionId = w.ReplyTarget };

        // The steps sent twice, no response link beside them: both times the one step stays.
        await Update(w.Source, new SubscriptionUpdate { Name = "Steps only", HandlerId = Responder, Then = [plain] });
        await Update(w.Source, new SubscriptionUpdate { Name = "Steps only", HandlerId = Responder, Then = [plain] });
        Assert.Equal(w.ReplyTarget, Assert.Single((await Read(w.Source)).Then!).SubscriptionId);

        // Two steps sent with the same id are two steps.
        var read = await Read(w.Source);
        var kept = read.Then![0];
        read.Then = [kept, new ThenStep { Id = kept.Id, SubscriptionId = w.OtherReplyTarget }];
        read.ResponseSubscriptionId = null;
        await Update(w.Source, read);
        Assert.Equal([w.ReplyTarget, w.OtherReplyTarget], (await Read(w.Source)).Then!.Select(t => t.SubscriptionId));
    }

    [Fact]
    public async Task A_loop_through_a_response_subscription_made_in_the_same_save_is_refused()
    {
        var w = await Arrange("{}");
        // A new response subscription of the same type, whose own step runs the source again.
        var created = new InlineIntegrationCreate
        {
            Name = Unique("Made in the save"), DocumentId = (await Read(w.Source)).DocumentId,
            Then = [new ThenStep { SubscriptionId = w.Source, PassOn = ThenPassOn.Original }],
        };

        var failure = await Check(w.Source, new ThenStep { NewSubscription = created, PassOn = ThenPassOn.Original });

        Assert.Contains("loop", failure);
    }

    [Fact]
    public async Task A_step_passing_on_the_original_file_runs_a_subscription_of_the_same_type()
    {
        var w = await Arrange("{}");

        var failure = await Check(w.Source, new ThenStep { SubscriptionId = w.ReplyTarget, PassOn = ThenPassOn.Original });

        Assert.Contains("same information type", failure);
        Assert.Null(await Check(w.Source, new ThenStep { SubscriptionId = w.OriginalTarget, PassOn = ThenPassOn.Original }));
    }

    [Fact]
    public async Task A_step_with_no_subscription_picked_says_so()
    {
        var w = await Arrange("{}");

        Assert.Equal("Pick the response subscription each Then step runs.", await Check(w.Source, new ThenStep()));
    }

    [Fact]
    public async Task A_loop_through_any_step_is_refused()
    {
        var w = await Arrange("{}");
        // The reply target already hands on, in its second step, to the source itself.
        await AddSteps(w.ReplyTarget, new Route { SubscriptionId = w.OtherReplyTarget }, new Route { SubscriptionId = w.Source });

        var failure = await Check(w.Source, new ThenStep { SubscriptionId = w.ReplyTarget });

        Assert.Contains("loop", failure);
    }

    [Fact]
    public async Task Deleting_a_subscription_takes_its_steps_and_one_a_step_runs_is_kept()
    {
        var w = await Arrange("{}");
        await AddSteps(w.Source, new Route { SubscriptionId = w.ReplyTarget });

        var refused = await Assert.ThrowsAsync<SWValidationException>(() => Delete(w.ReplyTarget));
        Assert.Contains("Then step", refused.Message);

        await Delete(w.Source);
        await using var scope = fixture.CreateScope();
        Assert.False(await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Route>()
            .AnyAsync(r => r.AfterSubscriptionId == w.Source));
    }

    [Fact]
    public async Task A_message_reaches_only_the_routes_set_up_on_the_source_it_came_from()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var doc = new Document(null, Unique("Sourced"), DocumentFormat.Json);
        var broker = new DataSource { Name = Unique("Sourced broker"), AdapterId = "bitween.bus.rabbitmq", Inactive = true };
        db.AddRange(doc, broker);
        await db.SaveChangesAsync();

        var byType = new Subscription(Unique("By type"), doc.Id, SubscriptionType.Internal, Partner.SystemId) { Inactive = false };
        var internalRoute = new Subscription(Unique("Internal route"), doc.Id, SubscriptionType.BusGateway) { Inactive = false };
        var brokerRoute = new Subscription(Unique("Broker route"), doc.Id, SubscriptionType.BusGateway) { Inactive = false };
        var internalBus = new BusGateway { Name = Unique("Internal bus"), DocumentId = doc.Id };
        var brokerBus = new BusGateway { Name = Unique("Broker bus"), DocumentId = doc.Id, DataSourceId = broker.Id, Endpoint = "q" };
        db.AddRange(byType, internalRoute, brokerRoute, internalBus, brokerBus);
        await db.SaveChangesAsync();
        db.AddRange(
            new Route { BusGatewayId = internalBus.Id, SubscriptionId = internalRoute.Id },
            new Route { BusGatewayId = brokerBus.Id, SubscriptionId = brokerRoute.Id });
        await db.SaveChangesAsync();
        scope.ServiceProvider.GetRequiredService<IInfolinkCache>().Revoke();
        var filter = scope.ServiceProvider.GetRequiredService<FilterService>();

        var fromBroker = await filter.Filter(doc.Id, new XchangeFile("{}"), brokerGatewayId: brokerBus.Id);
        Assert.Equal([brokerRoute.Id], fromBroker.GatewayHits.Select(h => h.SubscriptionId));
        Assert.Empty(fromBroker.Hits);

        var fromInternalBus = await filter.Filter(doc.Id, new XchangeFile("{}"));
        Assert.Equal([internalRoute.Id], fromInternalBus.GatewayHits.Select(h => h.SubscriptionId));
        Assert.Equal([byType.Id], fromInternalBus.Hits);
    }

    // ---------------------------------------------------------------- arrangement

    /// <param name="Source">Delivers <see cref="Delivered"/> for <paramref name="Partner"/>, on type A.</param>
    /// <param name="ReplyTarget">A response subscription on type B, for the reply.</param>
    /// <param name="OtherReplyTarget">Another one on type B.</param>
    /// <param name="OriginalTarget">A response subscription on type A, for the original file.</param>
    private record Wiring(int Source, int ReplyTarget, int OtherReplyTarget, int OriginalTarget, int Partner);

    private async Task<Wiring> Arrange(string reply, bool silent = false)
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var partner = new Partner(Unique("Then source partner"));
        var typeA = new Document(null, Unique("Then type A"), DocumentFormat.Json);
        var typeB = new Document(null, Unique("Then type B"), DocumentFormat.Json);
        db.AddRange(partner, typeA, typeB);
        await db.SaveChangesAsync();

        Subscription Target(string name, int doc)
        {
            var s = new Subscription(Unique(name), doc, SubscriptionType.Response) { Inactive = false, HandlerId = Responder };
            s.SetDictionaries(Props(), Props(), Props(), Props());
            return s;
        }
        var replyTarget = Target("Reply target", typeB.Id);
        var otherReplyTarget = Target("Other reply target", typeB.Id);
        var originalTarget = Target("Original target", typeA.Id);
        var source = new Subscription(Unique("Then source"), typeA.Id, SubscriptionType.BusGateway) { Inactive = false, HandlerId = Responder };
        source.SetDictionaries(silent ? Props(("Silent", "true")) : Props(("Body", reply)), Props(), Props(), Props());
        db.AddRange(replyTarget, otherReplyTarget, originalTarget, source);
        await db.SaveChangesAsync();
        return new Wiring(source.Id, replyTarget.Id, otherReplyTarget.Id, originalTarget.Id, partner.Id);
    }

    private async Task AddSteps(int subscriptionId, params Route[] steps)
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        foreach (var step in steps) step.AfterSubscriptionId = subscriptionId;
        db.AddRange(steps);
        await db.SaveChangesAsync();
    }

    /// <summary>Delivers for the source's partner, as a bus route naming that partner would, and returns the result.</summary>
    private async Task<XchangeResult> Deliver(Wiring w)
    {
        string xchangeId;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            scope.ServiceProvider.GetRequiredService<IInfolinkCache>().Revoke();
            var source = await db.Set<Subscription>().SingleAsync(s => s.Id == w.Source);
            var partner = await db.Set<Partner>().SingleAsync(p => p.Id == w.Partner);
            var service = scope.ServiceProvider.GetRequiredService<XchangeService>();
            var file = new XchangeFile(Delivered);
            var arrival = service.RecordArrival(ArrivalKind.InternalBus, null, source.DocumentId, partner.Id, file);
            var xchange = await service.CreateXchange(source, file, null, Guid.NewGuid().ToString("N"), partner, arrivalId: arrival.Id);
            await db.SaveChangesAsync();
            xchangeId = xchange.Id;
        }

        await using (var scope = fixture.CreateScope())
            await scope.ServiceProvider.GetRequiredService<XchangeService>()
                .Process("XchangeCreated", JsonConvert.SerializeObject(new { Id = xchangeId }));

        await using (var scope = fixture.CreateScope())
            return await scope.ServiceProvider.GetRequiredService<BitweenDbContext>()
                .Set<XchangeResult>().AsNoTracking().SingleAsync(r => r.Id == xchangeId);
    }

    /// <summary>The exchanges the source's steps started.</summary>
    private async Task<List<Xchange>> Started(int sourceId)
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var targets = await db.Set<Route>().Where(r => r.AfterSubscriptionId == sourceId).Select(r => r.SubscriptionId).ToListAsync();
        return await db.Set<Xchange>().AsNoTracking()
            .Where(x => x.SubscriptionId != null && targets.Contains(x.SubscriptionId.Value)).ToListAsync();
    }

    private async Task<string> Input(string xchangeId)
    {
        await using var scope = fixture.CreateScope();
        return await scope.ServiceProvider.GetRequiredService<XchangeService>().GetFile(xchangeId, XchangeFileType.Input);
    }

    private async Task<SubscriptionGet> Read(int id)
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        return await ActivatorUtilities.CreateInstance<Resources.Subscriptions.Get>(scope.ServiceProvider).Read(id);
    }

    private async Task Update(int id, SubscriptionUpdate model)
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        await ActivatorUtilities.CreateInstance<Resources.Subscriptions.Update>(scope.ServiceProvider).Handle(id, model);
    }

    private async Task Delete(int id)
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        await ActivatorUtilities.CreateInstance<Resources.Subscriptions.Delete>(scope.ServiceProvider).Handle(id);
    }

    /// <summary>What saving these steps on the subscription would be refused for, or null.</summary>
    private async Task<string> Check(int id, params ThenStep[] steps)
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var documentId = await db.Set<Subscription>().Where(s => s.Id == id).Select(s => s.DocumentId).SingleAsync();
        return await Resources.Subscriptions.ThenSteps.Check(db, new SubscriptionUpdate { Name = "x", Then = [.. steps] }, id, documentId);
    }

    private static Dictionary<string, string> Props(params (string Key, string Value)[] pairs) =>
        pairs.ToDictionary(p => p.Key, p => p.Value);

    private static string Unique(string name) => $"{name} {Guid.NewGuid():N}";
}
