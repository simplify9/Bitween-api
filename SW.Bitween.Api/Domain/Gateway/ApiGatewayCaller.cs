using System;
using System.Collections.Generic;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Domain.Gateway;

/// <summary>
/// A partner allowed to call an API gateway, with what it sends and how its calls are answered. What
/// a call runs is the gateway's routes for that caller; see <see cref="Route.Callers"/>.
/// </summary>
public class ApiGatewayCaller : IAudited, ISyncAnswerLevel, IGatewayAnswers
{
    public ApiGateway ApiGateway { get; set; }
    public int ApiGatewayId { get; set; }
    public Partner Partner { get; set; }
    public int PartnerId { get; set; }

    /// <summary>
    /// The information type this partner's calls carry: what the schema check, duplicate detection and
    /// route conditions read them as. A route runs only subscriptions of its callers' types.
    /// </summary>
    public Document Document { get; set; }
    public int DocumentId { get; set; }

    /// <summary>Null follows the level above; see <see cref="SyncAnswerLevels"/>.</summary>
    public SyncErrorDetail? ErrorDetail { get; set; }

    /// <summary>Null follows the level above; see <see cref="SyncAnswerLevels"/>.</summary>
    public int? LongestSyncWaitSeconds { get; set; }

    /// <summary>Null follows the gateway; see <see cref="GatewayAnswers"/>.</summary>
    public int? NoRouteStatus { get; set; }
    public string NoRouteBody { get; set; }
    public int? UnansweredStatus { get; set; }
    public string UnansweredBody { get; set; }

    /// <summary>Whether the schema is checked on its calls; null does as the gateway does.</summary>
    public bool? SchemaCheck { get; set; }

    /// <summary>How its own rules sit with the gateway's.</summary>
    public CheckRulesMode RulesMode { get; set; }

    /// <summary>Its own rules, for Add and Replace.</summary>
    public List<CheckRule> CheckRules { get; set; } = new();

    public DateTime CreatedOn { get; set; }
    public string CreatedBy { get; set; }
    public DateTime? ModifiedOn { get; set; }
    public string ModifiedBy { get; set; }
}

/// <summary>A partner a route on an API gateway is for. A route with none is for every caller.</summary>
public class RouteCaller
{
    public Route Route { get; set; }
    public int RouteId { get; set; }
    public Partner Partner { get; set; }
    public int PartnerId { get; set; }
}
