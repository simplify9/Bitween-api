using System;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Domain;

/// <summary>
/// One thing that came into Bitween: an API gateway call, a message from the bus or a broker, an
/// item a scheduled job picked up, a call to the partner endpoint, or an exchange created by hand.
/// Every exchange it led to carries its id in <see cref="Xchange.ArrivalId"/>: its deliveries, their
/// retries and the response exchanges after them.
/// </summary>
/// <remarks>
/// <para>
/// Small on purpose: no files, no result. The input is the input of the exchanges that carry it.
/// </para>
/// <para>
/// It has no status of its own. Its status is the worst of the latest attempt of each of its
/// exchanges, worked out when it is read (see <c>ArrivalStatuses</c>), so two deliveries finishing
/// at the same moment can never leave it wrong.
/// </para>
/// </remarks>
public class Arrival : BaseEntity<string>
{
    private Arrival()
    {
    }

    public Arrival(ArrivalKind kind, int? entryId, int documentId, int? partnerId, XchangeFile file,
        string correlationId = null)
    {
        Id = Guid.NewGuid().ToString("N");
        Kind = kind;
        EntryId = entryId;
        DocumentId = documentId;
        PartnerId = partnerId;
        ReceivedOn = DateTime.UtcNow;
        InputName = file?.Filename;
        InputSize = file?.Data?.Length ?? 0;
        CorrelationId = correlationId;
    }

    public ArrivalKind Kind { get; private set; }

    /// <summary>
    /// What it came in through, by <see cref="Kind"/>: the API gateway, the bus gateway reading a
    /// broker, or the scheduled job's subscription. Blank for the internal bus, the partner endpoint
    /// and exchanges created by hand, which have no single entry point.
    /// </summary>
    public int? EntryId { get; private set; }

    public int DocumentId { get; private set; }

    /// <summary>The partner it came from, when it is known: an API caller, or a job's partner.</summary>
    public int? PartnerId { get; private set; }

    public DateTime ReceivedOn { get; private set; }
    public string InputName { get; private set; }
    public int InputSize { get; private set; }
    public string CorrelationId { get; private set; }
}

/// <summary>What an <see cref="Arrival"/> came in through. Stored as a number; 0 is left unused.</summary>
public enum ArrivalKind : byte
{
    ApiGateway = 1,
    InternalBus = 2,
    Broker = 3,
    ScheduledJob = 4,

    /// <summary>The partner endpoint, <c>POST /api/xchanges/{type}</c>.</summary>
    PartnerEndpoint = 5,

    ByHand = 6,

    /// <summary>A prod mirror's rehearsal of prod's traffic.</summary>
    Rehearsal = 7,
}
