using SW.PrimitiveTypes;
using System;
using System.Collections.Generic;

namespace SW.Bitween.Model
{
    //public enum XchangeStatus
    //{
    //    Running,
    //    Failed,
    //    Succeded
    //}

    public enum XchangeFileType
    {
        Input,
        Output,
        Response
    }

    public class CreateXchange
    {
        public CreateXchangeOption Option { get; set; }
        public int? DocumentId { get; set; }
        public int? SubscriberId { get; set; }
        public string Data { get; set; }
    }

    public enum CreateXchangeOption
    {
        DocumentId,
        SubscriberId
    }


    public class XchangeRetry
    {
        public string Reason { get; set; }
        public bool Reset { get; set; }
    }

    /// <summary>
    /// Which exchanges a bulk action covers: a hand-picked list, or everything a search filter
    /// matches minus the rows unticked after selecting it.
    /// </summary>
    public interface IXchangeSelection
    {
        List<string>? Ids { get; }
        List<string>? Filters { get; }
        string? Filter { get; }
        List<string>? ExcludeIds { get; }
    }

    public class XchangeBulkRetry : XchangeRetry, IXchangeSelection
    {
        /// <summary>
        /// The exchanges the caller picked by hand. Ignored when <see cref="Filters"/> or
        /// <see cref="Filter"/> is set.
        /// </summary>
        public List<string> Ids { get; set; }

        /// <summary>
        /// A whole filter's worth of exchanges instead of a hand-picked list: the exchange search's
        /// filters, each as <c>Field:Rule:Value</c> (<c>StatusFilter:1:3</c>). Sent when someone chose
        /// "select all matching", so the selection is not limited to the rows one page happened to show.
        /// </summary>
        public List<string> Filters { get; set; }

        /// <summary>
        /// <see cref="Filters"/> as one query-string fragment (<c>filter=StatusFilter:1:3&amp;filter=PartnerId:1:7</c>),
        /// used when that is empty. Prefer the list: a web application firewall can take <c>filter=</c>
        /// in a body for the HTML attribute of that name, and refuse the request as cross-site scripting.
        /// </summary>
        public string Filter { get; set; }

        /// <summary>
        /// Exchanges to leave out of a filter's selection - the rows unticked after selecting
        /// everything.
        /// </summary>
        public List<string> ExcludeIds { get; set; }
    }

    /// <summary>
    /// The exchanges whose files go into one zip, chosen the same way as a bulk retry's. Nullable, unlike
    /// the bulk retry's: this one is bound by MVC, which would otherwise require them all.
    /// </summary>
    public class XchangeFilesExport : IXchangeSelection
    {
        /// <inheritdoc cref="XchangeBulkRetry.Ids"/>
        public List<string>? Ids { get; set; }

        /// <inheritdoc cref="XchangeBulkRetry.Filters"/>
        public List<string>? Filters { get; set; }

        /// <inheritdoc cref="XchangeBulkRetry.Filter"/>
        public string? Filter { get; set; }

        /// <inheritdoc cref="XchangeBulkRetry.ExcludeIds"/>
        public List<string>? ExcludeIds { get; set; }
    }

    /// <summary>
    /// Exchanges whose files (input, output and response) are to be deleted from storage now, rather than
    /// when the bucket's rule would delete them.
    /// </summary>
    public class XchangeFilesRemoval
    {
        /// <summary>At most <see cref="XchangeFilesRemoved.Limit"/> exchange ids.</summary>
        public List<string> Ids { get; set; } = [];
    }

    /// <summary>What a removal of exchange files did, by exchange id.</summary>
    public class XchangeFilesRemoved
    {
        /// <summary>The most exchanges one removal takes.</summary>
        public const int Limit = 500;

        /// <summary>Exchanges whose files are gone now (or were gone already).</summary>
        public List<string> Removed { get; set; } = [];

        /// <summary>Ids that name no exchange here: never one, or removed by exchange retention since.</summary>
        public List<string> NotFound { get; set; } = [];

        /// <summary>
        /// Exchanges still running, or waiting for a scheduled retry: both read the input again, so their
        /// files were left. Ask again once they're done.
        /// </summary>
        public List<string> Busy { get; set; } = [];
    }

    /// <summary>What an export would hold, shown before it's downloaded.</summary>
    public class XchangeFilesExportCheck
    {
        /// <summary>Exchanges the export takes.</summary>
        public int Count { get; set; }

        /// <summary>Of those, the ones older than the bucket's rule keeps their files: the zip won't have them.</summary>
        public int WithoutFiles { get; set; }

        /// <summary>How many days that rule keeps files, when one rule covers them all; otherwise null.</summary>
        public int? KeptDays { get; set; }
    }

    /// <summary>
    /// What a bulk retry is about to do, so it can be shown before it is run. Returned by the
    /// preview and again by the retry itself, where the counts are what actually happened.
    /// </summary>
    public class XchangeBulkRetryPlan
    {
        /// <summary>How many exchanges the selection came to, before resolving any chains.</summary>
        public int Selected { get; set; }

        /// <summary>Distinct exchanges that will be (or were) retried.</summary>
        public int WillRetry { get; set; }

        /// <summary>
        /// The largest selection a retry asked directly carries out; a bigger one is retried in rounds
        /// of this many, from <see cref="Targets"/>. One asked to carry on in the background
        /// (<c>Prefer: respond-async</c>) takes up to <see cref="MaxSelection"/> at once.
        /// </summary>
        public int Limit { get; set; }

        /// <summary>The largest selection a preview works out; past it, narrow the selection.</summary>
        public int MaxSelection { get; set; }

        /// <summary>
        /// <c>true</c> when the selection is past <see cref="MaxSelection"/> for a preview, or past
        /// <see cref="Limit"/> for a retry. Nothing else is filled in then - resolving thousands of
        /// chains to describe a request that will be refused costs more than the answer is worth.
        /// </summary>
        public bool OverLimit { get; set; }

        /// <summary>
        /// The attempts that will run: each selection's newest attempt, once per chain, minus the
        /// skipped. Sent back as <c>ids</c> in rounds of <see cref="Limit"/> when there are
        /// more than one retry carries out.
        /// </summary>
        public List<string> Targets { get; set; } = new List<string>();

        /// <summary>
        /// Selections that had already been retried, and the later attempt standing in for each.
        /// </summary>
        public List<XchangeRetrySubstitution> Substituted { get; set; } = new List<XchangeRetrySubstitution>();

        /// <summary>Selections nothing will be done about, each with the reason.</summary>
        public List<XchangeRetrySkip> Skipped { get; set; } = new List<XchangeRetrySkip>();

        /// <summary>
        /// Set when the retry was cancelled part way: how many of <see cref="Targets"/> it had dealt with
        /// when it stopped. Those were retried or skipped as said; the rest were left as they were.
        /// </summary>
        public int? StoppedAfter { get; set; }

        /// <summary>
        /// How many selections were substituted, and how many skipped, in all. <see cref="Substituted"/>
        /// and <see cref="Skipped"/> list the first <see cref="Listed"/> of each.
        /// </summary>
        public int SubstitutedCount { get; set; }

        /// <inheritdoc cref="SubstitutedCount"/>
        public int SkippedCount { get; set; }

        /// <summary>How many of each kind the plan lists by name; a selection of hundreds of thousands lists the first ones.</summary>
        public int Listed { get; set; }

        /// <summary>
        /// Promoted properties for every exchange named in <see cref="Substituted"/> or
        /// <see cref="Skipped"/>, keyed by id, so the caller can name them the way the exchange
        /// list does. One lookup rather than a copy per entry, since one attempt is often named by
        /// several selections. Exchanges whose information type promotes nothing are absent.
        /// </summary>
        public Dictionary<string, IDictionary<string, string>> Properties { get; set; } =
            new Dictionary<string, IDictionary<string, string>>();
    }

    /// <summary>
    /// A selected exchange that had already been retried, paired with the newest attempt in its
    /// chain - the one a retry actually runs, since retrying the selected one again is refused.
    /// </summary>
    public class XchangeRetrySubstitution
    {
        public string SelectedId { get; set; }
        public string RetryId { get; set; }
    }

    public class XchangeRetrySkip
    {
        /// <summary>
        /// The exchange the skip is about: the one selected, or - once it had already been
        /// retried - the later attempt that stood in for it.
        /// </summary>
        public string Id { get; set; }

        public string Reason { get; set; }
    }

    public class XchangeCurlRequest
    {
        public string Id { get; set; }
    }

    /// <summary>An exchange's HTTP requests as curl commands, with a placeholder for every key and password.</summary>
    public class XchangeCurl
    {
        /// <summary>The request Bitween made to deliver it.</summary>
        public CurlCommand Sent { get; set; }

        /// <summary>The call that brought it in. Null when it didn't come in through an API gateway.</summary>
        public CurlCommand Received { get; set; }
    }

    public class CurlCommand
    {
        /// <summary>Null when there is none, and then <see cref="Reason"/> says why.</summary>
        public string Command { get; set; }

        public string Reason { get; set; }

        /// <summary>What to do before running it, when there is anything.</summary>
        public List<string> Notes { get; set; } = new();
    }

    public class XchangeRetryTreeRequest
    {
        /// <summary>Any exchange in the chain - the answer is the same whichever one is asked about.</summary>
        public string Id { get; set; }
    }

    /// <summary>
    /// Every attempt related to one exchange: the original, and each retry descended from it.
    /// </summary>
    public class XchangeRetryTree
    {
        /// <summary>The original attempt everything in <see cref="Nodes"/> descends from.</summary>
        public string RootId { get; set; }

        /// <summary>
        /// Flat, oldest first. Each node names its parent, so the caller rebuilds the shape
        /// without the server having to pick a rendering.
        /// </summary>
        public List<XchangeRetryNode> Nodes { get; set; } = new List<XchangeRetryNode>();

        /// <summary>
        /// <c>true</c> when the walk stopped at its depth limit, so the chain shown is only
        /// the part nearest the exchange asked about.
        /// </summary>
        public bool Truncated { get; set; }
    }

    public class XchangeRetryNode
    {
        public string Id { get; set; }
        public string RetryFor { get; set; }

        /// <summary>
        /// What the payload promoted, so an attempt can be named the way the exchange list names
        /// it. An id identifies an exchange but says nothing about which one it is.
        /// </summary>
        public IDictionary<string, string> PromotedProperties { get; set; }
        public DateTime StartedOn { get; set; }
        public DateTime? FinishedOn { get; set; }

        /// <summary><c>null</c> while the exchange is still running.</summary>
        public bool? Status { get; set; }

        public bool? ResponseBad { get; set; }
        public string Exception { get; set; }

        /// <summary><c>true</c> when a person asked for this attempt rather than a retry policy.</summary>
        public bool ManualRetry { get; set; }

        public DateTime? ScheduledRetryOn { get; set; }
        public string RetryBlockedReason { get; set; }
    }

    public class XchangeGetResultResponse
    {
        public bool Success { get; set; }
        public string InputUri { get; set; }
        public string OutputUri { get; set; }
        public string ResponseUri { get; set; }

        /// <summary>Set when the delivery went through but a file of it could not be stored; <c>null</c> otherwise.</summary>
        public string Warning { get; set; }
    }

    //public class XchangeUnderProcessing : IUnderProcessing
    //{
    //    public string Uri { get; set; }
    //}

    public class XchangeRow
    {
        public string Id { get; set; }
        public int? SubscriptionId { get; set; }
        public string SubscriptionName { get; set; }
        public int DocumentId { get; set; }
        public string DocumentName { get; set; }
        public string HandlerId { get; set; }
        public string MapperId { get; set; }
        public string[] References { get; set; }
        public bool? Status { get; set; }
        public int StatusFilter { get; set; }
        public string StatusString { get; set; }
        public string Exception { get; set; }
        public DateTime? DeliveredOn { get; set; }
        public DateTime? FinishedOn { get; set; }
        public DateTime? AggregatedOn { get; set; }
        public DateTime StartedOn { get; set; }
        public string InputFileName { get; set; }
        public int InputFileSize { get; set; }
        public string InputFileHash { get; set; }
        public string OutputFileName { get; set; }
        public int OutputFileSize { get; set; }
        public string ResponseFileName { get; set; }
        public int ResponseFileSize { get; set; }

        public string InputUrl { get; set; }
        public string OutputUrl { get; set; }
        public string ResponseUrl { get; set; }
        public string InputKey { get; set; }
        public string OutputKey { get; set; }
        public string ResponseKey { get; set; }
        public string Duration { get; set; }
        public IDictionary<string, string> PromotedProperties { get; set; }
        public string PromotedPropertiesRaw { get; set; }

        /// <summary>
        /// The exchange whose delivery's response started this one. Only a response or bus gateway
        /// subscription's exchange has one.
        /// </summary>
        public string SourceXchangeId { get; set; }

        /// <summary>What it read from the input of <see cref="SourceXchangeId"/>, by path.</summary>
        public IReadOnlyDictionary<string, string> SourceValues { get; set; }
        public string RetryFor { get; set; }

        /// <summary>
        /// What this exchange came from: the call, message or file whose arrival it belongs to, with
        /// the other deliveries of the same arrival. <c>null</c> on exchanges from before arrivals were
        /// recorded, and on aggregations. See <c>GET /api/arrivals/{id}</c>.
        /// </summary>
        public string ArrivalId { get; set; }
        public string AggregationXchangeId { get; set; }
        public bool? OutputBad { get; set; }
        public bool? ResponseBad { get; set; }
        public string CorrelationId { get; set; }
        public int? PartnerId { get; set; }
        public DateTime? ScheduledRetryOn { get; set; }

        /// <summary>Why the retry policy declined to schedule another attempt, when it declined.</summary>
        public string RetryBlockedReason { get; set; }

        /// <summary>
        /// Something about a successful exchange to know, such as a delivery whose output or response
        /// file could not be stored; <c>null</c> for nothing.
        /// </summary>
        public string Warning { get; set; }

        /// <summary>
        /// <c>true</c> when something has already been retried from this exchange. An exchange
        /// gets at most one retry, so this is also what makes it un-retryable: the row's own
        /// Retry action gives way to a link to the later attempt.
        /// </summary>
        /// <remarks>
        /// Carried on the row rather than left to the retry-tree endpoint so that the common
        /// case - an exchange with no retries either side of it - needs no second request at
        /// all. Costs one index lookup per returned row, on the index over <c>RetryFor</c>.
        /// </remarks>
        public bool HasRetry { get; set; }
    }

    /// <summary>
    /// The exchange list's filter, summarised: how many exchanges are in each status, and when they
    /// started. Returned by <c>GET /api/xchanges/summary</c>, which takes the same filters the search
    /// does.
    /// </summary>
    /// <remarks>
    /// Any status filter is ignored: this is the breakdown the status tabs show, each tab's count
    /// under every other filter the list has, so narrowing to one status first would leave three of
    /// them reading zero.
    /// </remarks>
    public class XchangeSummary
    {
        /// <summary>How many exchanges match, by status. Each is capped like the search's total.</summary>
        public XchangeStatusCounts Counts { get; set; } = new XchangeStatusCounts();

        /// <summary>
        /// When the matching exchanges started, by status, in fixed buckets of
        /// <see cref="BucketMinutes"/> each - contiguous and zero-filled from the start of the
        /// filter's date range to its end. Empty when the filter has no start date: with no range
        /// there is nothing to divide into buckets but the whole history. Also empty while they are
        /// still being worked out: see <see cref="Counting"/>.
        /// </summary>
        public List<XchangeSummaryBucket> Buckets { get; set; } = new List<XchangeSummaryBucket>();

        /// <summary>How long each bucket is, in minutes; 0 when there are no buckets.</summary>
        public int BucketMinutes { get; set; }

        /// <summary>
        /// True while part of this is still being worked out on the server, which takes over from a
        /// request for anything slower than a few seconds: a count that is null, or the buckets of a
        /// date range, are on their way. Asking again in a little while brings them.
        /// </summary>
        public bool Counting { get; set; }
    }

    /// <summary>
    /// Exchanges by status, defined exactly as the list's status filter defines them. A count of
    /// <c>10001</c> means "more than 10,000": counting stops there, as the search's total does. Null
    /// means still being counted on the server, which a status rare across a large table can take
    /// minutes over: see <see cref="XchangeSummary.Counting"/>.
    /// </summary>
    public class XchangeStatusCounts
    {
        /// <summary>Still running: no result yet.</summary>
        public int? Processing { get; set; }

        /// <summary>Finished, and the response (if any) was not marked bad.</summary>
        public int? Success { get; set; }

        /// <summary>Finished, but the response was marked bad.</summary>
        public int? BadResponse { get; set; }

        public int? Failed { get; set; }
    }

    /// <summary>One bucket of <see cref="XchangeSummary.Buckets"/>: exchanges that started in it, by status.</summary>
    public class XchangeSummaryBucket
    {
        /// <summary>When the bucket starts, in UTC. It ends where the next one starts.</summary>
        public DateTime Start { get; set; }

        public int Processing { get; set; }
        public int Success { get; set; }
        public int BadResponse { get; set; }
        public int Failed { get; set; }
    }
}
