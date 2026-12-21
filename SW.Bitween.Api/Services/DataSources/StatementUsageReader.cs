using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Domain.DataSources;
using SW.Bitween.Model;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace SW.Bitween.Services.DataSources;

/// <summary>
/// Which subscriptions name which statements.
///
/// Answering it needs a scan rather than a join, because a subscription names a statement inside
/// its adapter properties - a JSON column - and those are not queryable in a way that is the same
/// on PostgreSQL, MySQL and SQL Server. The scan is bounded by the subscriptions bound to ONE data
/// source, which is a small number by construction, and it happens on a screen rather than in the
/// message path.
///
/// It exists because "is anything still using this?" is the question that decides whether a
/// statement can be deleted, and without an answer nobody ever deletes anything.
/// </summary>
public class StatementUsageReader(BitweenDbContext dbContext)
{
    /// <summary>
    /// The adapter properties that name a statement, and what each means the statement is FOR.
    /// Must match what the adapter reads: a handler runs <c>Statement</c>, a receiver polls with
    /// <c>ReceiveStatement</c> and marks rows with <c>MarkProcessedStatement</c>.
    ///
    /// Missing one here does not fail loudly - it reports a statement that is in daily use as
    /// unused, which is exactly the licence to delete it that the usage count exists to withhold.
    /// </summary>
    static readonly (string Key, string Usage)[] StatementKeys =
    [
        ("Statement", null),
        ("ReceiveStatement", "polls with"),
        ("MarkProcessedStatement", "marks rows with"),
    ];

    /// <summary>The handler property that names a statement. Kept for callers that name it.</summary>
    public const string StatementKey = "Statement";
    public const string OperationKey = "Operation";

    /// <summary>
    /// Usage for every statement of one data source, keyed by statement name, case-insensitively -
    /// the adapter resolves names that way, so counting them any other way would report a statement
    /// as unused while a subscription happily runs it.
    /// </summary>
    public async Task<Dictionary<string, List<DataSourceStatementUsageEntry>>> ForDataSourceAsync(
        int dataSourceId)
    {
        var subscriptions = await dbContext.Set<Subscription>()
            .Where(s => s.DataSourceId == dataSourceId)
            .AsNoTracking()
            .ToListAsync();

        var usage = new Dictionary<string, List<DataSourceStatementUsageEntry>>(
            StringComparer.OrdinalIgnoreCase);

        foreach (var subscription in subscriptions)
        {
            Record(usage, subscription.Id, subscription.Name, subscription.Inactive, "Handler", subscription.HandlerProperties);
            Record(usage, subscription.Id, subscription.Name, subscription.Inactive, "Mapper", subscription.MapperProperties);
        }

        // A receiver is a scheduled job's. Recorded under the job, which kept its subscription's id.
        foreach (var job in await dbContext.Set<Domain.ScheduledJobs.ScheduledJob>()
                     .Where(j => j.DataSourceId == dataSourceId).AsNoTracking().ToListAsync())
            Record(usage, job.Id, job.Name, job.Inactive, "Receiver", job.ReceiverProperties);

        return usage;
    }

    static void Record(Dictionary<string, List<DataSourceStatementUsageEntry>> usage,
        int id, string ownerName, bool inactive, string role, IReadOnlyDictionary<string, string> properties)
    {
        if (properties == null) return;

        // One slot can name two statements - a receiver polls with one and marks rows with
        // another - so each is recorded separately, and the operation says which job it does.
        foreach (var (key, usageVerb) in StatementKeys)
        {
            var name = Value(properties, key);
            if (string.IsNullOrWhiteSpace(name)) continue;

            if (!usage.TryGetValue(name, out var entries))
                usage[name] = entries = new List<DataSourceStatementUsageEntry>();

            entries.Add(new DataSourceStatementUsageEntry
            {
                SubscriptionId = id,
                SubscriptionName = ownerName,
                Role = role,
                Operation = usageVerb ?? Value(properties, OperationKey) ?? "query",
                Inactive = inactive
            });
        }
    }

    /// <summary>
    /// Case-insensitive, because adapter properties are matched that way when they are bound to an
    /// adapter's settings class, and an operator who typed "statement" should not silently get a
    /// usage count of zero on a statement that is in fact used.
    /// </summary>
    static string Value(IReadOnlyDictionary<string, string> properties, string key) =>
        properties.FirstOrDefault(p => string.Equals(p.Key, key, StringComparison.OrdinalIgnoreCase))
            .Value;
}
