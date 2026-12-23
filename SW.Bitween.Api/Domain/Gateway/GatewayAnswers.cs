using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Domain.Gateway;

/// <summary>
/// What an API gateway answers when a call runs no route, or runs routes none of which answers its
/// caller: set on the gateway, and per caller.
/// </summary>
public interface IGatewayAnswers
{
    int? NoRouteStatus { get; set; }
    string NoRouteBody { get; set; }
    int? UnansweredStatus { get; set; }
    string UnansweredBody { get; set; }
}

public static class GatewayAnswers
{
    public const int NoRouteDefaultStatus = 422;
    public const string NoRouteDefaultBody = "{\"error\":\"NO_ROUTE\"}";
    public const int UnansweredDefaultStatus = 202;
    public const int BodyMaxLength = 4000;

    /// <summary>The caller's answer, else the gateway's, else the default.</summary>
    public static (int Status, string Body) NoRoute(IGatewayAnswers gateway, IGatewayAnswers caller) =>
        caller?.NoRouteStatus is { } s ? (s, caller.NoRouteBody)
        : gateway?.NoRouteStatus is { } g ? (g, gateway.NoRouteBody)
        : (NoRouteDefaultStatus, NoRouteDefaultBody);

    /// <summary>The caller's answer, else the gateway's, else 202 with the exchange id.</summary>
    public static (int Status, string Body) Unanswered(IGatewayAnswers gateway, IGatewayAnswers caller) =>
        caller?.UnansweredStatus is { } s ? (s, caller.UnansweredBody)
        : gateway?.UnansweredStatus is { } g ? (g, gateway.UnansweredBody)
        : (UnansweredDefaultStatus, null);

    public static GatewayAnswerSettings Read(IGatewayAnswers level) => new()
    {
        NoRoute = level.NoRouteStatus is { } s ? new GatewayAnswer { Status = s, Body = level.NoRouteBody } : null,
        Unanswered = level.UnansweredStatus is { } u ? new GatewayAnswer { Status = u, Body = level.UnansweredBody } : null,
    };

    /// <summary>Replaces both answers; null leaves the level as it is, as a client that doesn't know them sends.</summary>
    public static void Apply(IGatewayAnswers level, GatewayAnswerSettings settings)
    {
        if (settings == null) return;
        foreach (var answer in new[] { settings.NoRoute, settings.Unanswered })
        {
            if (answer == null) continue;
            if (answer.Status is < 200 or > 599)
                throw new SWValidationException("ANSWER_STATUS_INVALID", "An answer's status is an HTTP status code, 200 to 599.");
            if (answer.Body?.Length > BodyMaxLength)
                throw new SWValidationException("ANSWER_BODY_TOO_LONG", $"An answer's body can be at most {BodyMaxLength} characters.");
        }
        level.NoRouteStatus = settings.NoRoute?.Status;
        level.NoRouteBody = settings.NoRoute == null || string.IsNullOrEmpty(settings.NoRoute.Body) ? null : settings.NoRoute.Body;
        level.UnansweredStatus = settings.Unanswered?.Status;
        level.UnansweredBody = settings.Unanswered == null || string.IsNullOrEmpty(settings.Unanswered.Body) ? null : settings.Unanswered.Body;
    }
}
