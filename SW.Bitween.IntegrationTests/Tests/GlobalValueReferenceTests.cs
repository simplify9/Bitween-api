using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SW.Bitween.Domain;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>
/// Who uses a global value set. The subscription list withholds adapter properties, since they hold
/// credentials, so it says by name which value sets and partner properties each subscription
/// references - and deleting a set that something still references is refused.
/// </summary>
/// <remarks>
/// Before this the admin UI read the references out of the list's properties itself. Once those were
/// withheld it found none, and every value set read "Not referenced anywhere yet - safe to delete"
/// while dozens of subscriptions resolved their credentials from it.
/// </remarks>
[Collection("Bitween")]
public class GlobalValueReferenceTests(BitweenFixture fixture)
{
    [Fact]
    public async Task The_list_names_what_a_subscription_references_and_still_withholds_the_values()
    {
        var subscriptionId = await CreateSubscriptionAsync(
            handler: new() { ["Password"] = "{{globals.Spaces.secretKey}}", ["Url"] = "https://{{globals.spaces.host}}/up" },
            mapper: new() { ["Token"] = "{{GLOBALS.spaces.SECRETKEY}}" },
            receiver: new() { ["ApiKey"] = "{{partner.apiKey}}", ["Plain"] = "sk-live-9" });

        var row = await ListRowAsync(subscriptionId);

        var set = Assert.Single(row.References.Globals);
        Assert.Equal("Spaces", set.SetId, ignoreCase: true);
        // Two spellings of one key are one key, as the resolver reads them.
        Assert.Equal(new[] { "host", "secretKey" }, set.Keys.Order(StringComparer.OrdinalIgnoreCase), StringComparer.OrdinalIgnoreCase);
        Assert.Equal(new[] { "apiKey" }, row.References.PartnerProperties);

        // Names only: the values, the credential beside them included, still don't come back.
        Assert.Empty(row.HandlerProperties);
        Assert.Empty(row.MapperProperties);
        Assert.Empty(row.ReceiverProperties);
    }

    [Fact]
    public async Task A_subscription_that_references_nothing_lists_empty_references()
    {
        var subscriptionId = await CreateSubscriptionAsync(handler: new() { ["Url"] = "https://plain.example.test" });

        var row = await ListRowAsync(subscriptionId);

        Assert.Empty(row.References.Globals);
        Assert.Empty(row.References.PartnerProperties);
    }

    /// <summary>What a mapping's rule reads has no token, and still isn't safe to remove.</summary>
    [Fact]
    public async Task The_list_names_what_a_mapping_reads_by_rule()
    {
        var subscriptionId = await CreateSubscriptionAsync(mapper: new()
        {
            ["MappingRules"] = """{"version":1,"fields":[{"target":["Tax"],"from":{"kind":"partner","key":"Tax group"}},{"target":["Stock"],"from":{"kind":"global","setId":"rules","key":"Stock items"}}]}""",
        });

        var row = await ListRowAsync(subscriptionId);

        Assert.Equal(new[] { "Tax group" }, row.References.PartnerProperties);
        var set = Assert.Single(row.References.Globals);
        Assert.Equal(("rules", "Stock items"), (set.SetId, Assert.Single(set.Keys)));
    }

    /// <summary>A job that finds the partner by a value in the item runs as every partner that has one.</summary>
    [Fact]
    public async Task The_list_names_the_partners_a_job_finds_by_a_value()
    {
        var property = $"Vessel{Guid.NewGuid():N}";
        var subscriptionId = await CreateSubscriptionAsync(receiver: new() { ["Vessels"] = "{{partners.Code}}" });
        int[] having;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            Partner With(string value) => new($"P {Guid.NewGuid():N}") { AdapterProperties = new Dictionary<string, string> { [property] = value } };
            var partners = new[] { With("1"), With("2"), With(" ") };
            db.AddRange(partners);
            (await db.Set<Domain.Gateway.Route>().SingleAsync(r => r.SubscriptionId == subscriptionId)).PartnerMatch =
                new PartnerMatch { PartnerProperty = property, DocumentProperty = "vessel" };
            await db.SaveChangesAsync();
            having = [partners[0].Id, partners[1].Id];
        }

        var row = await ListRowAsync(subscriptionId);

        Assert.Equal(having, row.JobPartnerIds);
        Assert.Equal(new[] { "Code", property }, row.References.PartnerProperties.Order());
    }

    /// <summary>What a job reads from every partner is in use on each that has it, whichever partner the job runs as.</summary>
    [Fact]
    public async Task The_list_names_the_partners_a_value_is_read_from()
    {
        var key = $"Code{Guid.NewGuid():N}";
        var subscriptionId = await CreateSubscriptionAsync(receiver: new() { ["Codes"] = $"{{{{partners.{key}}}}}" });
        int[] read;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            Partner With(string value) => new($"P {Guid.NewGuid():N}") { AdapterProperties = new Dictionary<string, string> { [key] = value } };
            var secret = With("3");
            secret.SecretProperties = [key];
            var partners = new[] { With("1"), With("2"), With(" "), secret };
            db.AddRange(partners);
            await db.SaveChangesAsync();
            read = [partners[0].Id, partners[1].Id];
        }

        var row = await ListRowAsync(subscriptionId);

        Assert.Equal(read, row.ReadPartnerIds);
        Assert.Empty(row.JobPartnerIds);
    }

    [Fact]
    public async Task A_set_a_subscription_references_is_not_deleted()
    {
        var setId = await CreateSetAsync();
        var name = $"Uses the set {Guid.NewGuid():N}";
        // A different case from the set's id, as the resolver still finds it.
        await CreateSubscriptionAsync(name, receiver: new() { ["Password"] = $"{{{{globals.{setId.ToUpperInvariant()}.password}}}}" });

        var refused = await Assert.ThrowsAsync<SWValidationException>(() => DeleteSetAsync(setId));

        Assert.Contains(name, refused.Message);
        Assert.True(await SetExistsAsync(setId));
    }

    [Fact]
    public async Task A_set_a_notification_channel_references_is_not_deleted()
    {
        var setId = await CreateSetAsync();
        var channel = new NotificationChannel
        {
            Name = $"Ops mail {Guid.NewGuid():N}",
            HandlerId = "NativeSmtpHandler",
            HandlerProperties = new Dictionary<string, string> { ["Password"] = $"{{{{globals.{setId}.password}}}}" },
        };
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            db.Add(channel);
            await db.SaveChangesAsync();
        }

        var refused = await Assert.ThrowsAsync<SWValidationException>(() => DeleteSetAsync(setId));

        Assert.Contains(channel.Name, refused.Message);
        Assert.True(await SetExistsAsync(setId));
    }

    [Fact]
    public async Task A_set_nothing_references_is_deleted_even_when_another_set_is_in_use()
    {
        var unused = await CreateSetAsync();
        var used = await CreateSetAsync();
        await CreateSubscriptionAsync(handler: new() { ["Password"] = $"{{{{globals.{used}.password}}}}" });

        await DeleteSetAsync(unused);

        Assert.False(await SetExistsAsync(unused));
    }

    // ------------------------------------------------------------------- helpers

    private async Task<int> CreateSubscriptionAsync(string name = null,
        Dictionary<string, string> handler = null, Dictionary<string, string> mapper = null,
        Dictionary<string, string> receiver = null)
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();

        var doc = new Document(null, $"Reference Doc {Guid.NewGuid():N}", DocumentFormat.Json);
        db.Set<Document>().Add(doc);
        await db.SaveChangesAsync();

        var sub = new Subscription(name ?? $"Reference Sub {Guid.NewGuid():N}", doc.Id);
        sub.SetDictionaries(
            handler: handler ?? new Dictionary<string, string>(),
            mapper: mapper ?? new Dictionary<string, string>(),
            document: new Dictionary<string, string>(),
            validator: new Dictionary<string, string>());
        db.Set<Subscription>().Add(sub);
        // A receiver's settings are its scheduled job's, which this subscription is the first route of.
        var job = new Domain.ScheduledJobs.ScheduledJob(sub.Name, sub.DocumentId);
        job.SetReceiverProperties(receiver ?? new Dictionary<string, string>());
        job.Routes.Add(new Domain.Gateway.Route { Subscription = sub });
        db.Add(job);
        await db.SaveChangesAsync();
        return sub.Id;
    }

    private async Task<SubscriptionSearch> ListRowAsync(int subscriptionId)
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var handler = ActivatorUtilities.CreateInstance<Resources.Subscriptions.Search>(scope.ServiceProvider);
        var response = (SearchyResponse<SubscriptionSearch>)await handler.Handle(
            new SearchyRequest($"filter=Id:1:{subscriptionId}"));
        return Assert.Single(response.Result);
    }

    private async Task<string> CreateSetAsync()
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var handler = ActivatorUtilities.CreateInstance<Resources.GlobalAdapterValuesSets.Create>(scope.ServiceProvider);
        var id = $"set{Guid.NewGuid():N}";
        await handler.Handle(new GlobalAdapterValuesSetCreate
        {
            Id = id,
            Name = id,
            Values = new Dictionary<string, string> { ["password"] = "s3cret" },
            SecretProperties = ["password"]
        });
        return id;
    }

    private async Task DeleteSetAsync(string id)
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var handler = ActivatorUtilities.CreateInstance<Resources.GlobalAdapterValuesSets.Delete>(scope.ServiceProvider);
        await handler.Handle(id, new DeleteGlobalAdapterValuesSetModel());
    }

    private async Task<bool> SetExistsAsync(string id)
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        return await db.Set<GlobalAdapterValuesSet>().AsNoTracking().AnyAsync(s => s.Id == id);
    }
}
