using System;
using System.Collections.Generic;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Domain.Gateway;

public class ApiGateway : BaseEntity, IAudited, ISyncAnswerLevel, IGatewayAnswers, IEntryChecks
{
    /// <summary>Whether the information type's schema is checked on what arrives here.</summary>
    public bool SchemaCheck { get; set; } = true;

    /// <summary>Rules everything arriving here must meet, besides the schema.</summary>
    public List<CheckRule> CheckRules { get; set; } = new();

    public string Name { get; set; }
    public string UrlName { get; set; }

    /// <summary>
    /// Turns the gateway off without deleting it. Deleting is the only alternative today,
    /// and it takes the partner attachments with it - so a gateway that needs stopping for
    /// an afternoon gets rebuilt by hand afterwards, or left running.
    /// </summary>
    public bool Inactive { get; set; }

    /// <summary>
    /// Chosen by the gateway, not by the caller: once there is more than one way in, the gateway
    /// has to say which it speaks before anything is looked up. A JWT gateway refuses partner keys.
    /// </summary>
    public GatewayAuthMethod AuthMethod { get; set; }

    /// <summary>
    /// The header this gateway's partners send their key in, when it isn't the system-wide one.
    /// Null uses that. <c>partnerkey</c> is accepted either way.
    /// </summary>
    public string PartnerKeyHeader { get; set; }

    /// <summary>JWT only. See <see cref="ApiGatewayAuthentication"/> for what each one means.</summary>
    public string JwtIssuer { get; set; }
    public string JwtAudience { get; set; }
    public string JwtPartnerClaim { get; set; }

    /// <summary>Signature only. See <see cref="ApiGatewayAuthentication"/> for what each one means.</summary>
    public string SignatureHeader { get; set; }
    public GatewaySignatureScheme SignatureScheme { get; set; }
    public string SignatureSecretProperty { get; set; }
    public int? SignatureToleranceSeconds { get; set; }

    /// <summary>
    /// What a sync call is told when the delivery behind it fails. Legacy (400, no body) for gateways
    /// made before this existed: a caller may be written against it.
    /// </summary>
    public GatewayFailureAnswer FailureAnswer { get; set; }

    /// <summary>Null follows the level above; see <see cref="SyncAnswerLevels"/>.</summary>
    public SyncErrorDetail? ErrorDetail { get; set; }

    /// <summary>Null follows the level above; see <see cref="SyncAnswerLevels"/>.</summary>
    public int? LongestSyncWaitSeconds { get; set; }

    /// <summary>Null answers the default; see <see cref="GatewayAnswers"/>.</summary>
    public int? NoRouteStatus { get; set; }
    public string NoRouteBody { get; set; }
    public int? UnansweredStatus { get; set; }
    public string UnansweredBody { get; set; }

    /// <summary>The partners allowed to call it.</summary>
    public ICollection<ApiGatewayCaller> Callers { get; set; }

    /// <summary>What a call runs: every route for its caller whose condition it meets.</summary>
    public ICollection<Route> Routes { get; set; }
    public DateTime CreatedOn { get; set; }
    public string CreatedBy { get; set; }
    public DateTime? ModifiedOn { get; set; }
    public string ModifiedBy { get; set; }
}