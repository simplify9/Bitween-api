using System;

namespace SW.Bitween.Domain.Gateway;

/// <summary>Which kind of entry point a revision is of. Stored as a number; 0 is left unused.</summary>
public enum EntryPointKind : byte
{
    ApiGateway = 1,
    BusGateway = 2,
    ScheduledJob = 3,
}

/// <summary>
/// An entry point's configuration as one save left it - its own settings, its checks, its callers and
/// its routes, together - so a bad routing change can be compared and undone in one step.
/// </summary>
/// <remarks>
/// Like a subscription's revisions: a secret is the <c>__private__</c> sentinel, never its value, so
/// restoring keeps the secrets the entry point has now; running state isn't kept. No foreign key, since
/// it can be of three tables; capped per entry point as revisions are recorded.
/// </remarks>
public class EntryPointRevision
{
    private EntryPointRevision()
    {
    }

    public EntryPointRevision(EntryPointKind kind, int entryId, int number, string snapshot, string savedBy)
    {
        Kind = kind;
        EntryId = entryId;
        Number = number;
        Snapshot = snapshot;
        SavedBy = savedBy;
        SavedOn = DateTime.UtcNow;
    }

    public long Id { get; private set; }
    public EntryPointKind Kind { get; private set; }
    public int EntryId { get; private set; }

    /// <summary>1 for the first save recorded, counting up.</summary>
    public int Number { get; private set; }

    /// <summary><c>{ settings, callers, routes }</c> as camel-cased JSON in the API's own shapes.</summary>
    public string Snapshot { get; private set; }

    public string SavedBy { get; private set; }
    public DateTime SavedOn { get; private set; }
}
