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
using SW.Bitween.NativeAdapters;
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
    const SyncErrorDetail Destination = SyncErrorDetail.DestinationAnswer;
    const SyncErrorDetail Full = SyncErrorDetail.FullMessage;
    const SyncErrorDetail Not = SyncErrorDetail.None;

    /// <summary>Settings share nothing throughout, so whatever shares it is one of the gateway's levels.</summary>
    [Theory]
    [InlineData(Destination, null, null, true)]   // the gateway
    [InlineData(Not, null, null, false)]
    [InlineData(null, null, null, false)]         // nothing set: Settings
    [InlineData(Not, Destination, null, true)]    // the partner, over the gateway
    [InlineData(Destination, Not, null, false)]
    [InlineData(Destination, Not, Full, true)]    // the partner on this gateway, over the partner
    [InlineData(null, Destination, Not, false)]
    public async Task A_failed_delivery_carries_the_destinations_error_as_the_most_specific_level_says(
        SyncErrorDetail? gateway, SyncErrorDetail? partner, SyncErrorDetail? attachment, bool shared)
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

    /// <summary>
    /// A template that renders invalid JSON fails the mapping, and its error repeats the rendered document -
    /// with the partner's values written in, the secret one among them.
    /// </summary>
    [Theory]
    [InlineData(Destination, false)]
    [InlineData(Full, true)]
    public async Task A_mapping_error_is_shared_only_as_the_full_message_and_never_with_a_secret(SyncErrorDetail detail, bool shared)
    {
        var (urlName, key, subscriptionId, _, _) = await GatewayAsync(detail, null, null,
            // A closing brace too many; trailing commas the mapper would strip.
            template: "{ \"user\": \"{{ __partner__.user }}\", \"password\": \"{{ __partner__.password }}\" } }");

        var answer = Assert.IsType<ObjectResult>(await SyncCallAsync(urlName, key, subscriptionId, "{\"id\":\"A-1\"}"));

        Assert.Equal(422, answer.StatusCode);
        var body = Assert.IsType<Dictionary<string, object>>(answer.Value);
        if (!shared)
        {
            Assert.False(body.ContainsKey("detail"));
            return;
        }

        var text = (string)body["detail"];
        Assert.StartsWith("Template produced invalid JSON", text);
        Assert.Contains("\"user\": \"acme-user\"", text);           // not marked secret: shown
        Assert.Contains($"\"password\": \"{GatewayFailureAnswers.Masked}\"", text);
        Assert.DoesNotContain(Password, text);
        Assert.DoesNotContain("   at ", text);
    }

    const string Password = "pa55-w0rd-secret";

    [Fact]
    public async Task Saving_a_partner_or_attachment_without_its_sync_answers_keeps_them()
    {
        var (urlName, _, subscriptionId, partnerId, gatewayId) = await GatewayAsync(null, Full, Not);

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
            Assert.Equal(Full, (await db.Set<Partner>().AsNoTracking().SingleAsync(p => p.Id == partnerId)).ErrorDetail);
            Assert.Equal(Not, (await db.Set<ApiGatewayPartner>().AsNoTracking()
                .SingleAsync(a => a.ApiGatewayId == gatewayId && a.PartnerId == partnerId)).ErrorDetail);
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
            .SingleAsync(p => p.Id == partnerId)).ErrorDetail);
        _ = urlName;
    }

    [Fact]
    public async Task A_partner_created_with_sync_answers_keeps_them()
    {
        // As bitween apply creates a partner from a file that sets them and names no keys: one call.
        int id;
        await using (var scope = fixture.CreateScope())
        {
            scope.Superuser();
            var create = ActivatorUtilities.CreateInstance<Resources.Partners.Create>(scope.ServiceProvider);
            id = (int)await create.Handle(new PartnerCreate
            {
                Name = Unique("Created"),
                SyncAnswers = new SyncAnswerSettings { ErrorDetail = Full, LongestWaitSeconds = 45 },
            });
        }

        await using var check = fixture.CreateScope();
        var partner = await check.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Partner>().AsNoTracking()
            .SingleAsync(p => p.Id == id);
        Assert.Equal(Full, partner.ErrorDetail);
        Assert.Equal(45, partner.LongestSyncWaitSeconds);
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
        SyncErrorDetail? gatewayDetail, SyncErrorDetail? partnerDetail, SyncErrorDetail? attachmentDetail, string template = null)
    {
        var urlName = $"error-detail-{Guid.NewGuid():N}";
        var key = Guid.NewGuid().ToString("N");

        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var partner = new Partner($"Error detail partner {Guid.NewGuid():N}")
        {
            ErrorDetail = partnerDetail,
            AdapterProperties = new Dictionary<string, string> { ["user"] = "acme-user", ["password"] = Password },
            SecretProperties = ["password"],
        };
        partner.SetApiCredentials([new ApiCredential("load", key)]);
        var document = new Document(null, $"Error detail doc {Guid.NewGuid():N}", DocumentFormat.Json);
        db.AddRange(partner, document);
        await db.SaveChangesAsync();

        var subscription = new Subscription($"Error detail sub {Guid.NewGuid():N}", document.Id,
            SubscriptionType.GatewayApiCall)
        {
            Inactive = false,
            HandlerId = nameof(NativeServerErrorHttpHandler),
            MapperId = template == null ? null : nameof(NativeJSONMapper),
        };
        // A host of its own: a 500 counts against the destination's circuit, which other tests' hosts don't share.
        subscription.SetDictionaries(new Dictionary<string, string> { ["Url"] = "https://failing.test/orders" },
            template == null ? new Dictionary<string, string>() : new Dictionary<string, string> { ["ScribanTemplate"] = template },
            new Dictionary<string, string>(), new Dictionary<string, string>(), new Dictionary<string, string>());
        db.Add(subscription);
        await db.SaveChangesAsync();

        var gateway = new ApiGateway
        {
            Name = $"Error detail gateway {Guid.NewGuid():N}",
            UrlName = urlName,
            FailureAnswer = GatewayFailureAnswer.Accurate,
            ErrorDetail = gatewayDetail,
            Partners =
            [
                new ApiGatewayPartner
                {
                    PartnerId = partner.Id, SubscriptionId = subscription.Id, ErrorDetail = attachmentDetail,
                },
            ],
        };
        db.Add(gateway);
        await db.SaveChangesAsync();
        scope.ServiceProvider.GetRequiredService<IInfolinkCache>().Revoke();
        return (urlName, key, subscription.Id, partner.Id, gateway.Id);
    }
}
