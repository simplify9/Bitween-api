using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SW.Bitween.Controllers;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>
/// An API gateway's routes: one call runs every route for its caller whose condition it meets, under
/// one arrival; a /sync call is answered by the one route marked to; and a call no route takes, or none
/// answers, gets what the gateway says.
/// </summary>
[Collection("Bitween")]
public class ApiGatewayRouteTests(BitweenFixture fixture)
{
    private static int _seq;
    private static string Unique(string prefix) => $"{prefix}-{Interlocked.Increment(ref _seq)}";

    private record World(int Gateway, string UrlName, string Key, string OtherKey, int Partner, int Other,
        int Erp, int SystemB, int Validated, int Document);

    /// <summary>
    /// A gateway with two callers sending one type, and three subscriptions of that type: the ERP, System B,
    /// and one with a validator. No routes yet.
    /// </summary>
    private async Task<World> Arrange()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var key = Guid.NewGuid().ToString("N");
        var otherKey = Guid.NewGuid().ToString("N");
        var partner = new Partner(Unique("Routes partner"));
        partner.SetApiCredentials([new ApiCredential("main", key)]);
        var other = new Partner(Unique("Routes other"));
        other.SetApiCredentials([new ApiCredential("main", otherKey)]);
        var doc = new Document(null, Unique("Routes doc"), DocumentFormat.Json);
        db.AddRange(partner, other, doc);
        await db.SaveChangesAsync();

        Subscription Sub(string name, string validator = null) =>
            new(Unique(name), doc.Id, SubscriptionType.GatewayApiCall) { Inactive = false, ValidatorId = validator };
        var erp = Sub("ERP");
        var systemB = Sub("System B");
        var validated = Sub("Validated", BitweenFixture.SampleValidatorId);
        db.AddRange(erp, systemB, validated);
        await db.SaveChangesAsync();

        var urlName = Unique("routes").ToLowerInvariant();
        var gateway = new ApiGateway
        {
            Name = Unique("Routes gateway"),
            UrlName = urlName,
            Callers =
            [
                new ApiGatewayCaller { PartnerId = partner.Id, DocumentId = doc.Id },
                new ApiGatewayCaller { PartnerId = other.Id, DocumentId = doc.Id },
            ],
        };
        db.Add(gateway);
        await db.SaveChangesAsync();
        return new World(gateway.Id, urlName, key, otherKey, partner.Id, other.Id, erp.Id, systemB.Id, validated.Id, doc.Id);
    }

    private async Task<int> AddRoute(World w, ApiGatewayRouteCreate route)
    {
        await using var scope = fixture.CreateScope();
        Admin(scope);
        return (int)await ActivatorUtilities.CreateInstance<Resources.ApiGateways.AddRoute>(scope.ServiceProvider)
            .Handle(w.Gateway, route);
    }

    private static void Admin(AsyncServiceScope scope) => scope.Superuser();

    private async Task<(IActionResult Result, IHeaderDictionary Headers)> Call(World w, string key, string body, bool sync = false)
    {
        await using var scope = fixture.CreateScope();
        scope.ServiceProvider.GetRequiredService<IInfolinkCache>().Revoke();
        scope.ServiceProvider.GetRequiredService<RequestContext>().Set(
            new ClaimsPrincipal(new ClaimsIdentity()),
            [new RequestValue("partnerkey", key, RequestValueType.HttpHeader)]);
        var controller = ActivatorUtilities.CreateInstance<GatewayController>(scope.ServiceProvider);
        controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() };
        controller.HttpContext.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(body));
        var result = await controller.Post($"{w.UrlName}/{(sync ? "sync" : "async")}");
        return (result, controller.HttpContext.Response.Headers);
    }

    private async Task<List<Xchange>> ExchangesOf(params int[] subscriptionIds)
    {
        await using var scope = fixture.CreateScope();
        return await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Xchange>().AsNoTracking()
            .Where(x => x.SubscriptionId != null && subscriptionIds.Contains(x.SubscriptionId.Value)).ToListAsync();
    }

    [Fact]
    public async Task The_gateway_list_gives_each_gateway_its_callers_and_routes()
    {
        var w = await Arrange();
        var routeId = await AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.Erp, AnswersCaller = true });

        await using var scope = fixture.CreateScope();
        Admin(scope);
        var found = (SearchyResponse<ApiGatewayRow>)await ActivatorUtilities
            .CreateInstance<Resources.ApiGateways.Search>(scope.ServiceProvider)
            .Handle(new SearchyRequest($"filter=Id:1:{w.Gateway}") { PageSize = 10 });

        var row = Assert.Single(found.Result);
        Assert.Equal(new[] { w.Partner, w.Other }.OrderBy(id => id), row.Callers.Select(c => c.PartnerId).OrderBy(id => id));
        var route = Assert.Single(row.Routes);
        Assert.Equal((routeId, w.Erp, true), (route.Id, route.SubscriptionId!.Value, route.AnswersCaller));
    }

    [Fact]
    public async Task One_call_runs_every_route_it_meets_under_one_arrival()
    {
        var w = await Arrange();
        await AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.Erp, AnswersCaller = true });
        await AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.SystemB, MatchExpression = new OneOfSpec("$.status", ["DONE"]) });

        var (result, _) = await Call(w, w.Key, "{\"status\":\"DONE\"}");
        var answered = (string)Assert.IsType<AcceptedResult>(result).Location;

        var made = await ExchangesOf(w.Erp, w.SystemB);
        Assert.Equal(2, made.Count);
        Assert.Single(made.Select(x => x.ArrivalId).Distinct());
        // The call's own exchange is the answering route's.
        Assert.Equal(w.Erp, made.Single(x => x.Id == answered).SubscriptionId);

        // Not meeting the condition, only the ERP runs.
        await Call(w, w.Key, "{\"status\":\"OPEN\"}");
        Assert.Equal(1, (await ExchangesOf(w.SystemB)).Count);
        Assert.Equal(2, (await ExchangesOf(w.Erp)).Count);
    }

    [Fact]
    public async Task A_route_for_named_callers_runs_only_for_them_and_can_run_as_another_partner()
    {
        var w = await Arrange();
        await AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.Erp, Callers = [w.Partner], AnswersCaller = true, PartnerId = w.Other });

        await Call(w, w.Key, "{}");
        var (refused, _) = await Call(w, w.OtherKey, "{}");

        var made = Assert.Single(await ExchangesOf(w.Erp));
        Assert.Equal(w.Other, made.PartnerId);
        // The other caller has no route: the default no-route answer.
        var answer = Assert.IsType<ContentResult>(refused);
        Assert.Equal(GatewayAnswers.NoRouteDefaultStatus, answer.StatusCode);
        Assert.Contains("NO_ROUTE", answer.Content);
    }

    [Fact]
    public async Task A_callers_fallback_takes_only_the_calls_none_of_its_other_routes_took()
    {
        var w = await Arrange();
        await AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.Erp, AnswersCaller = true, MatchExpression = new OneOfSpec("$.status", ["DONE"]) });
        await AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.SystemB, Fallback = true, AnswersCaller = false });

        await Call(w, w.Key, "{\"status\":\"DONE\"}");
        Assert.Single(await ExchangesOf(w.Erp));
        Assert.Empty(await ExchangesOf(w.SystemB));

        // Nothing else took it: the fallback does, so the caller is not told there is no route.
        var (result, _) = await Call(w, w.Key, "{\"status\":\"OPEN\"}");
        Assert.IsType<AcceptedResult>(result);
        Assert.Single(await ExchangesOf(w.SystemB));
    }

    [Fact]
    public async Task Saving_refuses_a_fallback_with_a_condition_and_two_fallbacks_for_one_caller()
    {
        var w = await Arrange();
        await AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.Erp, Fallback = true });

        var conditional = await Assert.ThrowsAsync<SWValidationException>(() => AddRoute(w,
            new ApiGatewayRouteCreate { SubscriptionId = w.SystemB, Fallback = true, Callers = [w.Other], MatchExpression = new OneOfSpec("$.status", ["DONE"]) }));
        Assert.Contains("no condition", conditional.Message);
        var second = await Assert.ThrowsAsync<SWValidationException>(() => AddRoute(w,
            new ApiGatewayRouteCreate { SubscriptionId = w.SystemB, Fallback = true, Callers = [w.Other] }));
        Assert.Contains("already has a fallback", second.Message);
    }

    [Fact]
    public async Task A_call_no_route_takes_is_kept_as_an_arrival_and_answered_as_the_caller_says()
    {
        var w = await Arrange();
        await AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.Erp, MatchExpression = new OneOfSpec("$.status", ["DONE"]) });
        await using (var scope = fixture.CreateScope())
        {
            Admin(scope);
            await ActivatorUtilities.CreateInstance<Resources.ApiGateways.UpdateCaller>(scope.ServiceProvider).Handle(w.Gateway,
                new ApiGatewayCallerCreate
                {
                    PartnerId = w.Partner, DocumentId = w.Document,
                    Answers = new GatewayAnswerSettings { NoRoute = new GatewayAnswer { Status = 200, Body = "{\"accepted\":false}" } },
                });
        }

        var (result, _) = await Call(w, w.Key, "{\"status\":\"OPEN\"}");

        var answer = Assert.IsType<ContentResult>(result);
        Assert.Equal(200, answer.StatusCode);
        Assert.Equal("{\"accepted\":false}", answer.Content);
        Assert.Empty(await ExchangesOf(w.Erp));
        await using var check = fixture.CreateScope();
        Assert.True(await check.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Arrival>()
            .AnyAsync(a => a.Kind == ArrivalKind.ApiGateway && a.EntryId == w.Gateway && a.PartnerId == w.Partner));
    }

    [Fact]
    public async Task A_sync_call_no_route_answers_is_told_at_once_and_its_routes_still_run()
    {
        var w = await Arrange();
        await AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.SystemB });

        var (result, headers) = await Call(w, w.Key, "{}", sync: true);

        var made = Assert.Single(await ExchangesOf(w.SystemB));
        Assert.Equal(made.Id, (string)Assert.IsType<AcceptedResult>(result).Location);
        Assert.Equal(made.Id, headers[GatewayController.ExchangeIdHeader].ToString());
    }

    [Fact]
    public async Task Saving_refuses_two_routes_answering_one_caller_and_a_partner_that_isnt_a_caller()
    {
        var w = await Arrange();
        await AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.Erp, AnswersCaller = true });

        var twice = await Assert.ThrowsAsync<SWValidationException>(() =>
            AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.SystemB, Callers = [w.Partner], AnswersCaller = true }));
        Assert.Contains("already has a route that answers it", twice.Message);

        int stranger;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var partner = new Partner(Unique("Not a caller"));
            db.Add(partner);
            await db.SaveChangesAsync();
            stranger = partner.Id;
        }
        var notCaller = await Assert.ThrowsAsync<SWValidationException>(() =>
            AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.SystemB, Callers = [stranger] }));
        Assert.Contains("doesn't call this gateway", notCaller.Message);
    }

    [Fact]
    public async Task Two_routes_for_every_caller_of_one_type_cant_both_answer()
    {
        var w = await Arrange();
        await AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.Erp, AnswersCaller = true });

        var twice = await Assert.ThrowsAsync<SWValidationException>(() =>
            AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.SystemB, AnswersCaller = true }));

        Assert.Contains("TWO_ANSWERING_ROUTES", twice.Message);
    }

    [Fact]
    public async Task A_route_can_take_the_answer_from_another_in_one_save()
    {
        var w = await Arrange();
        var first = await AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.Erp, AnswersCaller = true });
        var second = await AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.SystemB, Callers = [w.Partner] });

        await using (var scope = fixture.CreateScope())
        {
            Admin(scope);
            await ActivatorUtilities.CreateInstance<Resources.ApiGateways.UpdateRoute>(scope.ServiceProvider).Handle(w.Gateway,
                new ApiGatewayRouteUpdate { RouteId = second, SubscriptionId = w.SystemB, Callers = [w.Partner], AnswersCaller = true, TakeAnswer = true });
        }

        await using var read = fixture.CreateScope();
        var answers = await read.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Route>().AsNoTracking()
            .Where(r => r.Id == first || r.Id == second).OrderBy(r => r.Id).Select(r => r.AnswersCaller).ToListAsync();
        Assert.Equal([false, true], answers);
    }

    [Fact]
    public async Task Saving_an_attachment_answered_by_a_shared_route_keeps_that_route()
    {
        var w = await Arrange();
        await AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.Erp, AnswersCaller = true });

        await using (var scope = fixture.CreateScope())
        {
            Admin(scope);
            await ActivatorUtilities.CreateInstance<Resources.ApiGateways.UpdatePartner>(scope.ServiceProvider)
                .Handle(w.Gateway, new ApiGatewayPartnerCreate { PartnerId = w.Partner, SubscriptionId = w.Erp });
        }

        await using var check = fixture.CreateScope();
        var routes = await check.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Route>().AsNoTracking()
            .Where(r => r.ApiGatewayId == w.Gateway).ToListAsync();
        Assert.Equal(w.Erp, Assert.Single(routes).SubscriptionId);
    }

    [Fact]
    public async Task A_repeated_payload_is_a_duplicate_of_the_caller_even_when_its_route_runs_as_another_partner()
    {
        var w = await Arrange();
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var doc = await db.Set<Document>().SingleAsync(d => d.Id == w.Document);
            doc.DuplicateInterval = 60;
            doc.DropDuplicates = true;
            await db.SaveChangesAsync();
        }
        await AddRoute(w, new ApiGatewayRouteCreate { SubscriptionId = w.Erp, Callers = [w.Partner], PartnerId = w.Other });

        await Call(w, w.Key, "{\"order\":1}");
        await Call(w, w.Key, "{\"order\":1}");

        Assert.Equal(w.Other, Assert.Single(await ExchangesOf(w.Erp)).PartnerId);
    }

    [Fact]
    public async Task Attaching_as_before_adds_a_caller_and_a_route_and_detaching_takes_both()
    {
        var w = await Arrange();
        await using (var scope = fixture.CreateScope())
        {
            Admin(scope);
            var attach = ActivatorUtilities.CreateInstance<Resources.ApiGateways.AddPartner>(scope.ServiceProvider);
            await attach.Handle(w.Gateway, new ApiGatewayPartnerCreate { PartnerId = w.Partner, SubscriptionId = w.Erp });
            // A second attachment runs beside the first; only the first answers.
            await attach.Handle(w.Gateway, new ApiGatewayPartnerCreate { PartnerId = w.Partner, SubscriptionId = w.SystemB });
        }

        await using (var scope = fixture.CreateScope())
        {
            var routes = await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Route>().AsNoTracking()
                .Include(r => r.Callers).Where(r => r.ApiGatewayId == w.Gateway).OrderBy(r => r.Id).ToListAsync();
            Assert.Equal([w.Erp, w.SystemB], routes.Select(r => r.SubscriptionId));
            Assert.Equal([true, false], routes.Select(r => r.AnswersCaller));
            Assert.All(routes, r => Assert.Equal(w.Partner, Assert.Single(r.Callers).PartnerId));

            // Where the ERP's subscription delivers, said on its route without its query string.
            var erp = await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Subscription>().SingleAsync(x => x.Id == w.Erp);
            erp.HandlerId = "NativeHttpHandler";
            erp.SetDictionaries(new Dictionary<string, string> { ["Url"] = "https://erp.example.com/orders?key=secret" },
                erp.MapperProperties, erp.DocumentFilter, erp.ValidatorProperties);
            await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().SaveChangesAsync();

            Admin(scope);
            var row = (ApiGatewayRow)await ActivatorUtilities.CreateInstance<Resources.ApiGateways.Get>(scope.ServiceProvider).Handle(w.Gateway);
            Assert.Equal("erp.example.com/orders", row.Routes.Single(r => r.SubscriptionId == w.Erp).DeliveryTarget);
            // As an attachment: the one that answers it.
            Assert.Equal(w.Erp, Assert.Single(row.Partners).SubscriptionId);
            Assert.Equal(2, row.Routes.Count);
            // What the canvas draws of each route's subscription, without loading it.
            Assert.All(row.Routes, r => Assert.Equal(w.Document, r.DocumentId));
            Assert.Contains(row.Callers, c => c.PartnerId == w.Partner && c.DocumentId == w.Document);
        }

        await using (var scope = fixture.CreateScope())
        {
            Admin(scope);
            await ActivatorUtilities.CreateInstance<Resources.ApiGateways.RemovePartner>(scope.ServiceProvider)
                .Handle(w.Gateway, new Resources.ApiGateways.RemovePartnerRequest { PartnerId = w.Partner });
        }

        await using var check = fixture.CreateScope();
        var db = check.ServiceProvider.GetRequiredService<BitweenDbContext>();
        Assert.False(await db.Set<ApiGatewayCaller>().AnyAsync(c => c.ApiGatewayId == w.Gateway && c.PartnerId == w.Partner));
        Assert.False(await db.Set<Route>().AnyAsync(r => r.ApiGatewayId == w.Gateway));
    }
}
