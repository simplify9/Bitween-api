using System.Collections.Generic;
using System.Linq;
using Microsoft.EntityFrameworkCore;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using SW.Bitween.Domain;
using SW.Bitween.Model;

namespace SW.Bitween.UnitTests;

/// <summary>
/// Retry rules hold abstract types (matchers, delays), so each database's model has to store them with
/// their type. SQL Server and MySQL didn't, and refused every retry policy. No database is touched.
/// </summary>
[TestClass]
public class RetryRulesStorageTests
{
    static DbContext Build(string database) => database switch
    {
        "PgSql" => MigrationDriftTests.BuildPgSql(),
        "MsSql" => MigrationDriftTests.BuildMsSql(),
        _ => MigrationDriftTests.BuildMySql()
    };

    static List<RetryGroup> Groups() =>
    [
        Group(new RegexMatcher { Pattern = "." }, new ExponentialDelayStrategy { InitialDelayMs = 120000, Multiplier = 2, MaxDelayMs = 3600000 }),
        Group(new ContainsMatcher { Value = "timeout" }, new FixedDelayStrategy { DelayMs = 5000 })
    ];

    static RetryGroup Group(Matcher matcher, DelayStrategy delay) => new()
    {
        Name = "Any failed send", Enabled = true, AppliesTo = [XchangeResultType.Error], Matchers = [matcher],
        Action = RetryAction.Allow, Budget = new RetryBudget { MaxAttemptsPerError = 100, DelayStrategy = delay }
    };

    [TestMethod]
    [DataRow("PgSql")]
    [DataRow("MsSql")]
    [DataRow("MySql")]
    public void A_retry_policy_is_stored_with_its_rules(string database)
    {
        using var db = Build(database);
        db.Add(new RetryPolicy { Name = "Send again", Groups = Groups() });   // takes a copy of the rules

        AssertKept(Stored<RetryPolicy, List<RetryGroup>>(db, nameof(RetryPolicy.Groups), Groups()));
    }

    [TestMethod]
    [DataRow("PgSql")]
    [DataRow("MsSql")]
    [DataRow("MySql")]
    public void A_subscriptions_own_retry_rules_are_stored(string database)
    {
        using var db = Build(database);

        AssertKept(Stored<Subscription, CustomRetryPolicy>(db, nameof(Subscription.CustomRetryPolicy),
            new CustomRetryPolicy { Groups = Groups() }).Groups);
    }

    /// <summary>A value as it comes back from the column, and as the change tracker copies it.</summary>
    static TValue Stored<TEntity, TValue>(DbContext db, string name, TValue value)
    {
        var property = db.Model.FindEntityType(typeof(TEntity))!.FindProperty(name)!;
        var converter = property.GetValueConverter()!;
        var copy = property.GetValueComparer().Snapshot(value);
        return (TValue)converter.ConvertFromProvider(converter.ConvertToProvider(copy));
    }

    static void AssertKept(List<RetryGroup> groups)
    {
        Assert.AreEqual(".", ((RegexMatcher)groups[0].Matchers.Single()).Pattern);
        Assert.AreEqual(3600000, ((ExponentialDelayStrategy)groups[0].Budget.DelayStrategy).MaxDelayMs);
        Assert.AreEqual("timeout", ((ContainsMatcher)groups[1].Matchers.Single()).Value);
        Assert.AreEqual(5000, ((FixedDelayStrategy)groups[1].Budget.DelayStrategy).DelayMs);
    }
}
