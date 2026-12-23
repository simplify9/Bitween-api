using System.Collections.Generic;
using SW.PrimitiveTypes;

namespace SW.Bitween.Domain
{
    public class OnHoldXchange:BaseEntity
    {
        private OnHoldXchange(){}
        public OnHoldXchange(Subscription subscription, string data, string fileName = null, bool badData = false, string[] references = null,
            int? partnerId = null, string correlationId = null, XchangeSource source = null, string arrivalId = null,
            int? routeId = null)
        {
            References = references ?? new string[] { };
            SubscriptionId = subscription.Id;
            FileName = fileName;
            Data = data;
            BadData = badData;
            PartnerId = partnerId;
            CorrelationId = correlationId;
            SourceXchangeId = source?.XchangeId;
            SourceValues = source?.Values;
            ArrivalId = arrivalId;
            RouteId = routeId;
        }
        public int SubscriptionId { get; private set; }
        
        public string FileName { get;private set; }

        public string Data { get; private set;}

        public bool BadData { get; private set;}
        public string[] References { get; private set; }

        /// <summary>
        /// The partner to run as once released, when it is not the subscription's own - a response
        /// runs as the partner of the subscription that fed it. Null means the subscription's own.
        /// </summary>
        public int? PartnerId { get; private set; }

        public string CorrelationId { get; private set; }

        /// <summary>See <see cref="Xchange.SourceXchangeId"/>.</summary>
        public string SourceXchangeId { get; private set; }

        /// <summary>The source values to run with once released. See <see cref="Xchange.SourceValues"/>.</summary>
        public IReadOnlyDictionary<string, string> SourceValues { get; private set; }

        /// <summary>The arrival the exchange it becomes belongs to. See <see cref="Xchange.ArrivalId"/>.</summary>
        public string ArrivalId { get; private set; }

        /// <summary>The route that started the exchange it becomes. See <see cref="Xchange.RouteId"/>.</summary>
        public int? RouteId { get; private set; }

        /// <summary>What the exchange it becomes is handed, once released.</summary>
        public XchangeSource Source => SourceXchangeId == null ? null : new(SourceXchangeId, SourceValues);
    }
}