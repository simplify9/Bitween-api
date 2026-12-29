using System;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.Extensions.DependencyInjection;
using SW.Bitween.Domain;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>How the subscriptions list asks for the paused ones: a date no pause is older than.</summary>
[Collection("Bitween")]
public class PausedFilterTests(BitweenFixture fixture)
{
    [Fact]
    public async Task The_list_can_be_narrowed_to_what_is_paused()
    {
        var run = Guid.NewGuid().ToString("N")[..8];
        int paused;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var document = new Document(null, $"Paused filter {run}", DocumentFormat.Json);
            db.Add(document);
            await db.SaveChangesAsync();
            var held = new Subscription($"Paused {run}", document.Id, SubscriptionType.GatewayApiCall);
            held.Pause();
            db.AddRange(held, new Subscription($"Running {run}", document.Id, SubscriptionType.GatewayApiCall));
            await db.SaveChangesAsync();
            paused = held.Id;
        }

        await using (var scope = fixture.CreateScope())
        {
            scope.Superuser();
            var search = ActivatorUtilities.CreateInstance<Resources.Subscriptions.Search>(scope.ServiceProvider);
            var found = (SearchyResponse<SubscriptionSearch>)await search.Handle(
                new SearchyRequest($"filter=PausedOn:6:1900-01-01T00:00:00Z&filter=Name:4:{run}") { PageSize = 50 });
            Assert.Equal(new[] { paused }, found.Result.Select(r => r.Id));
        }
    }
}
