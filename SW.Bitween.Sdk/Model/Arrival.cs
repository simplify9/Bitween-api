using System;

namespace SW.Bitween.Model
{
    /// <summary>
    /// One thing that came into Bitween - an API gateway call, a bus or broker message, an item a
    /// scheduled job picked up, a partner endpoint call, or an exchange created by hand - with how its
    /// deliveries went. Returned by <c>GET /api/arrivals</c> and <c>GET /api/arrivals/{id}</c>.
    /// </summary>
    public class ArrivalRow
    {
        public string Id { get; set; }

        /// <summary>
        /// What it came in through: <c>ApiGateway</c>, <c>InternalBus</c>, <c>Broker</c>,
        /// <c>ScheduledJob</c>, <c>PartnerEndpoint</c>, <c>ByHand</c> or <c>Rehearsal</c>. <c>Exchange</c>
        /// on the grouped list is an exchange from before arrivals were recorded, listed on its own.
        /// </summary>
        public string Kind { get; set; }

        /// <summary>
        /// Set only on a <c>Exchange</c> row: the exchange it is. <see cref="Id"/> is the same.
        /// </summary>
        public string XchangeId { get; set; }

        /// <summary>The API gateway, the broker's bus gateway, or the scheduled job.</summary>
        public int? EntryId { get; set; }
        public string EntryName { get; set; }

        public int DocumentId { get; set; }
        public string DocumentName { get; set; }
        public int? PartnerId { get; set; }
        public string PartnerName { get; set; }
        public DateTime ReceivedOn { get; set; }
        public string InputName { get; set; }
        public int InputSize { get; set; }
        public string CorrelationId { get; set; }

        /// <summary>
        /// The worst of its exchanges' latest attempts: <c>Failed</c>, <c>BadResponse</c>,
        /// <c>OnHold</c>, <c>Processing</c>, <c>Success</c>, or <c>NoRoute</c> when nothing matched it.
        /// </summary>
        public string Status { get; set; }

        /// <summary>Its deliveries: exchanges that ran a subscription, latest attempt only.</summary>
        public int Deliveries { get; set; }
        public int Failed { get; set; }
        public int BadResponse { get; set; }
        public int Processing { get; set; }

        /// <summary>Deliveries waiting for a paused subscription. Not exchanges yet.</summary>
        public int OnHold { get; set; }
    }
}
