using System;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SW.Bitween.Domain;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>
/// Unpausing releases what was held while the subscription was paused. It is released in batches,
/// so a long pause can't load the whole backlog - payloads and all - into memory at once.
/// </summary>
[Collection("Bitween")]
public class UnpauseTests(BitweenFixture fixture)
{
    [Fact]
    public async Task A_backlog_bigger_than_a_batch_is_released_in_full()
    {
        const int held = 120;
        int subscriptionId;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var document = new Document(null, $"Unpause {Guid.NewGuid():N}", DocumentFormat.Json);
            db.Add(document);
            await db.SaveChangesAsync();

            var subscription = new Subscription($"Unpause {Guid.NewGuid():N}", document.Id) { Inactive = false };
            db.Add(subscription);
            await db.SaveChangesAsync();
            subscriptionId = subscription.Id;

            for (var i = 0; i < held; i++)
                db.Add(new OnHoldXchange(subscription, $"{{\"n\":{i}}}"));
            await db.SaveChangesAsync();
        }

        await using (var scope = fixture.CreateScope())
        {
            scope.ServiceProvider.GetRequiredService<IInfolinkCache>().Revoke();
            await scope.ServiceProvider.GetRequiredService<XchangeService>()
                .Process(new SubscriptionUnpausedEvent { Id = subscriptionId });
        }

        await using var check = fixture.CreateScope();
        var checkDb = check.ServiceProvider.GetRequiredService<BitweenDbContext>();
        Assert.False(await checkDb.Set<OnHoldXchange>().AnyAsync(x => x.SubscriptionId == subscriptionId));
        Assert.Equal(held, await checkDb.Set<Xchange>().CountAsync(x => x.SubscriptionId == subscriptionId));
    }

    /// <summary>
    /// The message that a subscription was resumed can arrive before this node has dropped its cached,
    /// still paused copy.
    /// </summary>
    [Fact]
    public async Task What_was_held_is_released_though_the_cached_copy_is_still_paused()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var cache = scope.ServiceProvider.GetRequiredService<IInfolinkCache>();
        var document = new Document(null, $"Unpause {Guid.NewGuid():N}", DocumentFormat.Json);
        db.Add(document);
        await db.SaveChangesAsync();
        var subscription = new Subscription($"Unpause {Guid.NewGuid():N}", document.Id) { Inactive = false };
        subscription.Pause();
        db.Add(subscription);
        await db.SaveChangesAsync();
        db.Add(new OnHoldXchange(subscription, "{}"));
        await db.SaveChangesAsync();
        cache.Revoke();
        Assert.NotNull((await cache.SubscriptionByIdAsync(subscription.Id)).PausedOn);

        await db.Set<Subscription>().Where(s => s.Id == subscription.Id)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.PausedOn, (DateTime?)null));
        await scope.ServiceProvider.GetRequiredService<XchangeService>()
            .Process(new SubscriptionUnpausedEvent { Id = subscription.Id });

        Assert.False(await db.Set<OnHoldXchange>().AnyAsync(x => x.SubscriptionId == subscription.Id));
        Assert.Equal(1, await db.Set<Xchange>().CountAsync(x => x.SubscriptionId == subscription.Id));
    }
}
