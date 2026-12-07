using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using SW.Bitween.Domain;
using SW.Bitween.Model;

namespace SW.Bitween.Controllers;

/// <summary>
/// What a sync gateway call is told when the delivery behind it failed. Legacy says 400 whatever
/// happened, which tells the caller its request was wrong: in the lab, orders refused by a warehouse
/// that was down were answered 400 and then delivered by retry minutes later, so the marketplace was
/// told "rejected" about orders that went through. Accurate says what Bitween will do next.
/// </summary>
public static class GatewayFailureAnswers
{
    public record Answer(int Status, object Body);

    /// <summary>The longest <c>detail</c> sent; a destination's error page can be far longer.</summary>
    public const int MaxDetailLength = 4000;

    /// <param name="hasMapper">Whether the subscription maps the message before delivering it.</param>
    /// <param name="mapped">Whether mapping produced an output, so the failure came after it.</param>
    /// <param name="retryOn">When the retry Bitween scheduled is due; null when there is none.</param>
    /// <param name="detail">What went wrong, from <see cref="Detail"/>, for a gateway that shares it; else null.</param>
    public static Answer For(GatewayFailureAnswer mode, string exchangeId, bool hasMapper, bool mapped, DateTime? retryOn,
        string detail = null)
    {
        if (mode == GatewayFailureAnswer.Legacy) return new Answer(400, null);

        // Kept until the destination's retry budget is lifted: Bitween has it, and will try it again.
        if (retryOn >= DelayedRetry.HeldOn)
            return new Answer(202, Body(exchangeId, "held", detail,
                ("error", "The destination has been failing past its retry budget. Bitween keeps the message and tries it again once the destination recovers.")));

        // Bitween has the message and will deliver it again: sending it again would make a second one.
        if (retryOn is { } next)
            return new Answer(202, Body(exchangeId, "retrying", detail, ("nextAttemptOn", next)));

        if (hasMapper && !mapped)
            return new Answer(422, Body(exchangeId, "failed", detail,
                ("error", "The message couldn't be mapped to what the destination takes. It won't be retried.")));

        return new Answer(502, Body(exchangeId, "failed", detail,
            ("error", "The delivery to the destination failed. It won't be retried.")));
    }

    /// <summary>A dictionary, so <c>detail</c> is left out rather than sent as null when it isn't shared.</summary>
    static Dictionary<string, object> Body(string exchangeId, string status, string detail, params (string Name, object Value)[] fields)
    {
        var body = new Dictionary<string, object> { ["exchangeId"] = exchangeId, ["status"] = status };
        foreach (var (name, value) in fields) body[name] = value;
        if (detail != null) body["detail"] = detail;
        return body;
    }

    static readonly Regex StackFrame = new(@"^\s+at \S", RegexOptions.Compiled);
    static readonly Regex TypeName = new(@"^[\w.`+]*Exception:(\s+|$)", RegexOptions.Compiled);

    /// <summary>
    /// What a partner can be shown of a failed exchange's error: the message alone. A result keeps the
    /// whole exception - its type, inner exceptions and stack trace, which name Bitween's code - and
    /// none of that goes out. For an HTTP destination the message is its status and its own body.
    /// </summary>
    public static string Detail(string exception)
    {
        if (string.IsNullOrWhiteSpace(exception)) return null;

        // The message runs until its inner exception, or the first line of a stack trace.
        var lines = exception.Split('\n')
            .Select(l => l.TrimEnd('\r'))
            .TakeWhile(l => !l.TrimStart().StartsWith("--->") && !l.TrimStart().StartsWith("--- End of") && !StackFrame.IsMatch(l));
        var message = TypeName.Replace(string.Join('\n', lines).Trim(), "", 1).Trim();
        if (message.Length == 0) return null;
        return message.Length <= MaxDetailLength ? message : message[..MaxDetailLength] + "…";
    }
}
