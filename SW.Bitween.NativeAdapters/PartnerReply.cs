using System.Text.RegularExpressions;

namespace SW.Bitween.NativeAdapters;

/// <summary>What a partner answered, made safe to quote in an error.</summary>
internal static partial class PartnerReply
{
    /// <summary>
    /// The reply with the braces taken off any <c>{{pauseSubscription}}</c> or <c>{{retryAfter:SECONDS}}</c>
    /// in it: only an adapter may ask for a pause or a wait, however a reply is worded. All the braces
    /// around one, as taking off a pair would leave a marker where there were two.
    /// </summary>
    public static string Quoted(string? reply) => reply is null ? "" : Marker().Replace(reply, "$1");

    [GeneratedRegex(@"\{{2,}(pauseSubscription|retryAfter:[0-9]+)\}{2,}", RegexOptions.CultureInvariant)]
    private static partial Regex Marker();
}
