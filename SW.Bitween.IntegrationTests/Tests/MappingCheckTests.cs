using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.Extensions.DependencyInjection;
using Newtonsoft.Json;
using SW.Bitween.Domain;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using SW.Bitween.Resources.MappingChecks;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>
/// Checking unsaved rules against exchanges a Scriban subscription already ran: the move from a template
/// to rules, proved on the messages it sent.
/// </summary>
[Collection("Bitween")]
public class MappingCheckTests(BitweenFixture fixture)
{
    private const string Template = """
        {
          "reference": {{ order.id | json }},
          "account": {{ __partner__.account | json }},
          "codInclTax": {{ (order.cod | to_float) * 1.16 | json }}
        }
        """;

    private static string Rules(bool exactTax = true) => JsonConvert.SerializeObject(new
    {
        version = 1,
        fields = new object[]
        {
            new { target = new[] { "reference" }, from = new { kind = "path", path = "order.id" } },
            new { target = new[] { "account" }, from = new { kind = "partner", key = "account" } },
            new
            {
                target = new[] { "codInclTax" }, from = new { kind = "path", path = "order.cod" },
                transform = new { fn = "multiply", by = exactTax ? 1.16m : 2m }, type = "number",
            },
        },
    });

    /// <summary>A Scriban subscription with a partner, and the ids of the exchanges it ran on <paramref name="payloads"/>.</summary>
    private async Task<(int SubscriptionId, List<string> XchangeIds)> ScribanSubscription(string name, params string[] payloads)
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var xchangeService = scope.ServiceProvider.GetRequiredService<XchangeService>();

        var partner = new Partner($"{name} Partner") { AdapterProperties = new Dictionary<string, string> { ["account"] = "ACC-1" } };
        db.Set<Partner>().Add(partner);
        var document = new Document(null, $"{name} Doc", DocumentFormat.Json);
        db.Set<Document>().Add(document);
        await db.SaveChangesAsync();

        var subscription = new Subscription($"{name} Sub", document.Id, SubscriptionType.Internal, partner.Id)
        {
            Inactive = false,
            MapperId = "NativeJSONMapper",
        };
        subscription.SetDictionaries(new Dictionary<string, string>(),
            new Dictionary<string, string> { ["ScribanTemplate"] = Template },
            new Dictionary<string, string>(), new Dictionary<string, string>(), new Dictionary<string, string>());
        db.Set<Subscription>().Add(subscription);
        await db.SaveChangesAsync();
        fixture.App.Services.GetRequiredService<IInfolinkCache>().Revoke();

        var ids = new List<string>();
        foreach (var payload in payloads)
        {
            var xchange = await xchangeService.CreateXchange(subscription, new XchangeFile(payload));
            await db.SaveChangesAsync();
            await xchangeService.Process("MappingCheckTest", $"{{\"Id\":\"{xchange.Id}\"}}");
            ids.Add(xchange.Id);
        }
        return (subscription.Id, ids);
    }

    private async Task<MappingCheckResponse> CheckAsync(int subscriptionId, IEnumerable<string> ids, string rules)
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var handler = ActivatorUtilities.CreateInstance<Check>(scope.ServiceProvider);
        return await handler.Handle(new MappingCheckRequest
        {
            MappingRules = rules,
            SubscriptionId = subscriptionId,
            XchangeIds = ids.ToList(),
        });
    }

    /// <summary>
    /// 10 x 1.16 is exactly what the template sent; 42.75 x 1.16 is where its floating point slipped, and
    /// the check says so rather than calling the two the same.
    /// </summary>
    [Fact]
    public async Task Rules_that_reproduce_the_template_are_the_same_except_where_it_was_wrong()
    {
        var (subscriptionId, ids) = await ScribanSubscription("MC Same",
            """{ "order": { "id": "A1", "cod": "10" } }""",
            """{ "order": { "id": "A2", "cod": "42.75" } }""");

        var response = await CheckAsync(subscriptionId, ids, Rules());

        Assert.Null(response.Error);
        Assert.Equal(ids, response.Results.Select(r => r.XchangeId));
        Assert.Equal("same", response.Results[0].Outcome);
        Assert.Equal("different", response.Results[1].Outcome);
        var difference = Assert.Single(response.Results[1].Differences);
        Assert.Equal("codInclTax", difference.Target);
        Assert.Contains("49.589999999999996", difference.Reason);
        Assert.Contains("49.59", difference.Reason);
    }

    [Fact]
    public async Task Rules_that_write_something_else_are_reported_field_by_field()
    {
        var (subscriptionId, ids) = await ScribanSubscription("MC Different", """{ "order": { "id": "B1", "cod": "10" } }""");

        var result = Assert.Single((await CheckAsync(subscriptionId, ids, Rules(exactTax: false))).Results);

        Assert.Equal("different", result.Outcome);
        Assert.Equal("codInclTax", Assert.Single(result.Differences).Target);
        Assert.Contains("the exchange sent", result.Differences[0].Reason);
    }

    [Fact]
    public async Task Rules_that_fail_on_an_exchange_say_which()
    {
        var (subscriptionId, ids) = await ScribanSubscription("MC Fails", """{ "order": { "id": "C1", "cod": "N/A" } }""");

        var result = Assert.Single((await CheckAsync(subscriptionId, ids, Rules())).Results);

        Assert.Equal("rulesFailed", result.Outcome);
        Assert.Equal("codInclTax", Assert.Single(result.RuleErrors).Target);
    }

    [Fact]
    public async Task An_exchange_of_another_subscription_is_refused()
    {
        var (_, ids) = await ScribanSubscription("MC Other A", """{ "order": { "id": "D1", "cod": "1" } }""");
        var (otherSubscription, _) = await ScribanSubscription("MC Other B");

        await Assert.ThrowsAsync<SWValidationException>(() => CheckAsync(otherSubscription, ids, Rules()));
    }

    [Fact]
    public async Task A_viewer_cannot_check_rules_against_exchanges()
    {
        await using var scope = fixture.CreateScope();
        await scope.AsNewViewer($"mapping-check-{System.Guid.NewGuid():N}");
        var handler = ActivatorUtilities.CreateInstance<Check>(scope.ServiceProvider);

        await Assert.ThrowsAsync<SWUnauthorizedException>(() => handler.Handle(new MappingCheckRequest
        {
            MappingRules = "{}",
            SubscriptionId = 1,
            XchangeIds = ["x"],
        }));
    }
}
