using SW.PrimitiveTypes;
using System;
using System.Collections.Generic;
using SW.Bitween.Model;
using System.Linq;

namespace SW.Bitween.Domain
{
    public class Xchange : BaseEntity<string>
    {
        private Xchange()
        {
        }

        public Xchange(int documentId, IWorkGroup workGroup, XchangeFile file, string[] references = null,
            SubscriptionType subscriptionType = SubscriptionType.Internal, string correlationId = null,
            XchangeSource source = null)
        {
            Id = Guid.NewGuid().ToString("N");
            DocumentId = documentId;
            References = references ?? new string[] { };
            InputName = file.Filename;
            InputSize = file.Data.Length;
            InputHash = file.Hash;
            InputContentType = file.ContentType;
            StartedOn = DateTime.UtcNow;
            Status = XchangeStatus.Processing;
            CorrelationId = correlationId;
            SourceXchangeId = source?.XchangeId;
            SourceValues = source?.Values;

            XchangeCreatedEvent xchangeEvent = subscriptionType switch
            {
                //break;
                SubscriptionType.Internal => new InternalXchangeCreatedEvent(),
                SubscriptionType.ApiCall => new ApiXchangeCreatedEvent(),
                SubscriptionType.GatewayApiCall => new ApiXchangeCreatedEvent(),
                // Bus-gateway xchanges are bus-triggered async processing, like Internal.
                SubscriptionType.BusGateway => new InternalXchangeCreatedEvent(),
                // So are response exchanges: nobody is waiting on them.
                SubscriptionType.Response => new InternalXchangeCreatedEvent(),
                SubscriptionType.Receiving => new ReceivingXchangeCreatedEvent(),
                SubscriptionType.Aggregation => new AggregateXchangeCreatedEvent(),
                _ => throw new ArgumentOutOfRangeException(nameof(subscriptionType), subscriptionType, null)
            };

            xchangeEvent.Id = Id;
            xchangeEvent.WorkGroup = workGroup ?? WorkGroup.None;
            Events.Add(xchangeEvent);
        }

        public Xchange(Subscription subscription, XchangeFile file, string[] references = null,
            string correlationId = null, Partner gatewayPartner = null, GlobalAdapterValuesSet[] globalAdapterValuesSets = null,
            XchangeSource source = null, PartnerMapping partnerMapping = null, IReadOnlyCollection<Partner> everyPartner = null) :
            this(subscription.DocumentId, subscription.WorkGroup, file, references, subscription.Type)
        {
            SubscriptionId = subscription.Id;
            // The pinned version travels with the exchange, so a retry runs the same package.
            MapperId = MapperRefFor(subscription, partnerMapping);
            HandlerId = subscription.HandlerRef;
            ResponseMessageTypeName = subscription.ResponseMessageTypeName;
            PartnerId = gatewayPartner?.Id ?? subscription.PartnerId;
            MapperProperties = MapperPropertiesFor(subscription, partnerMapping)
                .Fill(gatewayPartner, globalAdapterValuesSets).WithDataSource(subscription.DataSourceId);
            HandlerProperties = (subscription.HandlerProperties ?? new Dictionary<string, string>()).ToDictionary()
                .Fill(gatewayPartner, globalAdapterValuesSets, everyPartner).FillSource(source?.Values)
                .WithDataSource(subscription.DataSourceId);
            SourceXchangeId = source?.XchangeId;
            SourceValues = source?.Values;
            CorrelationId = correlationId;
        }

        /// <summary>
        /// The id of the adapter that maps: the native mapper when the exchange's partner has their
        /// own mapping of the subscription (see <see cref="PartnerMapping"/>), the subscription's otherwise.
        /// </summary>
        private static string MapperRefFor(Subscription subscription, PartnerMapping partnerMapping) =>
            partnerMapping is null ? subscription.MapperRef : PartnerMappingRules.MapperId;

        private static Dictionary<string, string> MapperPropertiesFor(Subscription subscription, PartnerMapping partnerMapping) =>
            ((partnerMapping?.MapperProperties ?? subscription.MapperProperties) ?? new Dictionary<string, string>()).ToDictionary();

        //retry xchange
        public Xchange(Xchange xchange, XchangeFile file, IWorkGroup workGroup, bool manualRetry = false) :
            this(xchange.DocumentId, workGroup, file, xchange.References)
        {
            ManualRetry = manualRetry;
            SubscriptionId = xchange.SubscriptionId;
            PartnerId = xchange.PartnerId;
            MapperId = xchange.MapperId;
            HandlerId = xchange.HandlerId;
            MapperProperties = xchange.MapperProperties;
            HandlerProperties = xchange.HandlerProperties;
            SourceXchangeId = xchange.SourceXchangeId;
            SourceValues = xchange.SourceValues;
            ResponseSubscriptionId = xchange.ResponseSubscriptionId;
            ResponseMessageTypeName = xchange.ResponseMessageTypeName;
            RetryFor = xchange.Id;
            CorrelationId = xchange.CorrelationId;
            ArrivalId = xchange.ArrivalId;
            RouteId = xchange.RouteId;
        }

        //retry with reset subscription properties
        public Xchange(Subscription subscription, Xchange xchange, XchangeFile file, Partner gatewayPartner = null,
            GlobalAdapterValuesSet[] globalAdapterValuesSets = null, IReadOnlyDictionary<string, int> groupAttemptCounts = null,
            bool manualRetry = false, PartnerMapping partnerMapping = null, IReadOnlyCollection<Partner> everyPartner = null) :
            this(xchange.DocumentId, subscription.WorkGroup, file, xchange.References)
        {
            ManualRetry = manualRetry;
            SubscriptionId = xchange.SubscriptionId;
            PartnerId = xchange.PartnerId ?? subscription.PartnerId;
            // The pinned version travels with the exchange, so a retry runs the same package.
            MapperId = MapperRefFor(subscription, partnerMapping);
            HandlerId = subscription.HandlerRef;
            MapperProperties = MapperPropertiesFor(subscription, partnerMapping)
                .Fill(gatewayPartner, globalAdapterValuesSets).WithDataSource(subscription.DataSourceId);
            HandlerProperties = (subscription.HandlerProperties ?? new Dictionary<string, string>()).ToDictionary()
                .Fill(gatewayPartner, globalAdapterValuesSets, everyPartner).FillSource(xchange.SourceValues)
                .WithDataSource(subscription.DataSourceId);
            SourceXchangeId = xchange.SourceXchangeId;
            SourceValues = xchange.SourceValues;
            ResponseMessageTypeName = subscription.ResponseMessageTypeName;
            RetryFor = xchange.Id;
            CorrelationId = xchange.CorrelationId;
            ArrivalId = xchange.ArrivalId;
            RouteId = xchange.RouteId;
        }

        public int? SubscriptionId { get; private set; }
        public int? PartnerId { get; private set; }
        public int DocumentId { get; private set; }
        public string HandlerId { get; private set; }
        public string MapperId { get; private set; }
        public IReadOnlyDictionary<string, string> HandlerProperties { get; private set; }
        public IReadOnlyDictionary<string, string> MapperProperties { get; private set; }
        public string[] References { get; private set; }
        public DateTime StartedOn { get; private set; }
        public string InputName { get; private set; }
        public int InputSize { get; private set; }
        public string InputHash { get; private set; }
        public string InputContentType { get; private set; }
        /// <summary>
        /// Where the response went, on exchanges made before Then steps. No longer set or read to
        /// hand anything on: a delivery now runs its subscription's Then steps as they are.
        /// </summary>
        public int? ResponseSubscriptionId { get; private set; }
        public string ResponseMessageTypeName { get; private set; }

        /// <summary>
        /// The exchange whose delivery's response started this one. Only a response subscription's
        /// exchange has one, and a bus gateway's when its message was published as a response;
        /// null everywhere else.
        /// </summary>
        public string SourceXchangeId { get; private set; }

        /// <summary>
        /// What the subscription reads from the input of <see cref="SourceXchangeId"/> - the original
        /// document - by path, as it was when this exchange was created. A path the document had no
        /// value at is left out.
        /// </summary>
        /// <remarks>
        /// Read once and kept rather than looked up when needed, so a retry runs with the same values
        /// as the first attempt, and they outlive the source exchange being archived.
        /// </remarks>
        public IReadOnlyDictionary<string, string> SourceValues { get; private set; }

        public string RetryFor { get; private set; }

        /// <summary>
        /// The <see cref="Arrival"/> this exchange came from. Its retries and the response exchanges
        /// after it carry the same one. Blank on exchanges from before arrivals were recorded, and on
        /// aggregations, which roll up many arrivals.
        /// </summary>
        public string ArrivalId { get; private set; }

        /// <summary>Puts this exchange under an arrival. Set once, when it is created.</summary>
        public void JoinArrival(string arrivalId) => ArrivalId ??= arrivalId;

        /// <summary>
        /// The route that started it: an API gateway's, a bus gateway's, a scheduled job's, or a Then
        /// step. Its retries carry it too. Null for what no route started - by-type subscriptions,
        /// exchanges made by hand, routing exchanges - and for any made before routes were recorded.
        /// Set once, at creation, never updated. Its entry point's checks are what the delivery is
        /// checked against.
        /// </summary>
        public int? RouteId { get; private set; }

        public void FromRoute(int? routeId) => RouteId ??= routeId;

        /// <summary>
        /// The outcome, copied from the result so the Exchanges page and dashboard can find the
        /// unusual exchanges through an index. Blank means success; see <see cref="XchangeStatus"/>.
        /// </summary>
        /// <remarks>
        /// Exchanges from before this column are filled in by a background job. Until it finishes,
        /// the result table stays the one that is read.
        /// </remarks>
        public XchangeStatus? Status { get; private set; }

        /// <summary>
        /// <c>true</c> once a retry of this exchange exists. Blank means not retried; it is never set
        /// back to blank. A copy of "some exchange's <see cref="RetryFor"/> is this one", kept here
        /// for the same reason as <see cref="Status"/>.
        /// </summary>
        public bool? Retried { get; private set; }

        /// <summary>
        /// <c>true</c> when a person asked for this retry, rather than the retry policy scheduling
        /// it. The policy leaves these alone, so pressing Retry never spends the group's shared
        /// budget and never quietly starts an automatic chain behind the person who pressed it.
        /// </summary>
        public bool ManualRetry { get; private set; }

        public string CorrelationId { get; set; }

        /// <summary>
        /// The storage prefix this exchange's files are written under: <c>Bitween:DocumentPrefix</c> as it
        /// stood when the exchange was created, so changing that setting never loses track of files
        /// already written. Null on exchanges from before it was recorded, whose files are under the
        /// prefix that was in use then (<see cref="BitweenOptions.LegacyDocumentPrefix"/>).
        /// </summary>
        public string FilesPrefix { get; private set; }

        /// <summary>Records where this exchange's files go. Set once, before the first file is written.</summary>
        public void StoreFilesUnder(string prefix) => FilesPrefix = prefix;

        /// <summary>
        /// Copies the result's outcome into <see cref="Status"/>. Called with every result saved, in
        /// the same save, so the two never disagree. Matches what the Exchanges page has always called
        /// failed, bad response and success.
        /// </summary>
        public void RecordOutcome(XchangeResult result) =>
            Status = !result.Success ? XchangeStatus.Failed
                : result.ResponseBad ? XchangeStatus.BadResponse
                : null;

        /// <summary>Marks this exchange as retried, when a retry of it is created.</summary>
        public void MarkRetried() => Retried = true;
    }
}