using System;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Accounts;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using SW.Bitween.Services;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>
/// A partner's person retries their own failed exchanges from the portal: only theirs, only failed,
/// only the latest attempt, and only with the permission to.
/// </summary>
[Collection("Bitween")]
public class PortalRetryTests(BitweenFixture fixture)
{
    private record World(int Mine, int Other, int Retrier, int Viewer, string MyFailed, string MyDelivered, string TheirFailed)
    {
        public int Subscription { get; init; }
    }

    private async Task<World> SetUpAsync()
    {
        await using var scope = fixture.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var xs = scope.ServiceProvider.GetRequiredService<XchangeService>();

        var doc = new Document(null, $"Portal retry {Guid.NewGuid():N}", DocumentFormat.Json);
        var mine = new Partner($"Retry mine {Guid.NewGuid():N}");
        var other = new Partner($"Retry other {Guid.NewGuid():N}");
        db.AddRange(doc, mine, other);
        await db.SaveChangesAsync();
        var sub = new Subscription($"Portal retry {Guid.NewGuid():N}", doc.Id) { Inactive = false };
        db.Add(sub);
        await db.SaveChangesAsync();

        async Task<string> Exchange(Partner partner, string exception)
        {
            var x = await xs.CreateXchange(sub, new XchangeFile("{}"), gatewayPartner: partner);
            await db.SaveChangesAsync();
            db.Add(new XchangeResult(x.Id, null, null, exception: exception));
            await db.SaveChangesAsync();
            return x.Id;
        }

        async Task<int> Person(params string[] permissions)
        {
            var role = new Role($"Retry role {Guid.NewGuid():N}", null, permissions, forPartners: true);
            db.Add(role);
            var account = new Account("Retrier", $"{Guid.NewGuid():N}@test.local", "hash", AccountRole.Viewer, mine.Id);
            db.Add(account);
            await db.SaveChangesAsync();
            db.Add(new AccountRoleLink(account.Id, role.Id));
            await db.SaveChangesAsync();
            return account.Id;
        }

        return new World(mine.Id, other.Id,
            await Person(Permissions.Portal.ExchangesView, Permissions.Portal.ExchangesOperate),
            await Person(Permissions.Portal.ExchangesView),
            await Exchange(mine, "boom"), await Exchange(mine, null), await Exchange(other, "boom")) { Subscription = sub.Id };
    }

    private async Task<object> RetryAs(int person, string xchangeId)
    {
        await using var scope = fixture.CreateScope();
        scope.As(person);
        return await ActivatorUtilities.CreateInstance<Resources.Portal.Retry>(scope.ServiceProvider)
            .Handle(new PortalRetry { XchangeId = xchangeId });
    }

    private async Task<XchangeBulkRetryPlan> BulkRetryAs(int person, XchangeBulkRetry request)
    {
        await using var scope = fixture.CreateScope();
        scope.As(person);
        return (XchangeBulkRetryPlan)await ActivatorUtilities.CreateInstance<Resources.Portal.PortalBulkRetry>(scope.ServiceProvider)
            .Handle(request);
    }

    private async Task<bool> HasRetry(string xchangeId)
    {
        await using var scope = fixture.CreateScope();
        return await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Xchange>().AnyAsync(x => x.RetryFor == xchangeId);
    }

    [Fact]
    public async Task Bulk_retries_their_failed_exchanges_only_whether_picked_or_matched()
    {
        var picked = await SetUpAsync();
        var plan = await BulkRetryAs(picked.Retrier,
            new XchangeBulkRetry { Ids = [picked.MyFailed, picked.MyDelivered, picked.TheirFailed] });
        Assert.Equal(2, plan.Selected);
        Assert.Equal(1, plan.WillRetry);
        Assert.True(await HasRetry(picked.MyFailed));
        Assert.False(await HasRetry(picked.TheirFailed));

        // Everything a filter matches is theirs only, even naming the other partner.
        var matched = await SetUpAsync();
        plan = await BulkRetryAs(matched.Retrier, new XchangeBulkRetry
        {
            Filter = $"filter=SubscriptionId:1:{matched.Subscription}&filter=PartnerId:1:{matched.Other}"
        });
        Assert.Equal(0, plan.WillRetry);
        plan = await BulkRetryAs(matched.Retrier, new XchangeBulkRetry { Filter = $"filter=SubscriptionId:1:{matched.Subscription}" });
        Assert.Equal(1, plan.WillRetry);
        Assert.True(await HasRetry(matched.MyFailed));
        Assert.False(await HasRetry(matched.TheirFailed));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Bulk_retry_refuses_a_filter_on_what_they_may_not_read(bool asList)
    {
        var w = await SetUpAsync();
        var refused = await Assert.ThrowsAsync<SWValidationException>(() => BulkRetryAs(w.Retrier, new XchangeBulkRetry
        {
            Filters = asList ? ["ErrorContains:4:boom"] : null,
            Filter = asList ? null : "filter=ErrorContains:4:boom"
        }));
        Assert.Contains("FILTER_NOT_ALLOWED", refused.Validations.Select(v => v.Key));
        Assert.False(await HasRetry(w.MyFailed));
    }

    [Fact]
    public async Task Bulk_retry_needs_the_right_to_retry()
    {
        var w = await SetUpAsync();
        await Assert.ThrowsAsync<SWUnauthorizedException>(() => BulkRetryAs(w.Viewer, new XchangeBulkRetry { Ids = [w.MyFailed] }));
    }

    [Fact]
    public async Task Retries_their_failed_exchange_once_with_their_partner_kept()
    {
        var w = await SetUpAsync();
        var retried = (PortalRetried)await RetryAs(w.Retrier, w.MyFailed);

        await using (var scope = fixture.CreateScope())
        {
            var retry = await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Xchange>().AsNoTracking()
                .SingleAsync(x => x.Id == retried.XchangeId);
            Assert.Equal(w.MyFailed, retry.RetryFor);
            Assert.Equal(w.Mine, retry.PartnerId);
        }

        // Only the latest attempt is retried again.
        await Assert.ThrowsAsync<SWValidationException>(() => RetryAs(w.Retrier, w.MyFailed));
    }

    [Fact]
    public async Task Refuses_one_delivered_someone_elses_or_without_the_permission()
    {
        var w = await SetUpAsync();
        await Assert.ThrowsAsync<SWValidationException>(() => RetryAs(w.Retrier, w.MyDelivered));
        await Assert.ThrowsAsync<SWNotFoundException>(() => RetryAs(w.Retrier, w.TheirFailed));
        await Assert.ThrowsAsync<SWUnauthorizedException>(() => RetryAs(w.Viewer, w.MyFailed));
    }
}
