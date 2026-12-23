using System;
using System.Collections.Generic;
using SW.Bitween.Domain.Gateway;
using SW.PrimitiveTypes;
using SW.EfCoreExtensions;
using SW.Bitween.Model;
using System.Linq;

namespace SW.Bitween.Domain.ScheduledJobs;

/// <summary>
/// A scheduled job: a receiver run on a schedule, and the routes what it picks up goes to. It used to
/// be a Receiving subscription carrying its receiver and schedule beside its own mapping and delivery,
/// so one job could only ever deliver one way. The job keeps the id that subscription had, so links,
/// run history, bookmarks and the scheduler's triggers all still find it; that subscription became
/// its first route.
/// </summary>
public class ScheduledJob : BaseEntity, IAudited, Gateway.IEntryChecks
{
    /// <summary>Whether the information type's schema is checked on what arrives here.</summary>
    public bool SchemaCheck { get; set; } = true;

    /// <summary>Rules everything arriving here must meet, besides the schema.</summary>
    public List<CheckRule> CheckRules { get; set; } = new();

    private ScheduledJob()
    {
        _Schedules = new HashSet<Schedule>();
        ReceiverProperties = new Dictionary<string, string>();
    }

    public ScheduledJob(string name, int documentId) : this()
    {
        Name = name;
        DocumentId = documentId;
        // Off until it has a receiver and a schedule, as a new Receiving subscription was.
        Inactive = true;
    }

    public string Name { get; set; }

    /// <summary>The information type every item it picks up is read as; its routes' subscriptions carry it too.</summary>
    public int DocumentId { get; set; }

    public string ReceiverId { get; set; }

    /// <summary>The published receiver version it is pinned to; null follows the current one.</summary>
    public string ReceiverVersion { get; set; }

    public string ReceiverRef => SW.Serverless.Contract.Catalog.AdapterCatalogPaths.Ref(ReceiverId, ReceiverVersion);
    public IReadOnlyDictionary<string, string> ReceiverProperties { get; private set; }

    /// <summary>The connection the receiver reads through, when it reads a data source.</summary>
    public int? DataSourceId { get; set; }

    /// <summary>Off: never scheduled. A job has no pause; Off is how it stops.</summary>
    public bool Inactive { get; set; }

    /// <summary>What happens to an item no route takes, and no fallback route either.</summary>
    public NoRouteAction WhenNoRoute { get; set; }

    readonly HashSet<Schedule> _Schedules;
    public IReadOnlyCollection<Schedule> Schedules => _Schedules;
    public DateTime? ReceiveOn { get; private set; }

    public bool IsRunning { get; set; }

    /// <summary>
    /// When the run that set <see cref="IsRunning"/> started. A process killed mid-run never clears
    /// the flag, so without a time the job stayed "running" - and never ran - for good.
    /// </summary>
    public DateTime? RunningSince { get; private set; }

    public int ConsecutiveFailures { get; private set; }
    public string LastException { get; private set; }

    public ICollection<Route> Routes { get; set; } = new List<Route>();

    public DateTime CreatedOn { get; set; }
    public string CreatedBy { get; set; }
    public DateTime? ModifiedOn { get; set; }
    public string ModifiedBy { get; set; }

    public void SetReceiverProperties(IReadOnlyDictionary<string, string> properties) =>
        ReceiverProperties = properties ?? new Dictionary<string, string>();

    /// <summary>Replaces the schedules when given, and moves the next run to what they say.</summary>
    public void SetSchedules(IEnumerable<Schedule> schedules = null)
    {
        if (schedules != null) _Schedules.Update(schedules);
        ReceiveOn = _Schedules.Next() ?? throw new BitweenException("Invalid schedule.");
    }

    /// <summary>No schedules at all: only a job that is off can have none.</summary>
    public void ClearSchedules()
    {
        if (!Inactive) throw new BitweenException("A job that is on needs a schedule.");
        _Schedules.Clear();
        ReceiveOn = null;
    }

    public void SetReceiveNow() => ReceiveOn = DateTime.UtcNow.AddMinutes(-1);

    /// <summary>Lets the next scheduled run start: for a flag left behind by a run that died.</summary>
    public void ClearRunning()
    {
        IsRunning = false;
        RunningSince = null;
    }

    public void SetHealth(string exception = null)
    {
        if (exception == null)
        {
            ConsecutiveFailures = 0;
            LastException = null;
            return;
        }

        ConsecutiveFailures += 1;
        LastException = exception;
    }
}
