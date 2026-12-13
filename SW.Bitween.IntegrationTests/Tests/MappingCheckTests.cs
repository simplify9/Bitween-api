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
    private Task<(int SubscriptionId, List<string> XchangeIds)> ScribanSubscription(string name, params string[] payloads) =>
        SubscriptionWith(name, "NativeJSONMapper", new() { ["ScribanTemplate"] = Template }, SubscriptionType.Internal,
            false, null, payloads);

    /// <param name="accountIsSecret">The partner's <c>account</c> declared secret, as the pipeline still sends it.</param>
    /// <param name="source">The original document each exchange was started from, for a Response subscription.</param>
    private async Task<(int SubscriptionId, List<string> XchangeIds)> SubscriptionWith(string name, string mapperId,
        Dictionary<string, string> mapperProperties, SubscriptionType type, bool accountIsSecret, XchangeSource source,
        params string[] payloads)
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var xchangeService = scope.ServiceProvider.GetRequiredService<XchangeService>();

        var partner = new Partner($"{name} Partner") { AdapterProperties = new Dictionary<string, string> { ["account"] = "ACC-1" } };
        if (accountIsSecret) partner.SecretProperties = ["account"];
        db.Set<Partner>().Add(partner);
        var document = new Document(null, $"{name} Doc", DocumentFormat.Json);
        db.Set<Document>().Add(document);
        await db.SaveChangesAsync();

        // A Response subscription runs as the partner of the delivery it answers, so it has none of its own.
        var subscription = (type == SubscriptionType.Response
            ? new Subscription($"{name} Sub", document.Id, type)
            : new Subscription($"{name} Sub", document.Id, type, partner.Id));
        subscription.Inactive = false;
        subscription.MapperId = mapperId;
        subscription.SetDictionaries(new Dictionary<string, string>(),
            mapperProperties,
            new Dictionary<string, string>(), new Dictionary<string, string>(), new Dictionary<string, string>());
        db.Set<Subscription>().Add(subscription);
        await db.SaveChangesAsync();
        fixture.App.Services.GetRequiredService<IInfolinkCache>().Revoke();

        var ids = new List<string>();
        foreach (var payload in payloads)
        {
            var xchange = await xchangeService.CreateXchange(subscription, new XchangeFile(payload), source: source);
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
    public async Task A_secret_the_exchange_sent_is_the_same_and_never_shown()
    {
        var (subscriptionId, ids) = await SubscriptionWith("MC Secret", "NativeJSONMapper", new() { ["ScribanTemplate"] = Template },
            SubscriptionType.Internal, true, null,
            """{ "order": { "id": "S1", "cod": "10" } }""");

        var same = Assert.Single((await CheckAsync(subscriptionId, ids, Rules())).Results);
        Assert.Equal("same", same.Outcome);

        // The input can hold the secret too, and the rules copy it as the template did.
        var (inInput, inputIds) = await SubscriptionWith("MC Secret In Input", "NativeJSONMapper", new() { ["ScribanTemplate"] = Template },
            SubscriptionType.Internal, true, null, """{ "order": { "id": "ref-ACC-1", "cod": "10" } }""");
        var copied = Assert.Single((await CheckAsync(inInput, inputIds, Rules())).Results);
        Assert.Equal("same", copied.Outcome);
        var suffixed = JsonConvert.SerializeObject(new
        {
            version = 1,
            fields = new object[]
            {
                new { target = new[] { "reference" }, from = new { kind = "path", path = "order.id" }, transform = new { fn = "concat", with = "-X" } },
            },
        });
        var changed = Assert.Single((await CheckAsync(inInput, inputIds, suffixed)).Results);
        Assert.Contains(changed.Differences, d => d.Target == "reference");
        Assert.DoesNotContain(changed.Differences, d => d.Reason.Contains("ACC-1"));

        // Written elsewhere, so the difference names the field without quoting the secret.
        var moved = JsonConvert.SerializeObject(new
        {
            version = 1,
            fields = new object[] { new { target = new[] { "reference" }, from = new { kind = "partner", key = "account" } } },
        });
        var different = Assert.Single((await CheckAsync(subscriptionId, ids, moved)).Results);
        Assert.Equal("different", different.Outcome);
        Assert.DoesNotContain(different.Differences, d => d.Reason.Contains("ACC-1"));
    }

    [Fact]
    public async Task A_number_written_into_xml_is_the_same_as_the_text_sent()
    {
        string XmlRules(string type) => JsonConvert.SerializeObject(new
        {
            version = 1,
            targetFormat = "xml",
            fields = new object[] { new { target = new[] { "R", "Qty" }, from = new { kind = "path", path = "order.qty" }, type } },
        });
        // Sent as text, as everything in XML is.
        var (subscriptionId, ids) = await SubscriptionWith("MC Xml", "NativeMapper", new() { ["MappingRules"] = XmlRules("string") },
            SubscriptionType.Internal, false, null, """{ "order": { "qty": "2" } }""");

        var result = Assert.Single((await CheckAsync(subscriptionId, ids, XmlRules("number"))).Results);

        Assert.True(result.Outcome == "same", $"{result.Outcome}: {result.Error}");
    }

    [Fact]
    public async Task A_source_path_only_the_new_rules_read_is_read_from_the_original()
    {
        var (_, originals) = await ScribanSubscription("MC Original", """{ "order": { "id": "O1", "cod": "1" } }""");
        // Kept nothing: the saved mapping read no source path when the exchange was created.
        var (subscriptionId, ids) = await SubscriptionWith("MC Response", "NativeJSONMapper",
            new() { ["ScribanTemplate"] = """{ "reference": null }""" }, SubscriptionType.Response, false, new XchangeSource(originals[0], new Dictionary<string, string>()), "{}");
        var (goneId, gone) = await SubscriptionWith("MC Gone", "NativeJSONMapper",
            new() { ["ScribanTemplate"] = """{ "reference": null }""" }, SubscriptionType.Response, false, new XchangeSource("no-such-exchange", new Dictionary<string, string>()), "{}");
        var rules = JsonConvert.SerializeObject(new
        {
            version = 1,
            fields = new object[] { new { target = new[] { "reference" }, from = new { kind = "source", path = "order.id" } } },
        });

        var read = Assert.Single((await CheckAsync(subscriptionId, ids, rules)).Results);
        Assert.Equal("different", read.Outcome);
        Assert.Contains("O1", Assert.Single(read.Differences).Reason);

        var unreadable = Assert.Single((await CheckAsync(goneId, gone, rules)).Results);
        Assert.Equal("unavailable", unreadable.Outcome);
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
