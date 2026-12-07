using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using SW.Bitween.Domain;
using SW.Bitween.IntegrationTests.Adapters;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

[Collection("Bitween")]
public class ReceivingTests(BitweenFixture fixture)
{
    [Fact]
    public async Task Receiving_job_creates_one_xchange_per_received_file()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var job = scope.ServiceProvider.GetRequiredService<ReceivingJob>();
        var cache = fixture.App.Services.GetRequiredService<IInfolinkCache>();

        var document = new Document(null, "Receiving Test Doc", DocumentFormat.Json);
        db.Set<Document>().Add(document);
        await db.SaveChangesAsync();

        // NativeTestReceiver is matched by class name, which starts with "Native" (case-insensitive "native" prefix)
        var subscription = new Subscription("Receive Test", document.Id);
        subscription.ReceiverId = nameof(NativeTestReceiver);
        subscription.Inactive = false;
        db.Set<Subscription>().Add(subscription);
        await db.SaveChangesAsync();

        // Invalidate cache so XchangeService can find the newly created subscription
        cache.Revoke();

        await job.Execute(new ReceivingJobParams(subscription.Id, null));

        // NativeTestReceiver.ListFiles() returns 2 files → 2 Xchanges expected
        var count = await db.Set<Xchange>().CountAsync(x => x.SubscriptionId == subscription.Id);
        Assert.Equal(2, count);
    }

    [Fact]
    public async Task Receiving_job_records_one_attempt_with_the_exchanges_it_created()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var job = scope.ServiceProvider.GetRequiredService<ReceivingJob>();
        var cache = fixture.App.Services.GetRequiredService<IInfolinkCache>();

        var document = new Document(null, "Receiving Attempt Doc", DocumentFormat.Json);
        db.Set<Document>().Add(document);
        await db.SaveChangesAsync();

        var subscription = new Subscription("Receive Attempt Test", document.Id);
        subscription.ReceiverId = nameof(NativeTestReceiver);
        subscription.Inactive = false;
        // SetSchedules() throws "Invalid schedule" with none configured - a real Receiving
        // subscription always has one, so give this test one too.
        subscription.SetSchedules(new[] { new Schedule(Recurrence.Hourly, TimeSpan.FromMinutes(30)) });
        db.Set<Subscription>().Add(subscription);
        await db.SaveChangesAsync();

        cache.Revoke();

        await job.Execute(new ReceivingJobParams(subscription.Id, null));

        var attempt = await db.Set<ReceiveAttempt>().SingleAsync(a => a.SubscriptionId == subscription.Id);
        Assert.Equal(ReceiveOutcome.Received, attempt.Outcome);
        Assert.Null(attempt.ErrorMessage);
        Assert.Equal(2, attempt.ExchangeIds.Length);

        var xchangeIds = await db.Set<Xchange>()
            .Where(x => x.SubscriptionId == subscription.Id)
            .Select(x => x.Id)
            .ToListAsync();
        Assert.Equal(xchangeIds.OrderBy(i => i), attempt.ExchangeIds.OrderBy(i => i));
    }

    [Fact]
    public async Task Receiving_job_records_a_failed_attempt_when_listing_files_throws()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var job = scope.ServiceProvider.GetRequiredService<ReceivingJob>();
        var cache = fixture.App.Services.GetRequiredService<IInfolinkCache>();

        var document = new Document(null, "Receiving Failure Doc", DocumentFormat.Json);
        db.Set<Document>().Add(document);
        await db.SaveChangesAsync();

        var subscription = new Subscription("Receive Failure Test", document.Id);
        subscription.ReceiverId = nameof(NativeFailingTestReceiver);
        subscription.Inactive = false;
        subscription.SetSchedules(new[] { new Schedule(Recurrence.Hourly, TimeSpan.FromMinutes(30)) });
        db.Set<Subscription>().Add(subscription);
        await db.SaveChangesAsync();

        cache.Revoke();

        await job.Execute(new ReceivingJobParams(subscription.Id, null));

        var attempt = await db.Set<ReceiveAttempt>().SingleAsync(a => a.SubscriptionId == subscription.Id);
        Assert.Equal(ReceiveOutcome.Failed, attempt.Outcome);
        Assert.Contains("Connection refused", attempt.ErrorMessage);
        Assert.Empty(attempt.ExchangeIds);
    }

    /// <summary>
    /// One file that can't be read used to end the run - and, left at the source, every run after
    /// it, so nothing behind it was ever received. Now it is left and reported, and the rest go through.
    /// </summary>
    [Fact]
    public async Task One_bad_file_is_left_and_reported_while_the_rest_are_received()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var job = scope.ServiceProvider.GetRequiredService<ReceivingJob>();

        var document = new Document(null, $"Partly failing {Guid.NewGuid():N}", DocumentFormat.Json);
        db.Set<Document>().Add(document);
        await db.SaveChangesAsync();
        var subscription = new Subscription($"Partly failing {Guid.NewGuid():N}", document.Id)
        {
            ReceiverId = nameof(NativePartlyFailingTestReceiver),
            Inactive = false,
        };
        subscription.SetSchedules(new[] { new Schedule(Recurrence.Hourly, TimeSpan.FromMinutes(30)) });
        db.Set<Subscription>().Add(subscription);
        await db.SaveChangesAsync();
        fixture.App.Services.GetRequiredService<IInfolinkCache>().Revoke();
        var finalizedBefore = NativePartlyFailingTestReceiver.Finalized;

        await job.Execute(new ReceivingJobParams(subscription.Id, null));

        Assert.Equal(2, await db.Set<Xchange>().CountAsync(x => x.SubscriptionId == subscription.Id));
        Assert.DoesNotContain("corrupt.json", NativePartlyFailingTestReceiver.Deleted);
        Assert.True(NativePartlyFailingTestReceiver.Finalized > finalizedBefore);

        var attempt = await db.Set<ReceiveAttempt>().SingleAsync(a => a.SubscriptionId == subscription.Id);
        Assert.Equal(ReceiveOutcome.Failed, attempt.Outcome);
        Assert.Contains("corrupt.json", attempt.ErrorMessage);
        Assert.Equal(2, attempt.ExchangeIds.Length);
    }

    [Fact]
    public async Task Receiving_job_records_no_new_data_when_nothing_is_found()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var job = scope.ServiceProvider.GetRequiredService<ReceivingJob>();
        var cache = fixture.App.Services.GetRequiredService<IInfolinkCache>();

        var document = new Document(null, "Receiving Empty Doc", DocumentFormat.Json);
        db.Set<Document>().Add(document);
        await db.SaveChangesAsync();

        var subscription = new Subscription("Receive Empty Test", document.Id);
        subscription.ReceiverId = nameof(NativeEmptyTestReceiver);
        subscription.Inactive = false;
        subscription.SetSchedules(new[] { new Schedule(Recurrence.Hourly, TimeSpan.FromMinutes(30)) });
        db.Set<Subscription>().Add(subscription);
        await db.SaveChangesAsync();

        cache.Revoke();

        await job.Execute(new ReceivingJobParams(subscription.Id, null));

        var attempt = await db.Set<ReceiveAttempt>().SingleAsync(a => a.SubscriptionId == subscription.Id);
        Assert.Equal(ReceiveOutcome.NoNewData, attempt.Outcome);
        Assert.Null(attempt.ErrorMessage);
        Assert.Empty(attempt.ExchangeIds);
    }

    /// <summary>
    /// A scheduled job can run as a partner, as the subscription behind an API gateway does: what it
    /// receives is that partner's exchange, mapped with that partner's properties. Creating one used
    /// to accept the partner and drop it, so the job ran as nobody and every partner rule read nothing.
    /// </summary>
    [Fact]
    public async Task A_receiver_created_with_a_partner_keeps_it_and_its_exchanges_are_mapped_as_that_partner()
    {
        int partnerId, subscriptionId;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var document = new Document(null, $"Receiving as partner {Guid.NewGuid():N}", DocumentFormat.Json);
            var partner = new Partner($"Receiving partner {Guid.NewGuid():N}")
            {
                AdapterProperties = new Dictionary<string, string> { ["entityId"] = "E-42" },
            };
            db.AddRange(document, partner);
            await db.SaveChangesAsync();
            partnerId = partner.Id;

            var rules = JsonConvert.SerializeObject(new
            {
                version = 1,
                fields = new object[]
                {
                    new { target = new[] { "fileId" }, from = new { kind = "Path", path = "fileId" } },
                    new { target = new[] { "entityId" }, from = new { kind = "Partner", key = "entityId" } },
                },
            });

            scope.Superuser();
            subscriptionId = (int)await ActivatorUtilities.CreateInstance<Resources.Subscriptions.Create>(scope.ServiceProvider)
                .Handle(new SubscriptionCreate
                {
                    Name = $"Receiving as partner {Guid.NewGuid():N}",
                    Type = SubscriptionType.Receiving,
                    DocumentId = document.Id,
                    PartnerId = partner.Id,
                    Inactive = false,
                    Schedules = [new ScheduleView { Recurrence = Recurrence.Hourly, Minutes = 30 }],
                    ReceiverId = nameof(NativeTestReceiver),
                    MapperId = nameof(SW.Bitween.NativeAdapters.Mapper.NativeMapper),
                    MapperProperties = [new KeyAndValue { Key = "MappingRules", Value = rules }],
                });
        }

        // Read back as the API answers it, which is what `bitween apply` compares its file with.
        await using (var scope = fixture.CreateScope())
        {
            scope.Superuser();
            var read = (SubscriptionGet)await ActivatorUtilities
                .CreateInstance<Resources.Subscriptions.Get>(scope.ServiceProvider).Handle(subscriptionId);
            Assert.Equal(partnerId, read.PartnerId);
        }

        fixture.App.Services.GetRequiredService<IInfolinkCache>().Revoke();
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var xchangeService = scope.ServiceProvider.GetRequiredService<XchangeService>();

            await scope.ServiceProvider.GetRequiredService<ReceivingJob>()
                .Execute(new ReceivingJobParams(subscriptionId, null));

            var received = await db.Set<Xchange>().AsNoTracking()
                .Where(x => x.SubscriptionId == subscriptionId).ToListAsync();
            Assert.Equal(2, received.Count);
            Assert.All(received, x => Assert.Equal(partnerId, x.PartnerId));

            var xchange = received.First();
            await xchangeService.Process("ReceivingAsPartnerTest", $"{{\"Id\":\"{xchange.Id}\"}}");

            var result = await db.Set<XchangeResult>().AsNoTracking().SingleAsync(r => r.Id == xchange.Id);
            Assert.True(result.Success, result.Exception);
            var output = JObject.Parse(await xchangeService.GetFile(xchange.Id, XchangeFileType.Output));
            Assert.StartsWith("test-file-", output["fileId"]?.ToString());
            Assert.Equal("E-42", output["entityId"]?.ToString());
        }
    }

    [Fact]
    public async Task Receiving_job_does_nothing_for_inactive_subscription()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var job = scope.ServiceProvider.GetRequiredService<ReceivingJob>();

        var document = new Document(null, "Inactive Receiving Doc", DocumentFormat.Json);
        db.Set<Document>().Add(document);
        await db.SaveChangesAsync();

        var subscription = new Subscription("Inactive Receiver", document.Id);
        subscription.ReceiverId = nameof(NativeTestReceiver);
        // Inactive = true by default - job should skip it
        db.Set<Subscription>().Add(subscription);
        await db.SaveChangesAsync();

        await job.Execute(new ReceivingJobParams(subscription.Id, null));

        var count = await db.Set<Xchange>().CountAsync(x => x.SubscriptionId == subscription.Id);
        Assert.Equal(0, count);
    }
}
