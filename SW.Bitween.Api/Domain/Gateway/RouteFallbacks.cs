using System.Collections.Generic;
using System.Linq;
using SW.PrimitiveTypes;

namespace SW.Bitween.Domain.Gateway;

/// <summary>
/// The rules of a fallback route, the same wherever it is: it takes only what no other route took, so
/// it has no condition of its own, and one starting point has one.
/// </summary>
public static class RouteFallbacks
{
    public const string HasCondition = "FALLBACK_HAS_CONDITION";
    public const string TwoFallbacks = "TWO_FALLBACKS";

    /// <param name="others">The other routes that share the route's starting point.</param>
    /// <param name="where">How the starting point is said: "this gateway", "this job", "this delivery".</param>
    public static void Check(Route route, IEnumerable<Route> others, string where)
    {
        if (!route.Fallback) return;
        if (route.MatchExpression != null || !string.IsNullOrWhiteSpace(route.NamePattern) || route.PartnerMatch != null)
            throw new SWValidationException(HasCondition,
                "A fallback route takes what no other route took, so it has no condition of its own, and can't find its partner by a value.");
        if (others.Any(r => r != route && r.Fallback))
            throw new SWValidationException(TwoFallbacks,
                $"{where} already has a fallback route. Only one can take what nothing else took.");
    }
}
