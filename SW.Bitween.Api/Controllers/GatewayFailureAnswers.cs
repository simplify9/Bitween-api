using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Encodings.Web;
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
    /// What the destination itself said, as the built-in HTTP handler records it: "500: InternalServerError: body".
    /// </summary>
    static readonly Regex DestinationAnswered = new(@"^System\.Exception: \d{3}: ", RegexOptions.Compiled);

    /// <summary>That the destination couldn't be reached or didn't answer in time; the message names its address.</summary>
    static readonly Regex Unreachable = new(@"^(System\.TimeoutException|System\.Net\.Http\.HttpRequestException): ",
        RegexOptions.Compiled);

    /// <summary>The mask a secret value is replaced with.</summary>
    public const string Masked = "••••";

    /// <summary>
    /// What a partner is shown of a failed exchange's error, as the gateway's levels choose. Never the
    /// stack trace or the exceptions' type names, which name Bitween's code; the exchange keeps them all.
    /// <see cref="SyncErrorDetail.DestinationAnswer"/> is only what the destination said, or that it
    /// couldn't be reached. <see cref="SyncErrorDetail.FullMessage"/> is any error's message, inner
    /// exceptions' too - a mapping error's carries the rendered document - with every one of
    /// <paramref name="secrets"/> masked.
    /// </summary>
    /// <param name="secrets">The values marked secret on the partner and in global values.</param>
    public static string Detail(string exception, SyncErrorDetail mode, IEnumerable<string> secrets = null)
    {
        if (mode == SyncErrorDetail.None || string.IsNullOrWhiteSpace(exception)) return null;
        if (mode == SyncErrorDetail.DestinationAnswer
            && !(DestinationAnswered.IsMatch(exception) || Unreachable.IsMatch(exception))) return null;

        var message = mode == SyncErrorDetail.FullMessage ? WholeMessage(exception) : OuterMessage(exception);
        message = Mask(message, secrets);
        if (message.Length == 0) return null;
        // The ellipsis counts towards the cap.
        return message.Length <= MaxDetailLength ? message : message[..(MaxDetailLength - 1)] + "…";
    }

    /// <summary>The outer exception's message: until its inner exception, or the first line of a stack trace.</summary>
    static string OuterMessage(string exception)
    {
        var lines = exception.Split('\n')
            .Select(l => l.TrimEnd('\r'))
            .TakeWhile(l => !l.TrimStart().StartsWith("--->") && !l.TrimStart().StartsWith("--- End of") && !StackFrame.IsMatch(l));
        return TypeName.Replace(string.Join('\n', lines).Trim(), "", 1).Trim();
    }

    /// <summary>Every exception's message, outer first, each on its own line, with the stack traces and type names dropped.</summary>
    static string WholeMessage(string exception)
    {
        var lines = new List<string>();
        foreach (var raw in exception.Split('\n'))
        {
            var line = raw.TrimEnd('\r');
            var trimmed = line.TrimStart();
            if (StackFrame.IsMatch(line) || trimmed.StartsWith("--- End of")) continue;
            // An inner exception starts its own line: " ---> System.Net.Sockets.SocketException (61): Connection refused".
            if (trimmed.StartsWith("--->"))
                line = InnerTypeName.Replace(trimmed["--->".Length..].TrimStart(), "", 1);
            lines.Add(line);
        }
        return TypeName.Replace(string.Join('\n', lines).Trim(), "", 1).Trim();
    }

    static readonly Regex InnerTypeName = new(@"^[\w.`+]*Exception( \([^)]*\))?:\s*", RegexOptions.Compiled);

    /// <summary>
    /// Each secret, and each as JSON writes it, which a rendered document holds it as when it has a quote
    /// or backslash. Longest first, so one containing another is masked whole. Values of fewer than four
    /// characters are left: masking them would garble the message without hiding anything worth hiding.
    /// </summary>
    static string Mask(string message, IEnumerable<string> secrets)
    {
        if (secrets == null) return message;
        var forms = secrets
            .Where(v => v is { Length: >= 4 })
            .SelectMany(v => new[] { v, System.Text.Json.JsonEncodedText.Encode(v, JavaScriptEncoder.UnsafeRelaxedJsonEscaping).ToString() })
            .Distinct()
            .OrderByDescending(v => v.Length);
        foreach (var value in forms) message = message.Replace(value, Masked, StringComparison.Ordinal);
        return message;
    }
}
