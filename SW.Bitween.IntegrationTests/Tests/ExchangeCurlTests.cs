using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using Microsoft.Extensions.DependencyInjection;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>Which document and settings an exchange's curl commands are made from; what they look like is ExchangeCurl's own tests.</summary>
[Collection("Bitween")]
public class ExchangeCurlTests(BitweenFixture fixture)
{
    async Task<XchangeCurl> Curl(string id)
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        return (XchangeCurl)await ActivatorUtilities.CreateInstance<Resources.Xchanges.Curl>(scope.ServiceProvider)
            .Handle(new XchangeCurlRequest { Id = id });
    }

    async Task<string> Exchange(string handlerId, Dictionary<string, string> settings, bool mapped = false, bool throughGateway = false,
        Func<Xchange, XchangeResult> result = null)
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var doc = new Document(null, $"Curl {Guid.NewGuid():N}", DocumentFormat.Json);
        var partner = new Partner($"Curl {Guid.NewGuid():N}")
        {
            AdapterProperties = new() { ["pathKey"] = "path-secret-1", ["region"] = "eu-west" }, SecretProperties = ["PathKey"]
        };
        var gateway = new ApiGateway { Name = "Curl", UrlName = $"curl-{Guid.NewGuid():N}" };
        db.AddRange(doc, partner, gateway);
        await db.SaveChangesAsync();
        var sub = new Subscription($"Curl {Guid.NewGuid():N}", doc.Id) { HandlerId = handlerId, MapperId = mapped ? "NativeMapper" : null };
        sub.SetDictionaries(settings, new Dictionary<string, string>(), new Dictionary<string, string>(),
            new Dictionary<string, string>());
        db.Add(sub);
        await db.SaveChangesAsync();

        var x = await scope.ServiceProvider.GetRequiredService<XchangeService>()
            .CreateXchange(sub, new XchangeFile("""{"id":7}""", "in.json"), gatewayPartner: partner);
        if (throughGateway)
        {
            var arrival = new Arrival(ArrivalKind.ApiGateway, gateway.Id, doc.Id, partner.Id, null);
            db.Add(arrival);
            x.JoinArrival(arrival.Id);
        }
        await db.SaveChangesAsync();
        if (result != null)
        {
            db.Add(result(x));
            await db.SaveChangesAsync();
        }
        return x.Id;
    }

    [Fact]
    public async Task A_gateway_exchange_has_the_request_it_made_and_the_call_that_brought_it_without_the_partners_secret()
    {
        var curl = await Curl(await Exchange("NativeHttpHandler",
            new() { ["Url"] = "https://erp.example.com/{{partner.region}}/{{partner.pathKey}}/{{id}}" }, throughGateway: true));

        Assert.StartsWith("curl --request POST 'https://erp.example.com/eu-west/YOUR_PATHKEY/7'", curl.Sent.Command);
        Assert.Contains("""--data-raw '{"id":7}'""", curl.Sent.Command);
        Assert.Contains("/api/gateway/curl-", curl.Received.Command);
        Assert.Contains("""--data-raw '{"id":7}'""", curl.Received.Command);
        Assert.DoesNotContain("path-secret-1", curl.Sent.Command + curl.Received.Command);
    }

    [Fact]
    public async Task One_with_no_request_says_why()
    {
        var ftp = await Curl(await Exchange("NativeSftpUploadHandler", new() { ["Host"] = "sftp.example.com" }));
        Assert.Null(ftp.Sent.Command);
        Assert.Contains("NativeSftpUploadHandler", ftp.Sent.Reason);
        Assert.Null(ftp.Received);

        var settings = new Dictionary<string, string> { ["Url"] = "https://erp.example.com" };
        Assert.Contains("still running", (await Curl(await Exchange("NativeHttpHandler", settings, mapped: true))).Sent.Reason);
        Assert.Contains("failed before", (await Curl(await Exchange("NativeHttpHandler", settings, mapped: true,
            result: x => new XchangeResult(x.Id, null, null, exception: "no rule for id")))).Sent.Reason);

        // Its settings say it, not the setting itself: a header there holds a key.
        var broken = await Curl(await Exchange("NativeHttpHandler", new() { ["Url"] = "https://erp.example.com", ["Headers"] = "a-key-alone" }));
        Assert.Contains("Check its Url, Headers", broken.Sent.Reason);
        Assert.DoesNotContain("a-key-alone", broken.Sent.Reason);
    }
}
