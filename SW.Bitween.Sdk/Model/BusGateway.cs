using SW.PrimitiveTypes;
using System.Collections.Generic;

namespace SW.Bitween.Model
{
    public class BusGatewayCreate : IName
    {
        /// <summary>Required; the server rejects a create without it.</summary>
        public string Name { get; set; } = null!;
        public int DocumentId { get; set; }

        /// <summary>Off but kept, with its routes. Messages stop reaching them.</summary>
        public bool Inactive { get; set; }

        /// <summary>
        /// Null is the INTERNAL bus - the only behaviour that existed before, and still the
        /// default. Set it and this gateway is fed by an external broker instead, through the
        /// resident adapter that data source names.
        /// </summary>
        public int? DataSourceId { get; set; }

        /// <summary>
        /// Which queue, topic or subscription on that data source feeds this gateway. Required for
        /// an external gateway; meaningless for the internal bus, where the Document's own
        /// BusMessageTypeName does the routing.
        /// </summary>
        public string? Endpoint { get; set; }

        /// <summary>
        /// Per-gateway overrides passed to the adapter. NOT YET CONSUMED by either bundled
        /// adapter - see BusGateway.EndpointProperties on the entity.
        /// </summary>
        public Dictionary<string, string> EndpointProperties { get; set; } = new();

        /// <summary>What every message is checked against before its routes run. Left out on update, kept.</summary>
        public EntryChecks? Checks { get; set; }
    }

    public class BusGatewayUpdate : BusGatewayCreate
    {
    }

    public class BusGatewayRow : BusGatewayUpdate
    {
        public int Id { get; set; }
        public string DocumentName { get; set; } = null!;

        /// <summary>Null for an internal gateway, which is what the list column reads.</summary>
        public string? DataSourceName { get; set; }

        /// <summary>Health of the connection behind it, so a broken broker is visible on the gateway.</summary>
        public string? DataSourceState { get; set; }
        public int? RoutesCount { get; set; }
        public ICollection<BusGatewayRouteDto> Routes { get; set; } = [];
    }

    public class BusGatewayRouteDto
    {
        public int Id { get; set; }

        /// <summary>Optional label for the route. Null shows its filter instead.</summary>
        public string? Name { get; set; }

        public int SubscriptionId { get; set; }
        public string SubscriptionName { get; set; } = null!;
        public int? PartnerId { get; set; }

        /// <summary>Null alongside a null PartnerId.</summary>
        public string? PartnerName { get; set; }

        /// <summary>Null routes everything on the gateway to this integration.</summary>
        public IPropertyMatchSpecification? MatchExpression { get; set; }

        /// <summary>Runs only when no other route took it. One per gateway; no condition of its own.</summary>
        public bool Fallback { get; set; }

        /// <summary>The route's partner maps its subscription their own way, made in the partner portal.</summary>
        public bool OwnMapping { get; set; }

        /// <summary>The subscription's steps, so every route can be drawn without loading each subscription.</summary>
        public string? MapperId { get; set; }
        public string? HandlerId { get; set; }
        /// <summary>Where its subscription delivers, in a few words: a host and path, a folder, a bucket. Null when it can't be said.</summary>
        public string? DeliveryTarget { get; set; }
        /// <summary>Set only when the subscription's one Then step plainly hands on the reply. See <see cref="Then"/>.</summary>
        public int? ResponseSubscriptionId { get; set; }
        public string? ResponseSubscriptionName { get; set; }
        public string? ResponseMessageTypeName { get; set; }

        /// <summary>Every Then step of the subscription, oldest first, with the names of the response subscriptions they run.</summary>
        public List<ThenStep> Then { get; set; } = new();
    }

    public class BusGatewayRouteCreate
    {
        public const int NameMaxLength = 200;

        /// <summary>Optional label for the route. On an update, null keeps the current one and
        /// an empty string clears it, so callers that never send a name don't wipe one.</summary>
        public string? Name { get; set; }

        /// <summary>An integration that already exists. Exactly one of this and
        /// <see cref="NewIntegration"/> is given.</summary>
        public int? SubscriptionId { get; set; }

        /// <summary>Define the integration here instead of creating it first. It is created
        /// carrying the gateway's own information type, in the same transaction as the route.</summary>
        public InlineIntegrationCreate? NewIntegration { get; set; }

        public int? PartnerId { get; set; }
        public IPropertyMatchSpecification? MatchExpression { get; set; }

        /// <summary>Runs only when no other route took it. One per gateway; no condition of its own.</summary>
        public bool Fallback { get; set; }
    }

    public class BusGatewayRouteUpdate : BusGatewayRouteCreate
    {
        public int RouteId { get; set; }
    }

    /// <summary>Shared by the two gateway kinds: which integration a link points at.</summary>
    public static class GatewayLinkTarget
    {
        public const string BothGiven = "INTEGRATION_AMBIGUOUS";
        public const string NeitherGiven = "INTEGRATION_REQUIRED";
    }

    public class RemoveRouteRequest
    {
        public int RouteId { get; set; }
    }
}
