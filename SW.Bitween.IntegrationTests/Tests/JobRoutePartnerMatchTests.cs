using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.IntegrationTests.Adapters;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>
/// A scheduled job's route that finds each item's partner by a value in it: one route for every
/// partner. The test receiver's items are shipments_0613.json, returns_0613.json and
/// invoice_0613.json, and each says its own name under "file".
/// </summary>
[Collection("Bitween")]
public class JobRoutePartnerMatchTests(BitweenFixture fixture)
{
    static readonly PartnerMatch ByFile = new() { PartnerProperty = "File", DocumentProperty = "file" };

    static async Task<int> NewDocument(BitweenDbContext db)
    {
        var document = new Document(null, $"Partner match {Guid.NewGuid():N}", DocumentFormat.Json);
        document.SetDictionaries(new Dictionary<string, string> { ["file"] = "$.file" });
        db.Add(document);
        await db.SaveChangesAsync();
        return document.Id;
    }

    /// <summary>Partners that have these files, and this test's own values, so that tests don't find each other's.</summary>
    static async Task<List<Partner>> Partners(BitweenDbContext db, string property, params string[] files)
    {
        var partners = files.Select(f => new Partner($"{f} {Guid.NewGuid():N}")
        {
            AdapterProperties = new Dictionary<string, string> { [property] = f, ["Folder"] = $"folder of {f}" },
        }).ToList();
        db.AddRange(partners);
        await db.SaveChangesAsync();
        return partners;
    }

    async Task<(Domain.ScheduledJobs.ScheduledJob Job, Subscription Subscription)> Job(BitweenDbContext db, string property,
        Dictionary<string, string> handler = null)
    {
        var (job, subscription) = await JobSetup.AddAsync(db, await NewDocument(db), nameof(NativeNamedTestReceiver));
        job.Routes.Single().PartnerMatch = new PartnerMatch { PartnerProperty = property, DocumentProperty = "FILE" };
        if (handler != null) subscription.SetDictionaries(handler, new Dictionary<string, string>(), new Dictionary<string, string>(), new Dictionary<string, string>());
        await db.SaveChangesAsync();
        fixture.App.Services.GetRequiredService<IInfolinkCache>().Revoke();
        return (job, subscription);
    }

    static string Unique() => $"File{Guid.NewGuid():N}";

    [Fact]
    public async Task Each_item_runs_as_the_partner_that_has_its_value_and_one_nobody_has_is_left()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var property = Unique();
        var partners = await Partners(db, property, "SHIPMENTS_0613.json", "returns_0613.json");
        var (job, subscription) = await Job(db, property, new Dictionary<string, string>
        {
            ["Folder"] = "{{partner.Folder}}", ["Files"] = $"{{{{partners.{property}}}}}",
        });
        NativeNamedTestReceiver.Deleted.Clear();

        await scope.ServiceProvider.GetRequiredService<ReceivingJob>().Execute(new ReceivingJobParams(job.Id, null));

        var exchanges = await db.Set<Xchange>().AsNoTracking().Where(x => x.SubscriptionId == subscription.Id).ToListAsync();
        Assert.Equal(2, exchanges.Count);
        foreach (var (name, partner) in new[] { ("shipments_0613.json", partners[0]), ("returns_0613.json", partners[1]) })
        {
            var exchange = exchanges.Single(x => x.InputName == name);
            Assert.Equal(partner.Id, exchange.PartnerId);
            Assert.Equal(partner.AdapterProperties["Folder"], exchange.HandlerProperties["Folder"]);
            // Every partner's, whichever this one runs as.
            Assert.Equal("[\"SHIPMENTS_0613.json\",\"returns_0613.json\"]", exchange.HandlerProperties["Files"]);
            Assert.Equal(partner.Id, await db.Set<Arrival>().Where(a => a.Id == exchange.ArrivalId).Select(a => a.PartnerId).SingleAsync());
        }

        var attempt = await db.Set<ReceiveAttempt>().AsNoTracking().SingleAsync(a => a.ScheduledJobId == job.Id);
        Assert.Equal(["invoice_0613.json"], attempt.Unrouted);
        Assert.False(NativeNamedTestReceiver.Deleted.ContainsKey("invoice_0613.json"));
    }

    [Fact]
    public async Task An_item_two_partners_match_is_left_and_the_others_still_go()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var property = Unique();
        var partners = await Partners(db, property, "shipments_0613.json", "shipments_0613.json", "returns_0613.json");
        var (job, subscription) = await Job(db, property);

        await scope.ServiceProvider.GetRequiredService<ReceivingJob>().Execute(new ReceivingJobParams(job.Id, null));

        Assert.Equal(partners[2].Id, Assert.Single(await db.Set<Xchange>().AsNoTracking()
            .Where(x => x.SubscriptionId == subscription.Id).ToListAsync()).PartnerId);
        var attempt = await db.Set<ReceiveAttempt>().AsNoTracking().SingleAsync(a => a.ScheduledJobId == job.Id);
        Assert.Equal(ReceiveOutcome.Failed, attempt.Outcome);
        Assert.Contains("shipments_0613.json", attempt.ErrorMessage);
        Assert.Contains($"{partners[0].Name}, {partners[1].Name}", attempt.ErrorMessage);
    }

    [Fact]
    public async Task What_it_doesnt_take_goes_to_the_fallback()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var property = Unique();
        await Partners(db, property, "shipments_0613.json");
        var (job, _) = await Job(db, property);
        var (_, rest) = await JobSetup.AddRouteAsync(db, job, fallback: true);
        fixture.App.Services.GetRequiredService<IInfolinkCache>().Revoke();

        await scope.ServiceProvider.GetRequiredService<ReceivingJob>().Execute(new ReceivingJobParams(job.Id, null));

        var others = await db.Set<Xchange>().AsNoTracking().Where(x => x.SubscriptionId == rest.Id).ToListAsync();
        Assert.Equal(["invoice_0613.json", "returns_0613.json"], others.Select(x => x.InputName).Order());
        Assert.All(others, x => Assert.Null(x.PartnerId));
    }

    [Fact]
    public async Task A_retry_that_resolves_again_takes_the_partners_corrected_value()
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var property = Unique();
        var partner = (await Partners(db, property, "shipments_0613.json"))[0];
        var (job, subscription) = await Job(db, property, new Dictionary<string, string>
        {
            ["Folder"] = "{{partner.Folder}}", ["Files"] = $"{{{{partners.{property}}}}}",
        });
        await scope.ServiceProvider.GetRequiredService<ReceivingJob>().Execute(new ReceivingJobParams(job.Id, null));
        var first = await db.Set<Xchange>().AsNoTracking().SingleAsync(x => x.SubscriptionId == subscription.Id);

        partner.AdapterProperties = new Dictionary<string, string>(partner.AdapterProperties) { ["Folder"] = "corrected" };
        db.Update(partner);
        await Partners(db, property, "one more");
        fixture.App.Services.GetRequiredService<IInfolinkCache>().Revoke();
        await scope.ServiceProvider.GetRequiredService<XchangeService>().CreateXchange(
            (await db.Set<Subscription>().FindAsync(subscription.Id))!, first, new XchangeFile("{\"file\":\"shipments_0613.json\"}", first.InputName), manualRetry: true);
        await db.SaveChangesAsync();

        var retry = await db.Set<Xchange>().AsNoTracking().SingleAsync(x => x.RetryFor == first.Id);
        Assert.Equal(partner.Id, retry.PartnerId);
        Assert.Equal("corrected", retry.HandlerProperties["Folder"]);
        Assert.Equal("[\"shipments_0613.json\",\"one more\"]", retry.HandlerProperties["Files"]);
    }

    [Fact]
    public async Task A_document_sent_by_hand_runs_as_the_partner_that_has_its_value()
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var property = Unique();
        var partner = (await Partners(db, property, "by hand"))[0];
        var (_, subscription) = await Job(db, property, new Dictionary<string, string> { ["Folder"] = "{{partner.Folder}}" });
        Task Send(string file) => ActivatorUtilities.CreateInstance<Resources.Xchanges.Create>(scope.ServiceProvider).Handle(new CreateXchange
        {
            Option = CreateXchangeOption.SubscriberId, SubscriberId = subscription.Id, Data = $"{{\"file\":\"{file}\"}}",
        });

        await Send("By Hand");
        var refused = await Assert.ThrowsAsync<SWValidationException>(() => Send("nobody's"));

        Assert.Contains(refused.Validations, v => v.Key == "PARTNER_NOT_FOUND");
        var exchange = Assert.Single(await db.Set<Xchange>().AsNoTracking().Where(x => x.SubscriptionId == subscription.Id).ToListAsync());
        Assert.Equal((partner.Id, "folder of by hand"), (exchange.PartnerId, exchange.HandlerProperties["Folder"]));
        Assert.Equal(partner.Id, await db.Set<Arrival>().Where(a => a.Id == exchange.ArrivalId).Select(a => a.PartnerId).SingleAsync());
    }

    [Fact]
    public async Task A_route_is_saved_read_and_restored_with_it()
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var (job, subscription) = await JobSetup.AddAsync(db, await NewDocument(db), nameof(NativeNamedTestReceiver));
        var update = ActivatorUtilities.CreateInstance<Resources.ScheduledJobs.UpdateRoute>(scope.ServiceProvider);
        ScheduledJobRouteUpdate Route(PartnerMatch match, int? partnerId = null, bool fallback = false) => new()
        {
            RouteId = job.Routes.Single().Id, SubscriptionId = subscription.Id, PartnerMatch = match, PartnerId = partnerId, Fallback = fallback,
        };

        await update.Handle(job.Id, Route(new PartnerMatch { PartnerProperty = " File ", DocumentProperty = " File " }));
        db.ChangeTracker.Clear();
        var read = (ScheduledJobRow)await ActivatorUtilities.CreateInstance<Resources.ScheduledJobs.Get>(scope.ServiceProvider).Handle(job.Id);
        Assert.Equal(("File", "File"), (read.Routes.Single().PartnerMatch!.PartnerProperty, read.Routes.Single().PartnerMatch!.DocumentProperty));
        var version = await db.Set<EntryPointRevision>().AsNoTracking().Where(r => r.EntryId == job.Id && r.Kind == EntryPointKind.ScheduledJob).OrderByDescending(r => r.Id).FirstAsync();
        Assert.Contains("partnerMatch", version.Snapshot, StringComparison.OrdinalIgnoreCase);

        // Nothing in it, or nothing at all, and it runs with no partner again.
        await update.Handle(job.Id, Route(new PartnerMatch()));
        db.ChangeTracker.Clear();
        Assert.Null((await db.Set<Route>().AsNoTracking().SingleAsync(r => r.ScheduledJobId == job.Id)).PartnerMatch);

        var partner = (await Partners(db, Unique(), "x"))[0];
        await Refused(Services.PartnerMatching.Incomplete, () => update.Handle(job.Id, Route(new PartnerMatch { PartnerProperty = "File" })));
        await Refused(Services.PartnerMatching.Incomplete, () => update.Handle(job.Id, Route(new PartnerMatch { DocumentProperty = "file" })));
        await Refused(Services.PartnerMatching.TwoWays, () => update.Handle(job.Id, Route(ByFile, partner.Id)));
        await Refused(Services.PartnerMatching.UnknownProperty,
            () => update.Handle(job.Id, Route(new PartnerMatch { PartnerProperty = "File", DocumentProperty = "vessel" })));
        await Refused(RouteFallbacks.HasCondition, () => update.Handle(job.Id, Route(ByFile, fallback: true)));
    }

    /// <summary>How a kit or a configuration file writes it: on the subscription that stands for the job.</summary>
    [Fact]
    public async Task A_scheduled_subscription_made_the_old_way_carries_it_to_its_route()
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var id = (int)await ActivatorUtilities.CreateInstance<Resources.Subscriptions.Create>(scope.ServiceProvider).Handle(new SubscriptionCreate
        {
            Name = $"From a kit {Guid.NewGuid():N}", Type = SubscriptionType.Receiving, DocumentId = await NewDocument(db),
            ReceiverId = nameof(NativeNamedTestReceiver), PartnerMatch = ByFile, Inactive = true,
            Schedules = [new ScheduleView { Recurrence = Recurrence.Hourly, Minutes = 5 }],
        });
        db.ChangeTracker.Clear();
        async Task<PartnerMatch> OnRoute() =>
            (await db.Set<Route>().AsNoTracking().SingleAsync(r => r.SubscriptionId == id)).PartnerMatch;
        Assert.Equal("File", (await OnRoute()).PartnerProperty);

        var get = ActivatorUtilities.CreateInstance<Resources.Subscriptions.Get>(scope.ServiceProvider);
        var update = ActivatorUtilities.CreateInstance<Resources.Subscriptions.Update>(scope.ServiceProvider);
        var read = (SubscriptionGet)await get.Handle(id);
        Assert.Equal("file", read.PartnerMatch!.DocumentProperty);

        // An older caller doesn't send it: kept.
        read.PartnerMatch = null;
        await update.Handle(id, read);
        db.ChangeTracker.Clear();
        Assert.Equal("File", (await OnRoute()).PartnerProperty);

        read.PartnerMatch = new PartnerMatch();
        await update.Handle(id, read);
        db.ChangeTracker.Clear();
        Assert.Null(await OnRoute());
    }

    /// <summary>A job made before this, for one partner, that a newer kit or file gives a match.</summary>
    [Fact]
    public async Task A_match_takes_the_place_of_the_partner_a_job_had()
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var partner = (await Partners(db, Unique(), "one")).Single();
        var id = (int)await ActivatorUtilities.CreateInstance<Resources.Subscriptions.Create>(scope.ServiceProvider).Handle(new SubscriptionCreate
        {
            Name = $"For one partner {Guid.NewGuid():N}", Type = SubscriptionType.Receiving, DocumentId = await NewDocument(db),
            ReceiverId = nameof(NativeNamedTestReceiver), PartnerId = partner.Id, Inactive = true,
            Schedules = [new ScheduleView { Recurrence = Recurrence.Hourly, Minutes = 5 }],
        });
        db.ChangeTracker.Clear();
        var read = (SubscriptionGet)await ActivatorUtilities.CreateInstance<Resources.Subscriptions.Get>(scope.ServiceProvider).Handle(id);
        var update = ActivatorUtilities.CreateInstance<Resources.Subscriptions.Update>(scope.ServiceProvider);

        read.PartnerMatch = ByFile;
        await Refused("PARTNER_AND_MATCH", () => update.Handle(id, read));
        db.ChangeTracker.Clear();

        read.PartnerId = null;
        await update.Handle(id, read);
        db.ChangeTracker.Clear();
        var route = await db.Set<Route>().AsNoTracking().SingleAsync(r => r.SubscriptionId == id);
        Assert.Null(route.PartnerId);
        Assert.Equal("File", route.PartnerMatch.PartnerProperty);

        // Read and saved as it is, as a screen does, it stays. Another partner beside the match is refused.
        read = (SubscriptionGet)await ActivatorUtilities.CreateInstance<Resources.Subscriptions.Get>(scope.ServiceProvider).Handle(id);
        await update.Handle(id, read);
        db.ChangeTracker.Clear();
        read.PartnerId = (await Partners(db, Unique(), "two")).Single().Id;
        await Refused("PARTNER_AND_MATCH", () => update.Handle(id, read));
    }

    [Fact]
    public async Task A_document_sent_by_hand_is_refused_when_routes_find_the_partner_by_different_values()
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var property = Unique();
        await Partners(db, property, "by hand");
        var (job, subscription) = await Job(db, property);
        var other = new Route
        {
            ScheduledJobId = job.Id, SubscriptionId = subscription.Id, Name = "Another",
            PartnerMatch = new PartnerMatch { PartnerProperty = property.ToUpperInvariant(), DocumentProperty = "file" },
        };
        db.Add(other);
        await db.SaveChangesAsync();
        Task Send() => ActivatorUtilities.CreateInstance<Resources.Xchanges.Create>(scope.ServiceProvider).Handle(new CreateXchange
        {
            Option = CreateXchangeOption.SubscriberId, SubscriberId = subscription.Id, Data = "{\"file\":\"by hand\"}",
        });

        // The same rule twice is one rule.
        await Send();
        other.PartnerMatch = new PartnerMatch { PartnerProperty = Unique(), DocumentProperty = "file" };
        await db.SaveChangesAsync();
        await Refused("SEVERAL_PARTNER_MATCHES", Send);
    }

    static async Task Refused(string code, Func<Task> save)
    {
        var refused = await Assert.ThrowsAsync<SWValidationException>(save);
        Assert.Contains(refused.Validations, v => v.Key == code);
    }
}
