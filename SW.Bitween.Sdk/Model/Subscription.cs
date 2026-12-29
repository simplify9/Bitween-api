using SW.PrimitiveTypes;
using System;
using System.Collections.Generic;

namespace SW.Bitween.Model
{
    public enum SubscriptionType
    {
        Unknown = 0,
        Internal = 1,
        ApiCall = 2,
        Receiving = 4,
        Aggregation = 8,
        GatewayApiCall = 16,
        BusGateway = 32,
        /// <summary>
        /// Runs on what another subscription's delivery handed on, and on nothing else: its only
        /// entry point is being one of that subscription's <c>Then</c> steps.
        /// </summary>
        Response = 64,
    }

    /// <summary>What a Then step hands to the subscription it runs.</summary>
    public enum ThenPassOn
    {
        /// <summary>The reply the delivery got back. Nothing runs when there was none.</summary>
        Reply = 0,
        /// <summary>The file the delivery was given, as it arrived - before any mapping. Runs whether or not there was a reply.</summary>
        Original = 1,
    }

    /// <summary>
    /// One thing that runs after a subscription delivers. A delivery runs every step whose condition
    /// matches, side by side.
    /// </summary>
    public class ThenStep
    {
        public const int NameMaxLength = 200;

        /// <summary>Set on a read. Ignored on a save: the list sent is the list kept.</summary>
        public int? Id { get; set; }

        /// <summary>Optional label, shown instead of the condition.</summary>
        public string? Name { get; set; }

        /// <summary>The response subscription it runs. Ignored when <see cref="NewSubscription"/> is sent.</summary>
        public int SubscriptionId { get; set; }

        /// <summary>
        /// A response subscription to create and run here, in the same save. Its <c>DocumentId</c> is
        /// the information type of what is passed on.
        /// </summary>
        public InlineIntegrationCreate? NewSubscription { get; set; }

        /// <summary>Set on a read.</summary>
        public string? SubscriptionName { get; set; }

        public ThenPassOn PassOn { get; set; }

        /// <summary>
        /// Read from the file passed on, by the promoted properties of the information type of the
        /// subscription it runs. Null runs it every time.
        /// </summary>
        public IPropertyMatchSpecification? MatchExpression { get; set; }

        /// <summary>The partner it runs as. Null: the partner of the delivery it follows.</summary>
        public int? PartnerId { get; set; }

        /// <summary>Runs only when none of the other steps' conditions matched. One per delivery; no condition of its own.</summary>
        public bool Fallback { get; set; }
    }

    public class SubscriptionReceiveNow
    {
    }

    public class SubscriptionPause
    {
        /// <summary>The state wanted; left out, it switches to the other one.</summary>
        public bool? Paused { get; set; }
    }

    public class SubscriptionAggregateNow
    {
    }

    public class SubscriptionSaveMapper
    {
        public string MapperId { get; set; } = null!;
        public ICollection<KeyAndValue> MapperProperties { get; set; } = [];
    }

    // One execution of a scheduled subscription, out of the scheduler's own history.
    // Only Receiving and Aggregation subscriptions run on a schedule, so only they
    // have runs; everything else returns an empty list.
    public class SubscriptionRunModel
    {
        public DateTime StartedOn { get; set; }
        public DateTime? EndedOn { get; set; }
        public long? DurationMs { get; set; }

        /// <summary>Null while the run is still in progress.</summary>
        public bool? Success { get; set; }
        /// <summary>Null when the run succeeded.</summary>
        public string? Error { get; set; }

        /// <summary>Which node ran it; null for a run recorded before nodes were tracked.</summary>
        public string? Node { get; set; }

        /// <summary>True when someone pressed Receive now / Aggregate now instead of waiting for the cron.</summary>
        public bool Manual { get; set; }
    }

    public class SubscriptionLastRunModel : SubscriptionRunModel
    {
        public int SubscriptionId { get; set; }

        /// <summary>The scheduled job this is about; null for an aggregation.</summary>
        public int? ScheduledJobId { get; set; }

        /// <summary>Finished runs in the recent window - in-progress runs are excluded, being neither.</summary>
        public int RecentTotal { get; set; }

        /// <summary>How many of <see cref="RecentTotal"/> succeeded.</summary>
        public int RecentSucceeded { get; set; }
    }

    public class SearchSubscriptionRunsModel
    {
        public int? Limit { get; set; }
        public int SubscriptionId { get; set; }
    }

    public class SearchSubscriptionLastRunsModel
    {
    }

    /// <summary>
    /// One execution of a Receiving subscription's own receive step, recorded directly by
    /// <c>ReceivingJob</c> - independent of the scheduler's own run history, which only knows
    /// whether <c>Execute()</c> threw (it never does; the receive step's own failures are caught
    /// and reported here instead, alongside the successes and no-op checks history never covers).
    /// </summary>
    public enum ReceiveOutcome
    {
        Failed = 0,
        NoNewData = 1,
        Received = 2,
    }

    public class ReceiveAttemptExchangeRef
    {
        public string Id { get; set; } = null!;
        public bool? Status { get; set; }
        public bool? ResponseBad { get; set; }
        /// <summary>Null when the document type promotes nothing.</summary>
        public IDictionary<string, string>? PromotedProperties { get; set; }

        /// <summary>The subscription it ran through: on a scheduled job, the route the item went to.</summary>
        public int? SubscriptionId { get; set; }
        public string? SubscriptionName { get; set; }
    }

    public class ReceiveAttemptModel
    {
        public int Id { get; set; }
        public DateTime StartedOn { get; set; }
        public DateTime FinishedOn { get; set; }
        public ReceiveOutcome Outcome { get; set; }

        /// <summary>Null unless the attempt failed.</summary>
        public string? ErrorMessage { get; set; }
        public ICollection<ReceiveAttemptExchangeRef> Exchanges { get; set; } = [];

        /// <summary>A scheduled job's run: the items no route took, by name, whatever the job then did with them.</summary>
        public ICollection<string> Unrouted { get; set; } = [];
    }

    public class SearchReceiveAttemptsModel
    {
        /// <summary>An aggregation, or a scheduled job by its subscription as before. Ignored when <see cref="ScheduledJobId"/> is set.</summary>
        public int SubscriptionId { get; set; }

        /// <summary>A scheduled job's runs.</summary>
        public int? ScheduledJobId { get; set; }
        public ReceiveOutcome? Outcome { get; set; }
        public int? Offset { get; set; }
        public int? Limit { get; set; }
    }

    public class SourcePathsRequest
    {
        /// <summary>The subscription whose last received document to read.</summary>
        public int SubscriptionId { get; set; }
    }

    /// <summary>
    /// The paths in the last document a subscription received - what a response or bus gateway
    /// subscription it feeds can read as source values.
    /// </summary>
    public class SourcePathsModel
    {
        public int SubscriptionId { get; set; }

        /// <summary>The exchange that received it. Null when the subscription hasn't run successfully yet.</summary>
        public string XchangeId { get; set; }

        public DateTime? ReceivedOn { get; set; }

        /// <summary>Empty when the document has no paths, or its file is gone.</summary>
        public ICollection<SourcePath> Paths { get; set; } = [];
    }

    public class SourcePath
    {
        public string Path { get; set; }

        /// <summary>The value in that document, cut to 100 characters.</summary>
        public string Example { get; set; }
    }

    /// <summary>
    /// Whether a scheduled subscription will actually fire - read from the scheduler
    /// itself, not from what Bitween thinks it configured. The two can disagree, and
    /// when they do it is silent: the UI shows a healthy job that never runs.
    /// </summary>
    public class SubscriptionScheduleHealthModel
    {
        public int SubscriptionId { get; set; }

        /// <summary>The scheduled job this is about; null for an aggregation.</summary>
        public int? ScheduledJobId { get; set; }

        /// <summary>Schedules configured on the subscription.</summary>
        public int ScheduleCount { get; set; }

        /// <summary>Triggers the scheduler actually holds. Fewer than ScheduleCount means some schedule will never fire.</summary>
        public int TriggerCount { get; set; }

        /// <summary>Worst state across the subscription's triggers: Normal, Paused, Blocked, Error, Complete, or Missing.</summary>
        public string State { get; set; } = null!;

        /// <summary>The scheduler's own next fire time - computed from the cron, independently of Subscription.ReceiveOn.</summary>
        public DateTime? NextFireOn { get; set; }

        /// <summary>
        /// The subscription is flagged as running but the scheduler has nothing executing for it.
        /// Left behind when a run is killed rather than thrown: the flag is never cleared and
        /// every later fire is skipped by the concurrency guard, so the job silently stops.
        /// </summary>
        public bool Stuck { get; set; }
    }

    public class SearchSubscriptionScheduleHealthModel
    {
    }

    public abstract class SubscriptionCreateUpdateBase : IName
    {
        /// <summary>Required; the server rejects a create without it.</summary>
        public string Name { get; set; } = null!;
        public int DocumentId { get; set; }
        public int? PartnerId { get; set; }
        public int? AggregationForId { get; set; }
    }

    /// <summary>
    /// How a subscription is configured - everything a person chooses. Shared by create and
    /// update so the two can't drift: a field here is applied by both, through the same code.
    /// <para>
    /// Runtime state (what the subscription has since done - failure counts, last exception,
    /// next fire time) deliberately lives on <see cref="SubscriptionUpdate"/> only. None of it
    /// is meaningful for something that doesn't exist yet.
    /// </para>
    /// </summary>
    public abstract class SubscriptionConfiguration : SubscriptionCreateUpdateBase
    {
        /// <summary>Each adapter slot is optional; null means the stage is skipped.</summary>
        public string? HandlerId { get; set; }

        public string? MapperId { get; set; }

        public string? ReceiverId { get; set; }

        public string? ValidatorId { get; set; }

        /// <summary>
        /// The published version of the handler to run, e.g. 1.4.0. Null - what a caller that
        /// predates versions sends - follows whichever version is current. Native adapters have no
        /// versions. The same goes for the other three slots.
        /// </summary>
        public string? HandlerVersion { get; set; }
        public string? MapperVersion { get; set; }
        public string? ReceiverVersion { get; set; }
        public string? ValidatorVersion { get; set; }

        /// <summary>
        /// Which data source this subscription's adapters connect through - a database connection,
        /// typically. Null keeps the old behaviour, where an adapter carries its own connection
        /// settings in its properties.
        /// </summary>
        public int? DataSourceId { get; set; }

        /// <summary>
        /// Receiving only: its job's first route finds the partner of each item by a value in it,
        /// instead of running as one partner. Left out, it is kept; one with nothing in it clears it.
        /// </summary>
        public PartnerMatch? PartnerMatch { get; set; }

        public int? CategoryId { get; set; }
        public int? WorkGroupId { get; set; }

        /// <summary>Null matches every message of the document type.</summary>
        public IPropertyMatchSpecification? MatchExpression { get; set; }
        public ICollection<KeyAndValue> HandlerProperties { get; set; } = [];
        public ICollection<KeyAndValue> ValidatorProperties { get; set; } = [];
        public ICollection<KeyAndValue> MapperProperties { get; set; } = [];
        public ICollection<KeyAndValue> ReceiverProperties { get; set; } = [];
        public ICollection<KeyAndValue> DocumentFilter { get; set; } = [];

        /// <summary>
        /// Null and empty mean different things: null leaves the existing schedules alone -
        /// a create that mentions no schedule is the "empty subscription" call - while an
        /// empty collection asks for none, which SetSchedules refuses on a Receiving type.
        /// </summary>
        public ICollection<ScheduleView>? Schedules { get; set; }

        /// <summary>
        /// What runs after a delivery. Null on a save leaves the steps as they are; a list - empty
        /// included - replaces them. When the list sent is the one read back unchanged, a change to
        /// <see cref="ResponseSubscriptionId"/> is applied instead, so reading a subscription, changing
        /// its response link and saving it whole keeps working.
        /// </summary>
        public List<ThenStep>? Then { get; set; }

        /// <summary>
        /// The one Then step that hands on the reply, every time, as the delivery's partner - what a
        /// response link was before Then steps. Read: set only when that is the subscription's single
        /// step. Saved: replaces that step, or adds it to a subscription with none; refused on one with
        /// any other kind of step, which <see cref="Then"/> edits instead.
        /// </summary>
        public int? ResponseSubscriptionId { get; set; }

        /// <summary>
        /// A response subscription to create and hand the response to, in the same transaction as
        /// this one - instead of <see cref="ResponseSubscriptionId"/>, never with it or with <see cref="Then"/>. Its
        /// <c>DocumentId</c> is the information type of the responses it runs on.
        /// </summary>
        public InlineIntegrationCreate? NewResponseSubscription { get; set; }

        /// <summary>Null unless the result is published back onto the bus.</summary>
        public string? ResponseMessageTypeName { get; set; }

        /// <summary>
        /// Response subscriptions only: also run when the delivery that fed it came back bad.
        /// Off by default, because its mapper has to be written to read an error body.
        /// </summary>
        public bool RunOnBadResponses { get; set; }

        public int? RetryPolicyId { get; set; }
        public CustomRetryPolicy? CustomRetryPolicy { get; set; }

        /// <summary>
        /// Which finished exchanges are reported, and through which notification channel. Null
        /// leaves what is stored alone; an empty list clears it.
        /// </summary>
        public ICollection<SubscriptionNotification>? Notifications { get; set; }

        /// <summary>
        /// Pause the subscription after this many failed deliveries in a row, so a target that is
        /// down stops being hammered and what arrives meanwhile waits on hold. Null - the default -
        /// never pauses.
        /// </summary>
        public int? AutoPauseAfterFailures { get; set; }

        /// <summary>
        /// Flag the subscription as gone quiet when no exchange arrives this often, inside a window.
        /// Null - the default - expects nothing. Replaced like the other fields here: an update
        /// without it removes it.
        /// </summary>
        public ExpectTraffic? ExpectTraffic { get; set; }

        /// <summary>
        /// Aggregation only: which file of each collected exchange the roll-up links to.
        /// <para>
        /// Here rather than on <see cref="SubscriptionUpdate"/>, where it used to live, because
        /// it is a choice a person makes and not runtime state. On update alone it reached the
        /// entity through the generic property copy, so create could not set it and every
        /// aggregation started on <see cref="XchangeFileType.Input"/> whatever was wanted.
        /// </para>
        /// </summary>
        public XchangeFileType AggregationTarget { get; set; }
    }

    /// <summary>
    /// Creates a subscription complete, in one transaction. Everything beyond
    /// <see cref="SubscriptionCreateUpdateBase"/> and <see cref="Type"/> is optional - a caller
    /// that sends only those still gets the empty, inactive subscription it always did.
    /// </summary>
    /// <summary>
    /// An integration defined while it is being wired up, so the integration and the thing
    /// that points at it land in one transaction instead of two calls that can half-succeed.
    /// <para>
    /// Deriving from <see cref="SubscriptionConfiguration"/> is the point: the whole pipeline
    /// is applied by the same code an ordinary create uses. The type is always the gateway's.
    /// <c>DocumentId</c> is ignored for a bus gateway, which is bound to one information type and
    /// imposes it; an API gateway is not bound to one, so there it is required.
    /// </para>
    /// </summary>
    public class InlineIntegrationCreate : SubscriptionConfiguration
    {
    }

    public class SubscriptionCreate : SubscriptionConfiguration
    {
        public SubscriptionType Type { get; set; }

        /// <summary>
        /// Null (the default) means born inactive, as subscriptions always have been. Pass
        /// <c>false</c> to have it live the moment it exists. Nullable on purpose: a plain bool
        /// would silently activate every caller that doesn't mention it.
        /// </summary>
        public bool? Inactive { get; set; }
    }

    public class SubscriptionSearch : SubscriptionGet
    {
        public int Id { get; set; }
        public string DocumentName { get; set; } = null!;
        public bool? IsRunning { get; set; }

        /// <summary>
        /// The deliveries' own run of failures. Differs from <see cref="SubscriptionUpdate.ConsecutiveFailures"/>
        /// only for a scheduled job's subscription, where that one is the job's failed runs.
        /// </summary>
        public int DeliveryFailures { get; set; }

        /// <summary>
        /// The global values and partner properties its adapters reference. The list leaves the
        /// adapter properties themselves out, since they hold credentials, so this is how a reader
        /// of the list tells which subscriptions use a value set or a partner property.
        /// </summary>
        public SubscriptionReferences References { get; set; } = new();

        /// <summary>
        /// The partners its scheduled job's routes run it as: the one a route names, or every partner that has the
        /// value a route finds the partner by. Empty for any other subscription.
        /// </summary>
        public List<int> JobPartnerIds { get; set; } = new();

        /// <summary>
        /// The partners that have a value its <c>{{partners.KEY}}</c> tokens read, whether it runs as them or not.
        /// </summary>
        public List<int> ReadPartnerIds { get; set; } = new();
    }

    /// <summary>What a subscription's adapter properties reference, by name only.</summary>
    public class SubscriptionReferences
    {
        /// <summary>Each value set named in a <c>{{globals.SET.KEY}}</c> token or read by its mapping rules, with the keys used from it.</summary>
        public List<GlobalValuesReference> Globals { get; set; } = new();

        /// <summary>The keys named in <c>{{partner.KEY}}</c> and <c>{{partners.KEY}}</c> tokens, read by its mapping rules, or that its job finds the partner by.</summary>
        public List<string> PartnerProperties { get; set; } = new();
    }

    public class GlobalValuesReference
    {
        /// <summary>As written in the token. Matched ignoring case, as the resolver does.</summary>
        public string SetId { get; set; } = null!;
        public List<string> Keys { get; set; } = new();
    }

    public class SubscriptionUpdate : SubscriptionConfiguration
    {
        public bool Temporary { get; set; }
        public bool Inactive { get; set; }

        public DateTime? ReceiveOn { get; set; }
        public DateTime? AggregateOn { get; set; }
        public int ConsecutiveFailures { get; set; }
        /// <summary>Null while the subscription is healthy.</summary>
        public string? LastException { get; set; }
        public DateTime? PausedOn { get; set; }
        /// <summary>Paused by <see cref="SubscriptionConfiguration.AutoPauseAfterFailures"/>, not by a person.</summary>
        public bool PausedAutomatically { get; set; }
        /// <summary>Both null when the subscription is in no category.</summary>
        public string? CategoryCode { get; set; }

        public string? CategoryDescription { get; set; }
    }

    public class SubscriptionGet : SubscriptionUpdate
    {
        public SubscriptionType Type { get; set; }

        /// <summary>
        /// When the subscription was found quiet against its <see cref="SubscriptionConfiguration.ExpectTraffic"/>;
        /// null while traffic arrives as expected. Here rather than on <see cref="SubscriptionUpdate"/>
        /// so that sending a read back can't set it.
        /// </summary>
        public DateTime? QuietSince { get; set; }
    }
}