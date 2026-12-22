using SW.PrimitiveTypes;
using System.Collections.Generic;

namespace SW.Bitween.Model
{
    public class ApiGatewayCreate : IName
    {
        /// <summary>Both required; the server rejects a create without them.</summary>
        public string Name { get; set; } = null!;

        public string UrlName { get; set; } = null!;

        /// <summary>Off but kept, with its partner attachments. Calls to it are refused.</summary>
        public bool Inactive { get; set; }

        /// <summary>
        /// How callers prove who they are. Left out on create, the gateway takes partner keys;
        /// left out on update, it keeps what it has - so a save that only renames or pauses the
        /// gateway can't quietly switch it back to partner keys.
        /// </summary>
        public ApiGatewayAuthentication? Authentication { get; set; }

        /// <summary>
        /// What a sync call is told when its delivery fails. Left out on create, a new gateway answers
        /// Accurate; left out on update, it keeps what it has. Gateways made before this existed answer
        /// Legacy, as they always did.
        /// </summary>
        public GatewayFailureAnswer? FailureAnswer { get; set; }

        /// <summary>
        /// How sync calls are answered at this gateway; each value left empty follows Settings. Left
        /// out on update, the gateway keeps what it has.
        /// </summary>
        public SyncAnswerSettings? SyncAnswers { get; set; }

        /// <summary>
        /// What a call is answered when it runs no route, or no route that answers its caller. Left out
        /// on update, the gateway keeps what it has; each answer left empty answers the default.
        /// </summary>
        public GatewayAnswerSettings? Answers { get; set; }

        /// <summary>What every call is checked against before any route runs. Left out on update, kept.</summary>
        public EntryChecks? Checks { get; set; }
    }

    /// <summary>A status and an optional body an API gateway answers a call with.</summary>
    public class GatewayAnswer
    {
        /// <summary>200 to 599.</summary>
        public int Status { get; set; }
        public string? Body { get; set; }
    }

    /// <summary>
    /// What an API gateway answers in the two cases its routes don't: set on the gateway, and per caller.
    /// Empty follows the level above: the caller's the gateway's, the gateway's the default.
    /// </summary>
    public class GatewayAnswerSettings
    {
        /// <summary>No route ran for the call. Default 422 <c>{"error":"NO_ROUTE"}</c>; the call is kept as an arrival.</summary>
        public GatewayAnswer? NoRoute { get; set; }

        /// <summary>Routes ran, but none answers this caller. A /sync call gets it at once; default 202 with the exchange id.</summary>
        public GatewayAnswer? Unanswered { get; set; }
    }

    /// <summary>A partner allowed to call an API gateway.</summary>
    public class ApiGatewayCallerCreate
    {
        public int PartnerId { get; set; }

        /// <summary>The information type its calls carry. Routes for it run subscriptions of this type.</summary>
        public int DocumentId { get; set; }

        /// <summary>Its own sync answers on this gateway; empty values follow the partner's. Left out on update, kept.</summary>
        public SyncAnswerSettings? SyncAnswers { get; set; }

        /// <summary>Its own no-route and unanswered answers; empty follows the gateway's. Left out on update, kept.</summary>
        public GatewayAnswerSettings? Answers { get; set; }

        /// <summary>Its checks over the gateway's. Left out on update, kept.</summary>
        public CallerChecks? Checks { get; set; }
    }

    public class ApiGatewayCallerDto : ApiGatewayCallerCreate
    {
        public string PartnerName { get; set; } = null!;
        public string DocumentName { get; set; } = null!;
        /// <summary>Null when the partner has none, and so can't call a JWT gateway.</summary>
        public string? PartnerLoginIdentity { get; set; }
    }

    /// <summary>
    /// A route on an API gateway: which callers it is for, when it runs, and the subscription it runs.
    /// Every route a call matches runs, under the call's one arrival.
    /// </summary>
    public class ApiGatewayRouteCreate
    {
        /// <summary>Optional label. On an update, null keeps the current one and "" clears it.</summary>
        public string? Name { get; set; }

        /// <summary>An integration that already exists. Exactly one of this and <see cref="NewIntegration"/> is given.</summary>
        public int? SubscriptionId { get; set; }

        /// <summary>Define the integration here, created as a GatewayApiCall in the same transaction as the route.</summary>
        public InlineIntegrationCreate? NewIntegration { get; set; }

        /// <summary>The callers it is for, by partner id. Empty is every caller.</summary>
        public List<int> Callers { get; set; } = new();

        /// <summary>Its result answers a /sync call from its callers. At most one such route per caller.</summary>
        public bool AnswersCaller { get; set; }

        /// <summary>Kept but runs nothing.</summary>
        public bool Inactive { get; set; }

        /// <summary>Whose {{partner.…}} values it runs with; null runs as the caller.</summary>
        public int? PartnerId { get; set; }

        /// <summary>Over the call's promoted properties; null runs on every call.</summary>
        public IPropertyMatchSpecification? MatchExpression { get; set; }

        /// <summary>
        /// Runs only when no other route of the caller took the call. One per caller; no condition
        /// of its own. It can be the route that answers the caller.
        /// </summary>
        public bool Fallback { get; set; }

        /// <summary>
        /// With <see cref="AnswersCaller"/>: other routes answering any of its callers stop answering,
        /// in the same save, instead of the save being refused.
        /// </summary>
        public bool TakeAnswer { get; set; }
    }

    public class ApiGatewayRouteUpdate : ApiGatewayRouteCreate
    {
        public int RouteId { get; set; }
    }

    public class ApiGatewayRouteDto : ApiGatewayRouteCreate
    {
        public int Id { get; set; }
        public string SubscriptionName { get; set; } = null!;
        public string? PartnerName { get; set; }

        /// <summary>The information type its subscription carries.</summary>
        public int DocumentId { get; set; }

        /// <summary>A caller it is for maps its subscription their own way, made in the partner portal.</summary>
        public bool OwnMapping { get; set; }

        /// <summary>The subscription's steps, so every route can be drawn without loading each subscription.</summary>
        public string? ValidatorId { get; set; }
        public string? MapperId { get; set; }
        public string? HandlerId { get; set; }
        /// <summary>Where its subscription delivers, in a few words: a host and path, a folder, a bucket. Null when it can't be said.</summary>
        public string? DeliveryTarget { get; set; }
        public string? ResponseMessageTypeName { get; set; }
        public List<ThenStep> Then { get; set; } = new();
    }

    public class RemoveApiGatewayCallerRequest
    {
        public int PartnerId { get; set; }
    }

    /// <summary>
    /// How a partner's sync gateway calls are answered, at one level: Settings, a gateway, a partner,
    /// or a partner on one gateway. The most specific level that sets a value wins; null follows the
    /// level above.
    /// </summary>
    public class SyncAnswerSettings
    {
        /// <summary>What a failed answer says about the error, as <c>detail</c>. Only on a gateway with clear (Accurate) answers.</summary>
        public SyncErrorDetail? ErrorDetail { get; set; }

        /// <summary>The longest a /sync call waits for its result before answering 202, 1 to 900.</summary>
        public int? LongestWaitSeconds { get; set; }
    }

    /// <summary>What a failed sync answer says about the error, as <c>detail</c>, on a gateway with clear answers.</summary>
    public enum SyncErrorDetail
    {
        /// <summary>Nothing: the exchange id and a short reason. The partner asks for the rest.</summary>
        None = 0,

        /// <summary>
        /// What the destination answered - its status and its own error body - or that it couldn't be
        /// reached. Any other error, such as a mapping error, says nothing.
        /// </summary>
        DestinationAnswer = 1,

        /// <summary>
        /// The error's message, as staff read it on the exchange, for any error - mapping errors too, whose
        /// message holds the rendered document. Never the stack trace, and values marked secret on the
        /// partner or in global values are masked; other values are not.
        /// </summary>
        FullMessage = 2,
    }

    /// <summary>What a sync gateway call is told when the delivery behind it fails.</summary>
    public enum GatewayFailureAnswer
    {
        /// <summary>400 with no body, whatever happened: what every gateway answered before.</summary>
        Legacy = 0,

        /// <summary>
        /// 202 when Bitween has scheduled a retry (it has the message: don't send it again), 422 when
        /// the message couldn't be mapped, 502 when the delivery failed and won't be retried. Each with
        /// the exchange id and a short reason.
        /// </summary>
        Accurate = 1,
    }

    /// <summary>How the callers of an API gateway prove who they are.</summary>
    public enum GatewayAuthMethod
    {
        /// <summary>A key issued on the partner's page, sent in any of the ways partner keys go.</summary>
        PartnerKey = 0,

        /// <summary>A token signed by a login server the gateway trusts, sent as a bearer token.</summary>
        Jwt = 1,

        /// <summary>
        /// A signature over the request body, made with a secret the partner shares with the caller:
        /// how webhook senders that can't add a key or a token prove who they are.
        /// </summary>
        Signature = 2,
    }

    /// <summary>How a signed gateway call carries its signature.</summary>
    public enum GatewaySignatureScheme
    {
        /// <summary>
        /// The header holds HMAC-SHA256 of the body, hex or base64, optionally after <c>sha256=</c>.
        /// </summary>
        HmacSha256 = 0,

        /// <summary>
        /// The header holds <c>t={unix seconds},v1={hex}</c>, where the hex is HMAC-SHA256 of
        /// <c>{t}.{body}</c>. A call whose <c>t</c> is further from now than the tolerance is refused.
        /// </summary>
        TimestampedHmacSha256 = 1,
    }

    public class ApiGatewayAuthentication
    {
        public GatewayAuthMethod Method { get; set; }

        /// <summary>
        /// Partner keys only: the header partners send their key in, overriding the system-wide
        /// one. Empty uses that. <c>partnerkey</c> is accepted either way.
        /// </summary>
        public string? KeyHeader { get; set; }

        /// <summary>
        /// JWT only: the login server, exactly as its tokens name it in <c>iss</c>. Its public
        /// keys are read from <c>{issuer}/.well-known/openid-configuration</c>.
        /// </summary>
        public string? Issuer { get; set; }

        /// <summary>
        /// JWT only: the <c>aud</c> a token must carry, so a token the same login server issued
        /// for some other system is refused.
        /// </summary>
        public string? Audience { get; set; }

        /// <summary>JWT only: the claim holding a partner's login server identity; <c>sub</c> when empty.</summary>
        public string? PartnerClaim { get; set; }

        /// <summary>Signature only: the header the signature comes in. Required.</summary>
        public string? SignatureHeader { get; set; }

        /// <summary>Signature only: how the header is written and what is signed.</summary>
        public GatewaySignatureScheme? SignatureScheme { get; set; }

        /// <summary>
        /// Signature only: the partner property holding the secret the caller signs with, best marked
        /// secret on the partner. The caller is the attached partner whose secret makes the signature.
        /// </summary>
        public string? SignatureSecretProperty { get; set; }

        /// <summary>
        /// Signature, timestamped scheme only: how far the signed time may be from now, in seconds.
        /// 300 when empty.
        /// </summary>
        public int? SignatureToleranceSeconds { get; set; }
    }

    public class ApiGatewayRow : ApiGatewayUpdate
    {
        public int Id { get; set; }
        public int? PartnersCount { get; set; }

        /// <summary>
        /// Detail only: the system-wide key header, which applies while
        /// <see cref="ApiGatewayAuthentication.KeyHeader"/> is empty.
        /// </summary>
        public string? DefaultKeyHeader { get; set; }

        /// <summary>Detail only: Settings' values, which apply where no level sets its own.</summary>
        public SyncAnswerSettings? DefaultSyncAnswers { get; set; }

        /// <summary>Detail only: the partners allowed to call it.</summary>
        public List<ApiGatewayCallerDto> Callers { get; set; } = new();

        /// <summary>Detail only: what calls run.</summary>
        public List<ApiGatewayRouteDto> Routes { get; set; } = new();
    }

    public class ApiGatewayUpdate : ApiGatewayCreate
    {
        /// <summary>
        /// Read only, as before routes: one row per caller, naming the subscription whose result answers
        /// it. Kept for clients written against attachments; see <see cref="ApiGatewayRow.Routes"/> for
        /// everything a call runs.
        /// </summary>
        public ICollection<ApiGatewayPartnerDto> Partners { get; set; } = [];
    }

    public class ApiGatewayPartnerDto
    {
        public int PartnerId { get; set; }
        public int SubscriptionId { get; set; }
        public string PartnerName { get; set; } = null!;
        public string SubscriptionName { get; set; } = null!;

        /// <summary>Null when the partner has none, and so can't call a JWT gateway.</summary>
        public string? PartnerLoginIdentity { get; set; }

        /// <summary>The partner maps this subscription their own way, made in the partner portal.</summary>
        public bool OwnMapping { get; set; }

        /// <summary>This partner's own sync answers on this gateway; empty values follow the partner's.</summary>
        public SyncAnswerSettings? SyncAnswers { get; set; }
    }

    public class ApiGatewayPartnerCreate
    {
        public int PartnerId { get; set; }

        /// <summary>An integration that already exists. Exactly one of this and
        /// <see cref="NewIntegration"/> is given.</summary>
        public int? SubscriptionId { get; set; }

        /// <summary>Define the integration here instead of creating it first. It is created as a
        /// GatewayApiCall in the same transaction as the attachment.</summary>
        public InlineIntegrationCreate? NewIntegration { get; set; }

        /// <summary>
        /// How this partner's sync calls to this gateway are answered; empty values follow the
        /// partner's own. Left out on update, the attachment keeps what it has.
        /// </summary>
        public SyncAnswerSettings? SyncAnswers { get; set; }
    }

    public class SearchApiGatewayAttachmentsModel
    {
        public int ApiGatewayId { get; set; }
        /// <summary>Optional filter; null matches everything.</summary>
        public string? Search { get; set; }
        public int? Offset { get; set; }
        public int? Limit { get; set; }
    }
}

