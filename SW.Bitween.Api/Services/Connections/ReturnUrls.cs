using System;
using System.Collections.Generic;
using System.Linq;

namespace SW.Bitween.Services.Connections;

/// <summary>
/// The addresses an app may have people sent back to after approving a connection it started
/// (<see cref="ConnectionTokens.StartApprovalAsync"/>): the <c>Bitween:ConnectionReturnUrls</c>
/// allow-list, set per installation.
/// </summary>
/// <remarks>
/// <para>
/// An entry is an origin, optionally with a path: <c>https://app.example.com</c> allows any page of
/// that origin, <c>https://app.example.com/settings/mail</c> that page and the pages under it. The
/// scheme, host and port must be the same; the path matches whole segments, so
/// <c>/settings/mail</c> doesn't allow <c>/settings/mailbox</c>. A return address may carry a query
/// (the app's own state, say); a fragment or a user name is refused.
/// </para>
/// <para>
/// https only, or http to this machine itself, as a connection's own provider addresses. Without
/// the list nothing is allowed, so an installation that never sets it has no open redirect.
/// </para>
/// </remarks>
public static class ReturnUrls
{
    /// <summary>The allow-list as the Settings page writes it: separated by commas, spaces or lines.</summary>
    public static string[] Parse(string value)
    {
        var entries = (value ?? "").Split([',', '\n', '\r', ' ', '\t'], StringSplitOptions.RemoveEmptyEntries);
        foreach (var entry in entries)
            if (Entry(entry) is null)
                throw new FormatException($"'{entry}' isn't an https address with no query or fragment, such as https://app.example.com/settings.");
        return entries;
    }

    /// <summary>
    /// <paramref name="returnUrl"/> as it will be redirected to, when the allow-list allows it;
    /// otherwise null. What's checked is what's sent: the address as parsed and normalised.
    /// </summary>
    public static Uri Allowed(string returnUrl, IEnumerable<string> allowList)
    {
        if (!Uri.TryCreate(returnUrl?.Trim(), UriKind.Absolute, out var uri) || !IsSafeScheme(uri)
            || uri.UserInfo.Length > 0 || uri.Fragment.Length > 0)
            return null;
        return (allowList ?? []).Select(Entry).Any(entry => entry is not null && Matches(entry, uri)) ? uri : null;
    }

    static Uri Entry(string entry) =>
        Uri.TryCreate(entry?.Trim(), UriKind.Absolute, out var uri) && IsSafeScheme(uri)
        && uri.UserInfo.Length == 0 && uri.Query.Length == 0 && uri.Fragment.Length == 0
            ? uri
            : null;

    static bool IsSafeScheme(Uri uri) =>
        uri.Scheme == Uri.UriSchemeHttps || (uri.Scheme == Uri.UriSchemeHttp && uri.IsLoopback);

    static bool Matches(Uri entry, Uri uri)
    {
        if (!string.Equals(entry.Scheme, uri.Scheme, StringComparison.OrdinalIgnoreCase)
            || !string.Equals(entry.IdnHost, uri.IdnHost, StringComparison.OrdinalIgnoreCase)
            || entry.Port != uri.Port)
            return false;
        var prefix = entry.AbsolutePath.TrimEnd('/');
        var path = uri.AbsolutePath;
        return prefix.Length == 0
               || string.Equals(path.TrimEnd('/'), prefix, StringComparison.Ordinal)
               || path.StartsWith(prefix + "/", StringComparison.Ordinal);
    }
}
