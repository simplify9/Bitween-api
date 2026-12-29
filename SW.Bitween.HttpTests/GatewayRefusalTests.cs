using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.Bitween.NativeAdapters;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.HttpTests;

/// <summary>
/// What the caller of an API gateway is told when its document is at fault: a 400 naming what is wrong
/// with it. Both of these used to leave the controller as an exception, and answer 500.
/// </summary>
[Collection("Http")]
public class GatewayRefusalTests(HttpFixture fixture)
{
    [Fact]
    public async Task A_body_that_is_broken_json_is_refused_when_a_route_has_to_read_it()
    {
        var (admin, urlName, gatewayId, partnerId, _) = await Api.GatewayAsync(fixture);
        var key = await Api.NewKeyAsync(admin);
        await Api.SetKeysAsync(admin, partnerId, ("primary", key));
        await fixture.InDbAsync(async db =>
        {
            var route = await db.Set<Route>().SingleAsync(r => r.ApiGatewayId == gatewayId);
            db.Entry(route).Property(r => r.MatchExpression).CurrentValue = new OneOfSpec("order", ["1"]);
            return await db.SaveChangesAsync();
        });

        using var refused = await Api.CallSyncAsync(fixture, urlName, key, "{\"order\": oops");

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        var answer = JsonNode.Parse(await refused.Content.ReadAsStringAsync())!;
        Assert.Equal("CHECKS_FAILED", (string)answer["error"]);
        Assert.StartsWith("The body can't be read:", (string)answer["errors"]!.AsArray().Single());
        var rejections = await Api.Json(await admin.GetAsync($"/api/apigateways/{gatewayId}/rejections"));
        Assert.Equal(1, (int)rejections["counts"]!["checks"]!);
    }

    [Fact]
    public async Task A_document_the_answering_routes_validator_refuses_is_answered_with_what_it_says()
    {
        await using var node = fixture.SecondNode(services => services.AddTransient<INativeInfolinkValidator, NativeRefusingValidator>());
        var (admin, urlName, _, partnerId, subscriptionId) = await Api.GatewayAsync(fixture);
        var key = await Api.NewKeyAsync(admin);
        await Api.SetKeysAsync(admin, partnerId, ("primary", key));
        await fixture.InDbAsync(async db =>
        {
            var subscription = await db.FindAsync<Domain.Subscription>(subscriptionId);
            db.Entry(subscription!).Property(s => s.ValidatorId).CurrentValue = nameof(NativeRefusingValidator);
            return await db.SaveChangesAsync();
        });

        using var refused = await Api.CallSyncAsync(HttpFixture.ClientOf(node), urlName, key);

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        var answer = JsonNode.Parse(await refused.Content.ReadAsStringAsync())!;
        Assert.Equal("CHECKS_FAILED", (string)answer["error"]);
        Assert.Equal("Quantity: must be more than 0", (string)answer["errors"]!.AsArray().Single());
    }

    /// <summary>Refuses every document: Bitween has no validator of its own to use here.</summary>
    class NativeRefusingValidator : INativeInfolinkValidator
    {
        public string Name => nameof(NativeRefusingValidator);
        public Type StartupValuesType => typeof(object);
        public void InitializeStartupValues(IDictionary<string, string> settings) { }

        public Task<InfolinkValidatorResult> Validate(XchangeFile xchangeFile) =>
            Task.FromResult(new InfolinkValidatorResult([new KeyValuePair<string, string>("Quantity", "must be more than 0")]));
    }
}
