using SW.EfCoreExtensions;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using System;
using System.Collections.Generic;
using System.Linq;


namespace SW.Bitween.Domain;

public class Subscription : BaseEntity
{
    public Subscription()
    {
    }

    //receiving
    public Subscription(string name, int documentId) : this(name, documentId, (int?)null)
    {
    }

    /// <summary>
    /// A scheduled receiver, optionally run as a partner: its exchanges are attributed to that partner
    /// and mapped and delivered with its properties, as an API gateway's partner's are.
    /// <para>
    /// The partner is an <c>int?</c> on purpose. Passed a plain <c>int</c>, a call binds to the
    /// aggregation constructor below, whose second and third arguments are also two ints.
    /// </para>
    /// </summary>
    public Subscription(string name, int documentId, int? partnerId) : this(name, documentId,
        SubscriptionType.Receiving, partnerId)
    {
        Inactive = true;
    }

    //aggregation
    public Subscription(string name, int aggregationFor, int partnerId) : this(name, Document.AggregationDocumentId,
        SubscriptionType.Aggregation, partnerId, aggregationFor)
    {
        Inactive = true;
    }

    //apiresult or filter
    public Subscription(string name, int documentId, SubscriptionType type, int partnerId) : this(name, documentId,
        type, partnerId, null)
    {
        Inactive = true;
        if (!(type == SubscriptionType.ApiCall || type == SubscriptionType.Internal))
            throw new ArgumentException();
    }

    public Subscription(string name, int documentId, SubscriptionType type) : this(name, documentId,
        type, null)
    {
        Inactive = true;
        if (type != SubscriptionType.GatewayApiCall && type != SubscriptionType.BusGateway &&
            type != SubscriptionType.Response)
            throw new ArgumentException();
    }
    private Subscription(string name, int documentId, SubscriptionType type, int? partnerId = null,
        int? aggregationForId = null, bool temporary = false)
    {
        Inactive = true;
        AggregationForId = aggregationForId;
        PartnerId = partnerId;
        Name = name ?? throw new ArgumentNullException(nameof(name));
        DocumentId = documentId;
        Type = type;
        _Schedules = new HashSet<Schedule>();
        HandlerProperties = new Dictionary<string, string>();
        MapperProperties = new Dictionary<string, string>();
        ReceiverProperties = new Dictionary<string, string>();
        ValidatorProperties = new Dictionary<string, string>();
        DocumentFilter = new Dictionary<string, string>();
        Temporary = temporary;
        WorkGroup = null;
    }

    public string Name { get; set; }
    public int DocumentId { get; private set; }
    public SubscriptionType Type { get; private set; }
    public int? PartnerId { get; private set; }
    public int? CategoryId { get; set; }
    public SubscriptionCategory Category { get; set; }
    public int? WorkGroupId { get; set; }
    public RetryPolicy RetryPolicy { get; private set; }
    public int? RetryPolicyId { get; private set; }
    public CustomRetryPolicy CustomRetryPolicy { get; private set; }
    public WorkGroup WorkGroup { get; set; }
    public bool Temporary { get; private set; }
    public DateTime? PausedOn { get; private set; }

    /// <summary>
    /// Failed deliveries in a row that pause the subscription; null never does. Counted in
    /// <see cref="ConsecutiveFailures"/>, which receivers and aggregations use for their runs.
    /// </summary>
    public int? AutoPauseAfterFailures { get; set; }

    /// <summary>Paused by <see cref="AutoPauseAfterFailures"/> rather than by a person.</summary>
    public bool PausedAutomatically { get; private set; }

    /// <summary>How often an exchange should arrive; null expects nothing. Validated by <see cref="TrafficWindow"/>.</summary>
    public ExpectTraffic ExpectTraffic { get; private set; }

    /// <summary>
    /// When <c>QuietSubscriptionsJob</c> found no exchange where <see cref="ExpectTraffic"/> wanted one;
    /// null while traffic arrives. Written by the job alone, with a conditional update, so two nodes
    /// can't both raise it.
    /// </summary>
    public DateTime? QuietSince { get; private set; }

    /// <summary>Which finished exchanges are reported, and through which notification channel.</summary>
    public List<SubscriptionNotification> Notifications { get; private set; } = [];

    public void SetNotifications(IEnumerable<SubscriptionNotification> notifications)
    {
        Notifications = notifications?.ToList() ?? [];
    }

    public void SetExpectTraffic(ExpectTraffic expectTraffic)
    {
        ExpectTraffic = expectTraffic;
        // Nothing is expected any more, so nothing can be missing; left set it would show for good.
        if (expectTraffic == null) QuietSince = null;
    }
    /// <summary>
    /// Which external system this subscription's adapters connect through - a database, typically.
    ///
    /// Null keeps every existing subscription exactly as it was: an adapter carries its own
    /// connection settings in its properties. Setting one moves that job to the data source, which
    /// is what lets several subscriptions share one warm connection pool instead of each opening
    /// its own, and puts the credentials in one place with a health page in front of them.
    ///
    /// One per subscription rather than one per adapter slot. Reading from one database and
    /// writing to another is a real integration, but it is served by two subscriptions chained
    /// through a response, and the simpler model is worth more than saving that hop.
    /// </summary>
    public int? DataSourceId { get; set; }

    public string ValidatorId { get; set; }
    public string HandlerId { get; set; }
    public string ReceiverId { get; set; }

    public string MapperId { get; set; }

    /// <summary>
    /// Published versions this subscription is pinned to, one per adapter slot; null follows
    /// whatever version is current - which is how every subscription behaved before versions.
    /// </summary>
    public string ReceiverVersion { get; set; }
    public string ValidatorVersion { get; set; }
    public string MapperVersion { get; set; }
    public string HandlerVersion { get; set; }

    /// <summary>What actually runs for a slot: the adapter id, or <c>{id}/{version}</c> when pinned.</summary>
    public string ReceiverRef => SW.Serverless.Contract.Catalog.AdapterCatalogPaths.Ref(ReceiverId, ReceiverVersion);
    public string ValidatorRef => SW.Serverless.Contract.Catalog.AdapterCatalogPaths.Ref(ValidatorId, ValidatorVersion);
    public string MapperRef => SW.Serverless.Contract.Catalog.AdapterCatalogPaths.Ref(MapperId, MapperVersion);
    public string HandlerRef => SW.Serverless.Contract.Catalog.AdapterCatalogPaths.Ref(HandlerId, HandlerVersion);
    public IReadOnlyDictionary<string, string> ValidatorProperties { get; private set; }
    public IReadOnlyDictionary<string, string> HandlerProperties { get; private set; }
    public IReadOnlyDictionary<string, string> MapperProperties { get; private set; }
    public IReadOnlyDictionary<string, string> ReceiverProperties { get; private set; }
    public IReadOnlyDictionary<string, string> DocumentFilter { get; private set; }

    public IPropertyMatchSpecification MatchExpression { get; private set; }
    public bool IsRunning { get; set; }

    /// <summary>
    /// When the run that set <see cref="IsRunning"/> started. A process killed mid-run never clears
    /// the flag, so without a time the subscription stayed "running" - and never ran - for good.
    /// </summary>
    public DateTime? RunningSince { get; private set; }

    /// <summary>Lets the next scheduled run start: for a flag left behind by a run that died.</summary>
    public void ClearRunning()
    {
        IsRunning = false;
        RunningSince = null;
    }
    public bool Inactive { get; set; }
    public int? ResponseSubscriptionId { get; set; }
    /// <summary>
    /// Only ever set to a response subscription being created alongside this one, so EF inserts
    /// it first and fills <see cref="ResponseSubscriptionId"/> in the same save. Never loaded.
    /// </summary>
    public Subscription ResponseSubscription { get; set; }
    public string ResponseMessageTypeName { get; set; }
    /// <summary>Response type only; see <see cref="SubscriptionConfiguration.RunOnBadResponses"/>.</summary>
    public bool RunOnBadResponses { get; set; }
    public int? AggregationForId { get; private set; }
    public XchangeFileType AggregationTarget { get; set; }
    public DateTime? AggregateOn { get; private set; }
    public int ConsecutiveFailures { get; private set; }
    public string LastException { get; private set; }

    readonly HashSet<Schedule> _Schedules;
    public IReadOnlyCollection<Schedule> Schedules => _Schedules;
    public DateTime? ReceiveOn { get; private set; }


    public void SetAggregateNow()
    {
        AggregateOn = DateTime.UtcNow.AddMinutes(-1);
    }


    public void SetDictionaries(
        IReadOnlyDictionary<string, string> handler,
        IReadOnlyDictionary<string, string> mapper,
        IReadOnlyDictionary<string, string> receiver,
        IReadOnlyDictionary<string, string> document,
        IReadOnlyDictionary<string, string> validator
    )
    {
        HandlerProperties = handler;
        MapperProperties = mapper;
        ReceiverProperties = receiver;
        ValidatorProperties = validator;
        DocumentFilter = document;
    }

    public void SetSchedules(IEnumerable<Schedule> schedules = null)
    {
        if (Type == SubscriptionType.Receiving)
        {
            if (schedules != null) _Schedules.Update(schedules);
            ReceiveOn = _Schedules.Next() ?? throw new BitweenException("Invalid schedule.");
        }
        else if (Type == SubscriptionType.Aggregation)
        {
            if (schedules != null) _Schedules.Update(schedules);
            AggregateOn = _Schedules.Next() ?? throw new BitweenException("Invalid schedule.");
        }
    }

    public void SetReceiveNow()
    {
        ReceiveOn = DateTime.UtcNow.AddMinutes(-1);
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

    public void SetMatchExpression(IPropertyMatchSpecification matchExpression)
    {
        MatchExpression = matchExpression;
    }

    /// <summary>
    /// Assigns the subscription's retry policy. An inline <paramref name="customRetryPolicy"/>
    /// always takes precedence over a referenced <paramref name="retryPolicyId"/> - the two are
    /// mutually exclusive, matching the resolution order used at evaluation time
    /// (<c>CustomRetryPolicy ?? RetryPolicy</c>). Setting a custom policy clears any referenced
    /// one and vice versa, so the two fields can never disagree.
    /// </summary>
    public void SetRetryPolicy(int? retryPolicyId, CustomRetryPolicy customRetryPolicy)
    {
        if (customRetryPolicy != null)
        {
            CustomRetryPolicy = customRetryPolicy;
            RetryPolicyId = null;
        }
        else
        {
            RetryPolicyId = retryPolicyId;
            CustomRetryPolicy = null;
        }
    }

    public void Pause()
    {
        PausedOn = DateTime.UtcNow;
        PausedAutomatically = false;
    }

    public void UnPause()
    {
        // Resuming after an automatic pause starts the count again; otherwise the next failure
        // would pause it straight back.
        if (PausedAutomatically)
        {
            ConsecutiveFailures = 0;
            LastException = null;
        }

        PausedOn = null;
        PausedAutomatically = false;
        Events.Add(new SubscriptionUnpausedEvent
        {
            Id = Id
        });
    }
}