using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Claims;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Newtonsoft.Json;
using SW.Bitween.Controllers;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Domain.ScheduledJobs;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using SW.Bitween.Services;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>
/// Checks in layers: the information type's schema, the entry point's rules, a caller's own over the
/// gateway's, and a route's validator. An API gateway turns a call away at the door; a bus gateway's or a
/// job's checks fail the deliveries they started, "while checking"; a route's validator fails its own only.
/// </summary>
[Collection("Bitween")]
public class EntryCheckTests(BitweenFixture fixture)
{
    private static int _seq;
    private static string Unique(string prefix) => $"{prefix}-{Interlocked.Increment(ref _seq)}";

    private const string AwbRequired = "{\"type\":\"object\",\"required\":[\"awb\"]}";

    private static CheckRule Rule(IPropertyMatchSpecification expression, string message) =>
        new() { Expression = expression, Message = message };

    private record Api(int Gateway, string UrlName, string Key, string OtherKey, int Partner, int Other, int Erp, int Validated);

    /// <summary>
    /// A gateway whose rule needs an awb, on a type whose schema needs one too, with two callers and a
    /// route each to the ERP and to a subscription with the sample validator.
    /// </summary>
    private async Task<Api> ArrangeApi(CallerChecks partnerChecks = null, CallerChecks otherChecks = null,
        bool withRule = true, bool withSchema = false)
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var key = Guid.NewGuid().ToString("N");
        var otherKey = Guid.NewGuid().ToString("N");
        var partner = new Partner(Unique("Checks partner"));
        partner.SetApiCredentials([new ApiCredential("main", key)]);
        var other = new Partner(Unique("Checks other"));
        other.SetApiCredentials([new ApiCredential("main", otherKey)]);
        var doc = new Document(null, Unique("Checks doc"), DocumentFormat.Json);
        if (withSchema) doc.SetValidationSchema(AwbRequired);
        db.AddRange(partner, other, doc);
        await db.SaveChangesAsync();

        var erp = new Subscription(Unique("Checks ERP"), doc.Id, SubscriptionType.GatewayApiCall) { Inactive = false };
        var validated = new Subscription(Unique("Checks validated"), doc.Id, SubscriptionType.GatewayApiCall)
            { Inactive = false, ValidatorId = BitweenFixture.SampleValidatorId };
        db.AddRange(erp, validated);
        await db.SaveChangesAsync();

        var urlName = Unique("checks").ToLowerInvariant();
        var callerOf = (int partnerId, CallerChecks checks) =>
        {
            var c = new ApiGatewayCaller { PartnerId = partnerId, DocumentId = doc.Id };
            EntryCheck.Apply(c, checks);
            return c;
        };
        var gateway = new ApiGateway
        {
            Name = Unique("Checks gateway"),
            UrlName = urlName,
            CheckRules = withRule ? [Rule(new ExistsSpec("$.awb"), "awb is required")] : [],
            Callers = [callerOf(partner.Id, partnerChecks), callerOf(other.Id, otherChecks)],
        };
        db.Add(gateway);
        await db.SaveChangesAsync();
        db.Add(new Route { ApiGatewayId = gateway.Id, SubscriptionId = erp.Id, AnswersCaller = true });
        await db.SaveChangesAsync();
        return new Api(gateway.Id, urlName, key, otherKey, partner.Id, other.Id, erp.Id, validated.Id);
    }

    private async Task<(int Status, string Body)> Call(Api w, string key, string body)
    {
        await using var scope = fixture.CreateScope();
        scope.ServiceProvider.GetRequiredService<IInfolinkCache>().Revoke();
        scope.ServiceProvider.GetRequiredService<RequestContext>().Set(
            new ClaimsPrincipal(new ClaimsIdentity()),
            [new RequestValue("partnerkey", key, RequestValueType.HttpHeader)]);
        var controller = ActivatorUtilities.CreateInstance<GatewayController>(scope.ServiceProvider);
        controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() };
        controller.HttpContext.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(body));
        var result = await controller.Post($"{w.UrlName}/async");
        return result switch
        {
            ObjectResult o => (o.StatusCode ?? 200, JsonConvert.SerializeObject(o.Value)),
            IStatusCodeActionResult s => (s.StatusCode ?? 200, null),
            _ => (200, null),
        };
    }

    private async Task<List<Xchange>> ExchangesOf(params int[] subscriptionIds)
    {
        await using var scope = fixture.CreateScope();
        return await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Xchange>().AsNoTracking()
            .Where(x => x.SubscriptionId != null && subscriptionIds.Contains(x.SubscriptionId.Value)).ToListAsync();
    }

    private async Task<XchangeResult> Run(string xchangeId)
    {
        await using (var scope = fixture.CreateScope())
        {
            scope.ServiceProvider.GetRequiredService<IInfolinkCache>().Revoke();
            await scope.ServiceProvider.GetRequiredService<XchangeService>()
                .Process("XchangeCreated", JsonConvert.SerializeObject(new { Id = xchangeId }));
        }

        await using var read = fixture.CreateScope();
        return await read.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<XchangeResult>().AsNoTracking()
            .SingleAsync(r => r.Id == xchangeId);
    }

    [Fact]
    public async Task A_gateway_rule_turns_a_call_away_before_any_route_runs()
    {
        var w = await ArrangeApi();

        var (status, body) = await Call(w, w.Key, "{\"currency\":\"USD\"}");

        Assert.Equal(400, status);
        Assert.Contains("CHECKS_FAILED", body);
        Assert.Contains("awb is required", body);
        Assert.Empty(await ExchangesOf(w.Erp));

        var (ok, _) = await Call(w, w.Key, "{\"awb\":\"AWB-1\"}");
        Assert.InRange(ok, 200, 299);
        Assert.Single(await ExchangesOf(w.Erp));
    }

    [Fact]
    public async Task A_body_that_cant_be_read_is_refused_for_its_schema_not_by_a_crash()
    {
        var w = await ArrangeApi(withSchema: true);

        var (status, body) = await Call(w, w.Key, "{");

        Assert.Equal(400, status);
        Assert.Contains("SCHEMA_MISMATCH", body);
    }

    [Fact]
    public void A_rule_that_is_null_is_refused_as_a_rule_without_a_condition()
    {
        var refused = Assert.Throws<SWValidationException>(() => EntryCheck.Valid([null!]));
        Assert.Contains("needs a condition", refused.Message);
    }

    [Fact]
    public async Task A_callers_rules_add_to_the_gateways_or_switch_them_off()
    {
        var w = await ArrangeApi(
            partnerChecks: new CallerChecks
            {
                RulesMode = CheckRulesMode.Add,
                Rules = [Rule(new OneOfSpec("$.currency", ["USD"]), "Only USD")],
            },
            otherChecks: new CallerChecks { RulesMode = CheckRulesMode.None });

        var (both, body) = await Call(w, w.Key, "{\"currency\":\"EUR\"}");
        Assert.Equal(400, both);
        Assert.Contains("awb is required", body);
        Assert.Contains("Only USD", body);

        var (added, _) = await Call(w, w.Key, "{\"awb\":\"AWB-1\",\"currency\":\"USD\"}");
        Assert.InRange(added, 200, 299);

        // Neither the gateway's rule nor any of its own.
        var (none, _) = await Call(w, w.OtherKey, "{}");
        Assert.InRange(none, 200, 299);
    }

    [Fact]
    public async Task A_callers_own_rules_can_replace_the_gateways()
    {
        var w = await ArrangeApi(partnerChecks: new CallerChecks
        {
            RulesMode = CheckRulesMode.Replace,
            Rules = [Rule(new ExistsSpec("$.reference"), "reference is required")],
        });

        var (status, body) = await Call(w, w.Key, "{\"awb\":\"AWB-1\"}");
        Assert.Equal(400, status);
        Assert.Contains("reference is required", body);
        Assert.DoesNotContain("awb is required", body);

        var (ok, _) = await Call(w, w.Key, "{\"reference\":\"R-1\"}");
        Assert.InRange(ok, 200, 299);
    }

    [Fact]
    public async Task A_caller_can_switch_the_schema_off_and_its_delivery_is_not_failed_by_it()
    {
        var w = await ArrangeApi(partnerChecks: new CallerChecks { SchemaCheck = false }, withRule: false, withSchema: true);

        var (refused, body) = await Call(w, w.OtherKey, "{\"currency\":\"USD\"}");
        Assert.Equal(400, refused);
        Assert.Contains("SCHEMA_MISMATCH", body);

        var (status, _) = await Call(w, w.Key, "{\"currency\":\"USD\"}");
        Assert.InRange(status, 200, 299);
        var delivery = Assert.Single(await ExchangesOf(w.Erp));
        Assert.True((await Run(delivery.Id)).Success);
    }

    [Fact]
    public async Task The_answering_routes_validator_still_turns_the_call_away_at_the_door()
    {
        var w = await ArrangeApi(withRule: false);
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var answering = await db.Set<Route>().SingleAsync(r => r.ApiGatewayId == w.Gateway);
            answering.SubscriptionId = w.Validated;
            await db.SaveChangesAsync();
        }

        await Assert.ThrowsAsync<SWValidationException>(() => Call(w, w.Key, "{\"Id\":50}"));
        Assert.Empty(await ExchangesOf(w.Validated));
    }

    [Fact]
    public async Task A_routes_validator_fails_only_its_own_delivery()
    {
        var w = await ArrangeApi(withRule: false);
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            db.Add(new Route { ApiGatewayId = w.Gateway, SubscriptionId = w.Validated });
            await db.SaveChangesAsync();
        }

        // The sample validator wants a Name and an Id from 1 to 9.
        var (status, _) = await Call(w, w.Key, "{\"Id\":50}");

        Assert.InRange(status, 200, 299);
        var erp = Assert.Single(await ExchangesOf(w.Erp));
        var validated = Assert.Single(await ExchangesOf(w.Validated));
        Assert.NotNull(erp.RouteId);
        Assert.True((await Run(erp.Id)).Success);
        var failed = await Run(validated.Id);
        Assert.False(failed.Success);
        Assert.Contains(CheckFailedException.Prefix, failed.Exception);
    }

    /// <summary>A bus gateway on the internal bus for a new type, with one route, and its checks.</summary>
    private async Task<(int DocId, int Sub)> ArrangeBus(bool schemaCheck, List<CheckRule> rules, string schema = null)
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var doc = new Document(null, Unique("Checks bus doc"), DocumentFormat.Json);
        if (schema != null) doc.SetValidationSchema(schema);
        db.Add(doc);
        await db.SaveChangesAsync();
        var gateway = new BusGateway { Name = Unique("Checks bus"), DocumentId = doc.Id, SchemaCheck = schemaCheck, CheckRules = rules };
        var sub = new Subscription(Unique("Checks bus route"), doc.Id, SubscriptionType.BusGateway) { Inactive = false };
        db.AddRange(gateway, sub);
        await db.SaveChangesAsync();
        db.Add(new Route { BusGatewayId = gateway.Id, SubscriptionId = sub.Id });
        await db.SaveChangesAsync();
        return (doc.Id, sub.Id);
    }

    /// <summary>A message on the internal bus, routed: its one delivery's result.</summary>
    private async Task<XchangeResult> Publish(int docId, int subId, string payload)
    {
        await using (var scope = fixture.CreateScope())
        {
            scope.ServiceProvider.GetRequiredService<IInfolinkCache>().Revoke();
            await scope.ServiceProvider.GetRequiredService<XchangeService>()
                .SubmitFilterXchange(docId, new XchangeFile(payload));
        }

        string routingId;
        await using (var scope = fixture.CreateScope())
        {
            routingId = await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Xchange>().AsNoTracking()
                .Where(x => x.DocumentId == docId && x.SubscriptionId == null)
                .OrderByDescending(x => x.StartedOn).Select(x => x.Id).FirstAsync();
        }
        Assert.True((await Run(routingId)).Success);

        var delivery = (await ExchangesOf(subId)).OrderByDescending(x => x.StartedOn).First();
        return await Run(delivery.Id);
    }

    [Fact]
    public async Task A_bus_gateways_rule_fails_the_delivery_it_started_while_checking()
    {
        var (docId, sub) = await ArrangeBus(true, [Rule(new OneOfSpec("$.status", ["DELIVERED"]), "Only delivered shipments")]);

        var refused = await Publish(docId, sub, "{\"status\":\"IN_TRANSIT\"}");
        Assert.False(refused.Success);
        Assert.Contains(CheckFailedException.Prefix, refused.Exception);
        Assert.Contains("Only delivered shipments", refused.Exception);

        Assert.True((await Publish(docId, sub, "{\"status\":\"DELIVERED\"}")).Success);
    }

    [Fact]
    public async Task A_bus_gateway_with_the_schema_off_delivers_what_the_schema_refuses()
    {
        var (offDoc, offSub) = await ArrangeBus(false, [], AwbRequired);
        Assert.True((await Publish(offDoc, offSub, "{\"status\":\"x\"}")).Success);

        var (onDoc, onSub) = await ArrangeBus(true, [], AwbRequired);
        var refused = await Publish(onDoc, onSub, "{\"status\":\"x\"}");
        Assert.False(refused.Success);
        Assert.Contains("does not match the schema", refused.Exception);
    }

    [Fact]
    public async Task A_jobs_rule_fails_the_deliveries_of_items_that_dont_meet_it()
    {
        int jobId, docId;
        Route route;
        Subscription sub;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var doc = new Document(null, Unique("Checks job doc"), DocumentFormat.Json);
            db.Add(doc);
            await db.SaveChangesAsync();
            var job = new ScheduledJob(Unique("Checks job"), doc.Id)
                { CheckRules = [Rule(new ExistsSpec("$.awb"), "Every row needs an awb")] };
            sub = new Subscription(Unique("Checks job route"), doc.Id) { Inactive = false };
            db.AddRange(job, sub);
            await db.SaveChangesAsync();
            route = new Route { ScheduledJobId = job.Id, SubscriptionId = sub.Id };
            db.Add(route);
            await db.SaveChangesAsync();
            (jobId, docId) = (job.Id, doc.Id);
        }

        async Task<XchangeResult> Item(string payload)
        {
            await using var scope = fixture.CreateScope();
            scope.ServiceProvider.GetRequiredService<IInfolinkCache>().Revoke();
            var started = await scope.ServiceProvider.GetRequiredService<XchangeService>()
                .SubmitJobItem(jobId, docId, [(route, sub, null)], new XchangeFile(payload, "row.json"));
            return await Run(Assert.Single(started));
        }

        var refused = await Item("{\"id\":1}");
        Assert.False(refused.Success);
        Assert.Contains("Every row needs an awb", refused.Exception);
        Assert.True((await Item("{\"awb\":\"AWB-1\"}")).Success);
    }

    [Fact]
    public async Task A_sample_is_tested_against_every_check_with_unsaved_edits_and_says_where_each_comes_from()
    {
        var w = await ArrangeApi(withSchema: true);
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var test = ActivatorUtilities.CreateInstance<Resources.EntryChecks.Test>(scope.ServiceProvider);

        var result = await test.Handle(new EntryChecksTest
        {
            EntryKind = "apiGateway",
            EntryId = w.Gateway,
            PartnerId = w.Partner,
            Data = "{\"currency\":\"EUR\"}",
            CallerChecks = new CallerChecks
            {
                RulesMode = CheckRulesMode.Add,
                Rules = [Rule(new OneOfSpec("$.currency", ["USD"]), "Only USD")],
            },
        });

        Assert.False(result.Passed);
        Assert.Equal(["Schema", "awb is required", "Only USD"], result.Outcomes.Select(o => o.Check));
        Assert.All(result.Outcomes, o => Assert.False(o.Passed));
        Assert.Equal(EntryCheck.InformationType, result.Outcomes[0].From);
        Assert.StartsWith("Checks partner", result.Outcomes[2].From);

        // Nothing was saved.
        var stored = await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<ApiGatewayCaller>().AsNoTracking()
            .SingleAsync(c => c.ApiGatewayId == w.Gateway && c.PartnerId == w.Partner);
        Assert.Equal(CheckRulesMode.Same, stored.RulesMode);
    }

    [Fact]
    public async Task Checks_save_and_read_back_and_an_update_without_them_keeps_them()
    {
        var w = await ArrangeApi(withRule: false);
        await using (var scope = fixture.CreateScope())
        {
            scope.Superuser();
            await ActivatorUtilities.CreateInstance<Resources.ApiGateways.UpdateCaller>(scope.ServiceProvider).Handle(w.Gateway,
                new ApiGatewayCallerCreate
                {
                    PartnerId = w.Partner,
                    DocumentId = await ExchangeDocument(w),
                    Checks = new CallerChecks
                    {
                        SchemaCheck = false,
                        RulesMode = CheckRulesMode.Replace,
                        Rules = [Rule(new ExistsSpec("$.reference"), "reference is required")],
                    },
                });
        }

        await using (var scope = fixture.CreateScope())
        {
            scope.Superuser();
            await ActivatorUtilities.CreateInstance<Resources.ApiGateways.UpdateCaller>(scope.ServiceProvider).Handle(w.Gateway,
                new ApiGatewayCallerCreate { PartnerId = w.Partner, DocumentId = await ExchangeDocument(w) });
        }

        await using (var scope = fixture.CreateScope())
        {
            scope.Superuser();
            var row = (ApiGatewayRow)await ActivatorUtilities.CreateInstance<Resources.ApiGateways.Get>(scope.ServiceProvider)
                .Handle(w.Gateway);
            var checks = row.Callers.Single(c => c.PartnerId == w.Partner).Checks!;
            Assert.False(checks.SchemaCheck);
            Assert.Equal(CheckRulesMode.Replace, checks.RulesMode);
            Assert.Equal("reference is required", Assert.Single(checks.Rules).Message);
            Assert.IsType<ExistsSpec>(checks.Rules[0].Expression);
        }

        var documentId = await ExchangeDocument(w);
        await using (var scope = fixture.CreateScope())
        {
            scope.Superuser();
            var noCondition = await Assert.ThrowsAsync<SWValidationException>(() =>
                ActivatorUtilities.CreateInstance<Resources.ApiGateways.UpdateCaller>(scope.ServiceProvider).Handle(w.Gateway,
                    new ApiGatewayCallerCreate
                    {
                        PartnerId = w.Partner,
                        DocumentId = documentId,
                        Checks = new CallerChecks { RulesMode = CheckRulesMode.Add, Rules = [new CheckRule { Message = "x" }] },
                    }));
            Assert.Contains("needs a condition", noCondition.Message);
        }
    }

    [Fact]
    public async Task Saving_a_bus_gateways_checks_on_their_own_changes_what_its_next_delivery_is_held_to()
    {
        var (docId, sub) = await ArrangeBus(true, []);
        int gatewayId;
        await using (var scope = fixture.CreateScope())
            gatewayId = await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Route>().AsNoTracking()
                .Where(r => r.SubscriptionId == sub).Select(r => r.BusGatewayId!.Value).SingleAsync();

        Assert.True((await Publish(docId, sub, "{\"status\":\"x\"}")).Success);

        await using (var scope = fixture.CreateScope())
        {
            scope.Superuser();
            await ActivatorUtilities.CreateInstance<Resources.EntryChecks.Save>(scope.ServiceProvider).Handle(new EntryChecksSave
            {
                EntryKind = "busGateway",
                EntryId = gatewayId,
                Checks = new Model.EntryChecks { Rules = [Rule(new ExistsSpec("$.awb"), "awb is required")] },
            });
        }

        var refused = await Publish(docId, sub, "{\"status\":\"x\"}");
        Assert.False(refused.Success);
        Assert.Contains("awb is required", refused.Exception);
    }

    [Fact]
    public async Task Saving_checks_clears_this_nodes_cache_without_waiting_for_the_broadcast()
    {
        var (_, sub) = await ArrangeBus(true, []);
        int gatewayId, routeId;
        await using (var scope = fixture.CreateScope())
        {
            var route = await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Route>().AsNoTracking()
                .SingleAsync(r => r.SubscriptionId == sub);
            (gatewayId, routeId) = (route.BusGatewayId!.Value, route.Id);
        }

        await using var root = fixture.CreateScope();
        var cache = root.ServiceProvider.GetRequiredService<IInfolinkCache>();
        cache.Revoke();
        Assert.Empty((await cache.RouteEntryAsync(routeId)).Checks.Rules);

        await using (var scope = fixture.CreateScope())
        {
            scope.Superuser();
            // The broadcast off: what other nodes hear isn't what clears this one.
            var local = DispatchProxy.Create<IInfolinkCache, NoBroadcast>();
            ((NoBroadcast)(object)local).Inner = cache;
            await ActivatorUtilities.CreateInstance<Resources.EntryChecks.Save>(scope.ServiceProvider, local).Handle(new EntryChecksSave
            {
                EntryKind = "busGateway",
                EntryId = gatewayId,
                Checks = new Model.EntryChecks { Rules = [Rule(new ExistsSpec("$.awb"), "awb is required")] },
            });
        }

        Assert.Equal("awb is required", Assert.Single((await cache.RouteEntryAsync(routeId)).Checks.Rules).Rule.Message);
    }

    /// <summary>The cache, but BroadcastRevoke tells no one.</summary>
    public class NoBroadcast : DispatchProxy
    {
        public IInfolinkCache Inner { get; set; }

        protected override object Invoke(MethodInfo targetMethod, object[] args) =>
            targetMethod!.Name == nameof(IInfolinkCache.BroadcastRevoke) ? Task.CompletedTask : targetMethod.Invoke(Inner, args);
    }

    private async Task<int> ExchangeDocument(Api w)
    {
        await using var scope = fixture.CreateScope();
        return await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<ApiGatewayCaller>().AsNoTracking()
            .Where(c => c.ApiGatewayId == w.Gateway && c.PartnerId == w.Partner).Select(c => c.DocumentId).SingleAsync();
    }
}
