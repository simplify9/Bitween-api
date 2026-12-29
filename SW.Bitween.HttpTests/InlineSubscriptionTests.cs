using System.Linq;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Xunit;

namespace SW.Bitween.HttpTests;

/// <summary>
/// A subscription made along with what runs it - a gateway's route, or a Then step of a subscription
/// made there - has a history from its first save, as one made on its own page does. It used to have
/// none until its first edit, so there was nothing to go back to.
/// </summary>
[Collection("Http")]
public class InlineSubscriptionTests(HttpFixture fixture)
{
    [Fact]
    public async Task A_subscription_made_with_a_route_and_the_one_its_step_makes_start_at_version_1()
    {
        using var admin = await fixture.AdminAsync();
        var documentId = await Api.CreateAsync(admin, "/api/documents", new { name = Api.Unique("Order"), documentFormat = "Json" });
        var gatewayId = await Api.CreateAsync(admin, "/api/busgateways", new { name = Api.Unique("Inline bus"), documentId, inactive = false });

        var routeId = (int)await Api.Json(await admin.PostAsJsonAsync($"/api/busgateways/{gatewayId}/addroute", new
        {
            newIntegration = new
            {
                name = Api.Unique("Made inline"),
                then = new[] { new { passOn = "Reply", newSubscription = new { name = Api.Unique("Next step"), documentId } } },
            },
        }));

        var gateway = await Api.Json(await admin.GetAsync($"/api/busgateways/{gatewayId}"));
        var made = (int)gateway["routes"]!.AsArray().Single(r => (int)r!["id"]! == routeId)!["subscriptionId"]!;
        var next = (int)(await Api.Json(await admin.GetAsync($"/api/subscriptions/{made}")))["then"]!.AsArray().Single()!["subscriptionId"]!;

        foreach (var id in new[] { made, next })
        {
            var versions = await Api.Json(await admin.GetAsync($"/api/subscriptions/history?subscriptionId={id}"));
            Assert.Equal(1, (int)versions.AsArray().Single()!["number"]!);
        }
    }
}
