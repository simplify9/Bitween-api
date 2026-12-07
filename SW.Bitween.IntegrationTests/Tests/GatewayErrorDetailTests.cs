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
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_failed_delivery_carries_the_destinations_error_only_when_the_gateway_shares_it(bool share)
    {
        var (urlName, key, subscriptionId) = await GatewayAsync(share);

        var answer = Assert.IsType<ObjectResult>(await SyncCallAsync(urlName, key, subscriptionId, "{\"id\":\"A-1\"}"));

        Assert.Equal(502, answer.StatusCode);
        var body = Assert.IsType<Dictionary<string, object>>(answer.Value);
        Assert.Equal("failed", body["status"]);
        if (!share)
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

    private async Task<(string UrlName, string Key, int SubscriptionId)> GatewayAsync(bool share)
    {
        var urlName = $"error-detail-{Guid.NewGuid():N}";
        var key = Guid.NewGuid().ToString("N");

        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var partner = new Partner($"Error detail partner {Guid.NewGuid():N}");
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

        db.Add(new ApiGateway
        {
            Name = $"Error detail gateway {Guid.NewGuid():N}",
            UrlName = urlName,
            FailureAnswer = GatewayFailureAnswer.Accurate,
            IncludeErrorDetail = share,
            Partners = [new ApiGatewayPartner { PartnerId = partner.Id, SubscriptionId = subscription.Id }],
        });
        await db.SaveChangesAsync();
        scope.ServiceProvider.GetRequiredService<IInfolinkCache>().Revoke();
        return (urlName, key, subscription.Id);
    }
}
