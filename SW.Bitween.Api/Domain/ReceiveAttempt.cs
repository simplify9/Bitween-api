using System;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Domain;

/// <summary>
/// One execution of a scheduled job's receive step, or an aggregation's run, written by <c>ReceivingJob</c>
/// itself right where it already catches the receiver's own failures - kept independent of
/// Quartz's own run history and unaffected by how Quartz treats a thrown exception.
/// </summary>
public class ReceiveAttempt : BaseEntity
{
    /// <summary>An aggregation's run: the aggregation subscription. Null on a scheduled job's run.</summary>
    public int? SubscriptionId { get; set; }

    /// <summary>
    /// A scheduled job's run: the job, by the same number its Receiving subscription had before jobs
    /// were their own. Null on an aggregation's run.
    /// </summary>
    public int? ScheduledJobId { get; set; }
    public DateTime StartedOn { get; set; }
    public DateTime FinishedOn { get; set; }
    public ReceiveOutcome Outcome { get; set; }
    public string ErrorMessage { get; set; }
    public string[] ExchangeIds { get; set; } = Array.Empty<string>();

    /// <summary>The names of the items no route took, whatever the job then did with them.</summary>
    public string[] Unrouted { get; set; } = Array.Empty<string>();
}
