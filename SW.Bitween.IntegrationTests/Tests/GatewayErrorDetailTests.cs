using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Text;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Newtonsoft.Json;
using SW.Bitween.Controllers;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.IntegrationTests.Adapters;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>
/// What a sync gateway call is told when the destination answered 500: the exchange id and a short
/// reason, plus - on a gateway that shares it - the destination's status and its own error, never
/// the stack trace the exchange keeps. Like <see cref="ExchangeParseCountTests"/>, the test plays the
/// worker and the result lane itself while the call waits.
/// </summary>
[Collection("Bitween")]
public class GatewayErrorDetailTests(BitweenFixture fixture)
{
    /// <summary>Settings say no throughout, so whatever turns it on is one of the gateway's levels.</summary>
    [Theory]
    [InlineData(true, null, null, true)]      // the gateway
    [InlineData(false, null, null, false)]
    [InlineData(null, null, null, false)]     // nothing set: Settings
    [InlineData(false, true, null, true)]     // the partner, over the gateway
    [InlineData(true, false, null, false)]
    [InlineData(true, false, true, true)]     // the partner on this gateway, over the partner
    [InlineData(null, true, false, false)]
    public async Task A_failed_delivery_carries_the_destinations_error_as_the_most_specific_level_says(
        bool? gateway, bool? partner, bool? attachment, bool shared)
    {
        var (urlName, key, subscriptionId, _, _) = await GatewayAsync(gateway, partner, attachment);

        var answer = Assert.IsType<ObjectResult>(await SyncCallAsync(urlName, key, subscriptionId, "{\"id\":\"A-1\"}"));

        Assert.Equal(502, answer.StatusCode);
        var body = Assert.IsType<Dictionary<string, object>>(answer.Value);
        Assert.Equal("failed", body["status"]);
        if (!shared)
        {
            Assert.False(body.ContainsKey("detail"));
            return;
        }

        Assert.Equal($"500: InternalServerError: {NativeServerErrorHttpHandler.ErrorBody}", body["detail"]);

        // The exchange keeps the whole exception; only its message went out.
        await using var scope = fixture.CreateScope();
        var stored = await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<XchangeResult>().AsNoTracking()
            .Where(r => r.Id == (string)body["exchangeId"]).Select(r => r.Exception).SingleAsync();
        Assert.Contains("   at ", stored);
    }

    [Fact]
    public async Task Saving_a_partner_or_attachment_without_its_sync_answers_keeps_them()
    {
        var (urlName, _, subscriptionId, partnerId, gatewayId) = await GatewayAsync(null, true, false);

        await using (var scope = fixture.CreateScope())
        {
            scope.Superuser();
            // What a client that doesn't know them sends: the partner page of an older UI, bitween apply
            // with a file written before them, a repointing of the attachment.
            var partner = ActivatorUtilities.CreateInstance<Resources.Partners.Update>(scope.ServiceProvider);
            await partner.Handle(partnerId, new PartnerUpdate { Name = Unique("Renamed") });
            var attachment = ActivatorUtilities.CreateInstance<Resources.ApiGateways.UpdatePartner>(scope.ServiceProvider);
            await attachment.Handle(gatewayId, new ApiGatewayPartnerCreate { PartnerId = partnerId, SubscriptionId = subscriptionId });
        }

        await using (var check = fixture.CreateScope())
        {
            var db = check.ServiceProvider.GetRequiredService<BitweenDbContext>();
            Assert.True((await db.Set<Partner>().AsNoTracking().SingleAsync(p => p.Id == partnerId)).IncludeErrorDetail);
            Assert.False((await db.Set<ApiGatewayPartner>().AsNoTracking()
                .SingleAsync(a => a.ApiGatewayId == gatewayId && a.PartnerId == partnerId)).IncludeErrorDetail);
        }

        // Sent empty, both follow the level above again.
        await using (var scope = fixture.CreateScope())
        {
            scope.Superuser();
            var partner = ActivatorUtilities.CreateInstance<Resources.Partners.Update>(scope.ServiceProvider);
            await partner.Handle(partnerId, new PartnerUpdate { Name = Unique("Renamed"), SyncAnswers = new SyncAnswerSettings() });
        }

        await using var after = fixture.CreateScope();
        Assert.Null((await after.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Partner>().AsNoTracking()
            .SingleAsync(p => p.Id == partnerId)).IncludeErrorDetail);
        _ = urlName;
    }

    private static string Unique(string name) => $"{name} {Guid.NewGuid():N}";

    private async Task<IActionResult> SyncCallAsync(string urlName, string key, int subscriptionId, string body)
    {
        var call = Task.Run(async () =>
        {
            await using var scope = fixture.CreateScope();
            scope.ServiceProvider.GetRequiredService<RequestContext>().Set(
                new ClaimsPrincipal(new ClaimsIdentity()),
                [new RequestValue("partnerkey", key, RequestValueType.HttpHeader)]);
            var controller = ActivatorUtilities.CreateInstance<GatewayController>(scope.ServiceProvider);
            controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() };
            controller.HttpContext.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(body));
            return await controller.Post($"{urlName}/sync");
        });

        var xchangeId = await WaitForUnprocessedExchangeAsync(subscriptionId, call);
        if (xchangeId == null) return await call;

        var message = JsonConvert.SerializeObject(new
        {
            Id = xchangeId, Input = body,
            AwaitedOn = fixture.App.Services.GetRequiredService<ResultSignals>().Node,
        });
        await using (var worker = fixture.CreateScope())
            await worker.ServiceProvider.GetRequiredService<XchangeService>().Process("error-detail-test", message);

        return await call;
    }

    private async Task<string> WaitForUnprocessedExchangeAsync(int subscriptionId, Task call)
    {
        var deadline = DateTime.UtcNow.AddSeconds(15);
        while (DateTime.UtcNow < deadline && !call.IsCompleted)
        {
            await using var scope = fixture.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var id = await db.Set<Xchange>().AsNoTracking()
                .Where(x => x.SubscriptionId == subscriptionId && !db.Set<XchangeResult>().Any(r => r.Id == x.Id))
                .Select(x => x.Id)
                .FirstOrDefaultAsync();
            if (id != null) return id;
            await Task.Delay(50);
        }

        return null;
    }

    private async Task<(string UrlName, string Key, int SubscriptionId, int PartnerId, int GatewayId)> GatewayAsync(
        bool? gatewayShares, bool? partnerShares, bool? attachmentShares)
    {
        var urlName = $"error-detail-{Guid.NewGuid():N}";
        var key = Guid.NewGuid().ToString("N");

        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var partner = new Partner($"Error detail partner {Guid.NewGuid():N}") { IncludeErrorDetail = partnerShares };
        partner.SetApiCredentials([new ApiCredential("load", key)]);
        var document = new Document(null, $"Error detail doc {Guid.NewGuid():N}", DocumentFormat.Json);
        db.AddRange(partner, document);
        await db.SaveChangesAsync();

        var subscription = new Subscription($"Error detail sub {Guid.NewGuid():N}", document.Id,
            SubscriptionType.GatewayApiCall)
        {
            Inactive = false,
            HandlerId = nameof(NativeServerErrorHttpHandler),
        };
        // A host of its own: a 500 counts against the destination's circuit, which other tests' hosts don't share.
        subscription.SetDictionaries(new Dictionary<string, string> { ["Url"] = "https://failing.test/orders" },
            new Dictionary<string, string>(), new Dictionary<string, string>(),
            new Dictionary<string, string>(), new Dictionary<string, string>());
        db.Add(subscription);
        await db.SaveChangesAsync();

        var gateway = new ApiGateway
        {
            Name = $"Error detail gateway {Guid.NewGuid():N}",
            UrlName = urlName,
            FailureAnswer = GatewayFailureAnswer.Accurate,
            IncludeErrorDetail = gatewayShares,
            Partners =
            [
                new ApiGatewayPartner
                {
                    PartnerId = partner.Id, SubscriptionId = subscription.Id, IncludeErrorDetail = attachmentShares,
                },
            ],
        };
        db.Add(gateway);
        await db.SaveChangesAsync();
        scope.ServiceProvider.GetRequiredService<IInfolinkCache>().Revoke();
        return (urlName, key, subscription.Id, partner.Id, gateway.Id);
    }
}
