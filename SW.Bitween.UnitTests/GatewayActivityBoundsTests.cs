using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.VisualStudio.TestTools.UnitTesting;

namespace SW.Bitween.UnitTests;

/// <summary>
/// The calls turned away are counted by gateway name, and some of those names are only what the
/// caller wrote in the address. However many names are made up, what a node keeps stays bounded.
/// </summary>
[TestClass]
public class GatewayActivityBoundsTests
{
    static GatewayActivity New() => new(null, null);

    [TestMethod]
    public void Made_up_names_past_the_limit_are_counted_together()
    {
        var activity = New();

        for (var i = 0; i < GatewayActivity.MaxUnverifiedNames + 500; i++)
            activity.Refused($"made-up-{i}", "unknown-gateway", 404, "10.0.0.1", known: false);

        Assert.AreEqual(1L, activity.RefusalsOf("made-up-0").Counts["unknown-gateway"]);
        Assert.AreEqual(0, activity.RefusalsOf($"made-up-{GatewayActivity.MaxUnverifiedNames + 1}").Counts.Count);
        Assert.AreEqual(500L, activity.RefusalsOf(GatewayActivity.OtherGateways).Counts["unknown-gateway"]);
    }

    [TestMethod]
    public void A_name_already_counted_keeps_its_own_count_once_the_limit_is_reached()
    {
        var activity = New();
        activity.Refused("orders", "rate-limited", 429, "10.0.0.1", known: false);

        for (var i = 0; i < GatewayActivity.MaxUnverifiedNames + 10; i++)
            activity.Refused($"made-up-{i}", "rate-limited", 429, "10.0.0.1", known: false);
        activity.Refused("Orders/", "rate-limited", 429, "10.0.0.1", known: false);

        Assert.AreEqual(2L, activity.RefusalsOf("orders").Counts["rate-limited"]);
    }

    [TestMethod]
    public async Task First_calls_for_a_name_at_the_same_moment_are_all_counted_under_it()
    {
        var activity = New();
        const int callers = 4, names = 500;
        using var together = new Barrier(callers);

        await Task.WhenAll(Enumerable.Range(0, callers).Select(_ => Task.Factory.StartNew(() =>
        {
            for (var i = 0; i < names; i++)
            {
                together.SignalAndWait();
                activity.Refused($"orders-{i}", "unknown-gateway", 404, "10.0.0.1", known: false);
            }
        }, TaskCreationOptions.LongRunning)));

        Assert.AreEqual(0, activity.RefusalsOf(GatewayActivity.OtherGateways).Counts.Count);
        Assert.AreEqual((long)callers, activity.RefusalsOf("orders-0").Counts["unknown-gateway"]);
    }

    [TestMethod]
    public void A_gateway_that_was_found_is_counted_by_name_whatever_came_before()
    {
        var activity = New();
        for (var i = 0; i < GatewayActivity.MaxUnverifiedNames + 10; i++)
            activity.Refused($"made-up-{i}", "unknown-gateway", 404, "10.0.0.1", known: false);

        activity.Refused("invoices", "not-authenticated", 401, "10.0.0.2");

        Assert.AreEqual(1L, activity.RefusalsOf("invoices").Counts["not-authenticated"]);
    }

    [TestMethod]
    public void A_name_longer_than_any_gateways_is_never_kept()
    {
        var activity = New();
        var name = new string('a', GatewayActivity.MaxNameLength + 1);

        activity.Refused(name, "unknown-gateway", 404, "10.0.0.1", known: false);

        Assert.AreEqual(0, activity.RefusalsOf(name).Counts.Count);
        Assert.AreEqual(GatewayActivity.OtherGateways, activity.RefusalsOf(GatewayActivity.OtherGateways).Recent.Single().Gateway);
    }
}
