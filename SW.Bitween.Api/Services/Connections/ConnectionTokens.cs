using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using SW.Bitween.Domain.Connections;
using SW.PrimitiveTypes;

namespace SW.Bitween.Services.Connections;

/// <summary>A connection that can't give a token now: not authorized, refused by the provider, or unreachable.</summary>
public class ConnectionException(string message) : BitweenException(message);

/// <summary>
/// The access tokens of <see cref="Connection"/>s: asked for, renewed before they expire, rotated
/// when the provider rotates them, and put into adapter settings that refer to them.
/// </summary>
/// <remarks>
/// <para>
/// Works in a scope of its own, so renewing a token never saves whatever the caller - an exchange
/// half way through - has pending in its own context.
/// </para>
/// <para>
/// Token writes go through <c>ExecuteUpdate</c>, past the change tracker, so a renewal every hour
/// isn't an audit entry; adding, editing and authorizing a connection are.
/// </para>
/// </remarks>
public class ConnectionTokens(IServiceScopeFactory scopes, SealedState sealedState, IHttpContextAccessor httpContextAccessor,
    FileLinks fileLinks, BitweenOptions options, ILogger<ConnectionTokens> logger)
{
    public const string CallbackPath = "/oauth-callback";
    public const string FlowCookie = "bitween_connection";
    const string FlowPurpose = "bitween:connection-flow:v1";
    static readonly TimeSpan FlowLifetime = TimeSpan.FromMinutes(10);

    /// <summary>A token good for less than this is renewed first, so it can't expire while the adapter uses it.</summary>
    static readonly TimeSpan Margin = TimeSpan.FromSeconds(120);

    /// <summary>How long one node may hold the right to renew before another may take it over.</summary>
    static readonly TimeSpan RenewalLease = TimeSpan.FromSeconds(30);

    /// <summary><c>{{connections.NAME.FIELD}}</c>.</summary>
    static readonly Regex Reference = new(@"\{\{connections\.([A-Za-z0-9_-]+)\.([A-Za-z]+)\}\}", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    /// <summary>
    /// Marks a connection reference as text to pass on, not to resolve: a character from the
    /// private-use area, between the braces and the word, that nobody types and no reference holds.
    /// </summary>
    const char LiteralMark = '\uE000';

    static readonly Regex Opening = new(@"\{\{(?=connections\.)", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    static readonly Regex MarkedOpening = new(@"\{\{\uE000(?=connections\.)", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    /// <summary>
    /// <paramref name="value"/> with anything that reads as a connection reference kept as the text
    /// it is. For values that come from outside the configuration - a document's own values, a
    /// property a partner's people may change - before they are put into a setting: a reference
    /// written there would otherwise get a live access token, sent wherever that setting goes.
    /// <see cref="Restore"/> gives the text back as it was written, after the real references are
    /// resolved.
    /// </summary>
    public static string Literal(string value) =>
        value == null || value.IndexOf("{{connections.", StringComparison.OrdinalIgnoreCase) < 0
            ? value
            : Opening.Replace(value, "{{" + LiteralMark);

    /// <summary>
    /// <paramref name="properties"/> with what <see cref="Literal"/> marked written as it first was:
    /// the same dictionary, untouched, when nothing is marked. After <see cref="ResolveAsync"/>, so
    /// what comes back is never resolved.
    /// </summary>
    public static IDictionary<string, string> Restore(IDictionary<string, string> properties)
    {
        if (properties == null || !properties.Values.Any(v => v != null && v.Contains(LiteralMark))) return properties;

        var restored = new Dictionary<string, string>(properties.Count);
        foreach (var (key, value) in properties)
            restored[key] = value == null ? null : MarkedOpening.Replace(value, "{{");
        return restored;
    }

    /// <summary>
    /// Anything written as a connection reference, <c>.accessToken2</c> and <c>.access_token</c> too: what
    /// a save checks, so a typo is refused rather than handed to the adapter as it is written.
    /// </summary>
    static readonly Regex Candidate = new(@"\{\{connections\.([^.{}]+)\.([^{}]+)\}\}", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(30) };

    /// <summary>For tests: answers in place of the network, as <see cref="OidcSignIn"/>'s does.</summary>
    internal static Func<HttpMessageHandler> HandlerOverride { get; set; }

    static HttpClient Client => HandlerOverride is { } handler ? new HttpClient(handler()) : Http;

    /// <summary>Whether any of <paramref name="values"/> refers to a connection.</summary>
    public static bool Refers(IEnumerable<string> values) => values?.Any(v => v != null && Reference.IsMatch(v)) == true;

    /// <summary>The connection names <paramref name="values"/> refer to.</summary>
    public static IEnumerable<string> NamesIn(IEnumerable<string> values) =>
        (values ?? []).Where(v => v != null).SelectMany(v => Reference.Matches(v).Select(m => m.Groups[1].Value.ToLowerInvariant())).Distinct();

    /// <summary>Each connection reference in <paramref name="values"/>, well formed or not: as written, the connection it names, and what it asks for.</summary>
    public static IEnumerable<(string Text, string Name, string Field)> ReferencesIn(IEnumerable<string> values) =>
        (values ?? []).Where(v => v != null).SelectMany(v => Candidate.Matches(v).Select(m => (m.Value, m.Groups[1].Value, m.Groups[2].Value)));

    /// <summary>Whether a reference may ask a connection for <paramref name="field"/>: its access token, or the header made of it.</summary>
    public static bool IsField(string field) =>
        string.Equals(field, "accessToken", StringComparison.OrdinalIgnoreCase) || string.Equals(field, "authorization", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// <paramref name="properties"/> with every connection reference replaced by what it names: the
    /// same dictionary, untouched, when there are none, which is every adapter call but a few.
    /// </summary>
    public async Task<IDictionary<string, string>> ResolveAsync(IDictionary<string, string> properties, CancellationToken cancellation = default)
    {
        if (properties == null || !Refers(properties.Values)) return properties;

        var tokens = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var name in NamesIn(properties.Values))
            tokens[name] = await AccessTokenAsync(name, cancellation);

        var resolved = new Dictionary<string, string>(properties.Count);
        foreach (var (key, value) in properties)
            resolved[key] = value == null ? null : Reference.Replace(value, m => m.Groups[2].Value.ToLowerInvariant() switch
            {
                "accesstoken" => tokens[m.Groups[1].Value],
                "authorization" => "Bearer " + tokens[m.Groups[1].Value],
                _ => throw new ConnectionException(
                    $"'{m.Value}' names nothing a connection has: use {{{{connections.{m.Groups[1].Value}.accessToken}}}} or .authorization."),
            });
        return resolved;
    }

    /// <summary>A valid access token for the connection named <paramref name="name"/>, renewed first when it has to be.</summary>
    public async Task<string> AccessTokenAsync(string name, CancellationToken cancellation = default)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var lowered = name.ToLowerInvariant();

        // Waits out another node's renewal, for up to a few leases, rather than renewing beside it.
        for (var attempt = 0; attempt < 40; attempt++)
        {
            var connection = await db.Set<Connection>().AsNoTracking().SingleOrDefaultAsync(c => c.Name.ToLower() == lowered, cancellation)
                             ?? throw new ConnectionException($"There is no connection named '{name}'. Add it on the Connections page.");
            var now = DateTime.UtcNow;
            if (connection.HasFreshToken(now, Margin)) return connection.AccessToken;

            if (await ClaimRenewalAsync(db, connection.Id, now, cancellation))
            {
                // Read again now the lease is ours: another node may have renewed between the read
                // above and the claim, and a provider that rotates refresh tokens refuses the one
                // read before that, which would leave the connection needing authorizing.
                connection = await db.Set<Connection>().AsNoTracking().SingleAsync(c => c.Id == connection.Id, cancellation);
                if (connection.HasFreshToken(DateTime.UtcNow, Margin))
                {
                    await db.Set<Connection>().Where(c => c.Id == connection.Id)
                        .ExecuteUpdateAsync(u => u.SetProperty(c => c.RenewingUntil, (DateTime?)null), cancellation);
                    return connection.AccessToken;
                }
                return await RenewAsync(db, connection, cancellation);
            }

            await Task.Delay(TimeSpan.FromMilliseconds(250 + attempt * 50), cancellation);
        }
        throw new ConnectionException($"Connection '{name}' is being renewed by another node, which hasn't finished. Try again.");
    }

    /// <summary>Renews now, whether or not the token is still good, and says how it went.</summary>
    public async Task<(Connection Connection, Model.ConnectionTestOutcome Outcome)> TestAsync(int id, CancellationToken cancellation = default)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var connection = await db.Set<Connection>().AsNoTracking().SingleOrDefaultAsync(c => c.Id == id, cancellation)
                         ?? throw new SWNotFoundException(id.ToString());
        if (!await ClaimRenewalAsync(db, id, DateTime.UtcNow, cancellation))
            throw new ConnectionException($"Connection '{connection.Name}' is being renewed right now. Try again in a moment.");
        // Read again now the lease is ours, as AccessTokenAsync does: a renewal between the read above and
        // the claim would leave a refresh token a rotating provider refuses, and what it changed would pass
        // for this test's doing.
        connection = await db.Set<Connection>().AsNoTracking().SingleAsync(c => c.Id == id, cancellation);
        var renewed = false;
        try
        {
            await RenewAsync(db, connection, cancellation);
            renewed = true;
        }
        catch (ConnectionException)
        {
            // Recorded on the connection, which is what a test shows.
        }
        var after = await db.Set<Connection>().AsNoTracking().SingleAsync(c => c.Id == id, cancellation);
        return (after, new Model.ConnectionTestOutcome
        {
            Renewed = renewed && !string.IsNullOrEmpty(after.AccessToken) && after.AccessToken != connection.AccessToken,
            RefreshTokenRotated = renewed && !string.IsNullOrEmpty(connection.RefreshToken) && !string.IsNullOrEmpty(after.RefreshToken)
                                  && after.RefreshToken != connection.RefreshToken,
        });
    }

    /// <summary>One conditional update, so of two nodes only one gets to renew.</summary>
    static async Task<bool> ClaimRenewalAsync(BitweenDbContext db, int id, DateTime now, CancellationToken cancellation) =>
        await db.Set<Connection>()
            .Where(c => c.Id == id && (c.RenewingUntil == null || c.RenewingUntil < now))
            .ExecuteUpdateAsync(u => u.SetProperty(c => c.RenewingUntil, now + RenewalLease), cancellation) == 1;

    async Task<string> RenewAsync(BitweenDbContext db, Connection connection, CancellationToken cancellation)
    {
        Dictionary<string, string> form;
        switch (connection.Grant)
        {
            case ConnectionGrant.ClientCredentials:
                form = new() { ["grant_type"] = "client_credentials" };
                break;
            case ConnectionGrant.Password:
                form = new() { ["grant_type"] = "password", ["username"] = connection.Username ?? "", ["password"] = connection.Password ?? "" };
                break;
            case ConnectionGrant.AuthorizationCode when !string.IsNullOrEmpty(connection.RefreshToken):
                form = new() { ["grant_type"] = "refresh_token", ["refresh_token"] = connection.RefreshToken };
                break;
            default:
                await ReleaseAsync(db, connection.Id, ConnectionStatus.NeedsAuthorizing,
                    "Not authorized yet: open it on the Connections page and choose Authorize.", cancellation);
                throw new ConnectionException($"Connection '{connection.Name}' needs authorizing: open it on the Connections page and choose Authorize.");
        }
        // The scope a client credentials or password token is asked for; a refresh keeps what was approved.
        if (connection.Grant != ConnectionGrant.AuthorizationCode && !string.IsNullOrWhiteSpace(connection.Scopes))
            form["scope"] = connection.Scopes.Trim();

        TokenAnswer answer;
        try
        {
            answer = await RequestTokenAsync(connection, form, cancellation);
        }
        catch (TokenRefused ex)
        {
            // invalid_grant on a refresh: the provider no longer honours the refresh token, as when
            // someone revoked access or the token was rotated elsewhere. Only approving again helps.
            var revoked = connection.Grant == ConnectionGrant.AuthorizationCode && ex.Error == "invalid_grant";
            await ReleaseAsync(db, connection.Id, revoked ? ConnectionStatus.NeedsAuthorizing : ConnectionStatus.Error, ex.Message, cancellation,
                forgetRefreshToken: revoked);
            throw new ConnectionException(revoked
                ? $"Connection '{connection.Name}' needs authorizing again: the provider no longer accepts its refresh token ({ex.Message})."
                : $"Connection '{connection.Name}' couldn't get a token: {ex.Message}");
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !cancellation.IsCancellationRequested)
        {
            await ReleaseAsync(db, connection.Id, ConnectionStatus.Error, $"The token endpoint couldn't be reached: {ex.Message}", cancellation);
            throw new ConnectionException($"Connection '{connection.Name}' couldn't reach its token endpoint: {ex.Message}");
        }

        await StoreAsync(db, connection.Id, answer, cancellation);
        return answer.AccessToken;
    }

    static Task ReleaseAsync(BitweenDbContext db, int id, ConnectionStatus status, string error, CancellationToken cancellation,
        bool forgetRefreshToken = false) =>
        db.Set<Connection>().Where(c => c.Id == id).ExecuteUpdateAsync(u => u
            .SetProperty(c => c.RenewingUntil, (DateTime?)null)
            .SetProperty(c => c.Status, status)
            .SetProperty(c => c.LastError, Shorten(error, 2000))
            .SetProperty(c => c.RefreshToken, c => forgetRefreshToken ? null : c.RefreshToken)
            .SetProperty(c => c.AccessToken, c => forgetRefreshToken ? null : c.AccessToken), cancellation);

    /// <summary>
    /// Saves a token answer. Encryption is the column converter's job; ExecuteUpdate applies it to
    /// the values it sets, as SaveChanges would.
    /// </summary>
    static Task StoreAsync(BitweenDbContext db, int id, TokenAnswer answer, CancellationToken cancellation)
    {
        var expires = DateTime.UtcNow.AddSeconds(answer.ExpiresIn is > 0 ? answer.ExpiresIn.Value : 3600);
        return answer.RefreshToken is { } rotated
            ? db.Set<Connection>().Where(c => c.Id == id).ExecuteUpdateAsync(u => u
                .SetProperty(c => c.AccessToken, answer.AccessToken)
                .SetProperty(c => c.AccessTokenExpiresOn, expires)
                .SetProperty(c => c.RefreshToken, rotated)
                .SetProperty(c => c.RenewingUntil, (DateTime?)null)
                .SetProperty(c => c.Status, ConnectionStatus.Connected)
                .SetProperty(c => c.LastError, (string)null), cancellation)
            : db.Set<Connection>().Where(c => c.Id == id).ExecuteUpdateAsync(u => u
                .SetProperty(c => c.AccessToken, answer.AccessToken)
                .SetProperty(c => c.AccessTokenExpiresOn, expires)
                .SetProperty(c => c.RenewingUntil, (DateTime?)null)
                .SetProperty(c => c.Status, ConnectionStatus.Connected)
                .SetProperty(c => c.LastError, (string)null), cancellation);
    }

    record TokenAnswer(string AccessToken, string RefreshToken, int? ExpiresIn);

    class TokenRefused(string message, string error) : Exception(message)
    {
        public string Error { get; } = error;
    }

    static async Task<TokenAnswer> RequestTokenAsync(Connection connection, Dictionary<string, string> form, CancellationToken cancellation)
    {
        if (string.IsNullOrWhiteSpace(connection.TokenUrl)) throw new TokenRefused("It has no token URL.", null);

        using var request = new HttpRequestMessage(HttpMethod.Post, connection.TokenUrl.Trim());
        if (string.Equals(connection.TokenAuth, "basic", StringComparison.OrdinalIgnoreCase))
            request.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes(
                $"{Uri.EscapeDataString(connection.ClientId ?? "")}:{Uri.EscapeDataString(connection.ClientSecret ?? "")}")));
        else
        {
            form["client_id"] = connection.ClientId ?? "";
            if (!string.IsNullOrEmpty(connection.ClientSecret)) form["client_secret"] = connection.ClientSecret;
        }
        request.Headers.Accept.ParseAdd("application/json");
        request.Content = new FormUrlEncodedContent(form);

        using var response = await Client.SendAsync(request, cancellation);
        var body = await response.Content.ReadAsStringAsync(cancellation);
        JsonElement json = default;
        try
        {
            json = JsonDocument.Parse(body).RootElement;
        }
        catch (JsonException)
        {
            // Said below.
        }

        string Text(string property) =>
            json.ValueKind == JsonValueKind.Object && json.TryGetProperty(property, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

        if (!response.IsSuccessStatusCode)
        {
            var error = Text("error");
            var description = Text("error_description");
            throw new TokenRefused($"the provider answered {(int)response.StatusCode}" +
                                   (error != null ? $": {error}{(description != null ? $", {description}" : "")}" : $": {Shorten(body, 300)}"), error);
        }

        var accessToken = Text("access_token") ?? throw new TokenRefused($"the provider's answer has no access_token: {Shorten(body, 300)}", null);
        int? expiresIn = json.TryGetProperty("expires_in", out var e)
            ? e.ValueKind == JsonValueKind.Number ? e.GetInt32() : int.TryParse(e.GetString(), out var parsed) ? parsed : null
            : null;
        return new TokenAnswer(accessToken, Text("refresh_token"), expiresIn);
    }

    record Flow(int ConnectionId, string State, string Verifier, string RedirectUri, long Expires);

    /// <summary>Where the provider sends the browser back after approval.</summary>
    public string RedirectUri => fileLinks.BaseUrl + CallbackPath;

    /// <summary>
    /// The provider's approval page for an authorization code connection, remembering the attempt
    /// in a cookie, with PKCE.
    /// </summary>
    public async Task<string> StartAuthorizationAsync(int id, CancellationToken cancellation = default)
    {
        await using var scope = scopes.CreateAsyncScope();
        var connection = await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Connection>().AsNoTracking()
                             .SingleOrDefaultAsync(c => c.Id == id, cancellation)
                         ?? throw new SWNotFoundException(id.ToString());
        EnsureApprovable(connection);

        var flow = new Flow(id, SealedState.Random(), SealedState.Random(48), RedirectUri,
            DateTimeOffset.UtcNow.Add(FlowLifetime).ToUnixTimeSeconds());
        httpContextAccessor.HttpContext?.Response.Cookies.Append(FlowCookie, sealedState.Seal(FlowPurpose, flow), new CookieOptions
        {
            HttpOnly = true, Secure = true, SameSite = SameSiteMode.Lax, MaxAge = FlowLifetime, Path = "/",
        });

        return ProviderPage(connection, flow.State, flow.Verifier, flow.RedirectUri);
    }

    static void EnsureApprovable(Connection connection)
    {
        if (connection.Grant != ConnectionGrant.AuthorizationCode)
            throw new SWValidationException("CONNECTION_GRANT", "Only an authorization code connection is authorized; this one gets its tokens by itself.");
        if (string.IsNullOrWhiteSpace(connection.AuthorizeUrl))
            throw new SWValidationException("CONNECTION_AUTHORIZE_URL", "It needs the provider's authorize URL first.");
    }

    /// <summary>The provider's approval page for <paramref name="connection"/>, with PKCE and the connection's own parameters.</summary>
    static string ProviderPage(Connection connection, string state, string verifier, string redirectUri)
    {
        var query = new Dictionary<string, string>
        {
            ["response_type"] = "code",
            ["client_id"] = connection.ClientId ?? "",
            ["redirect_uri"] = redirectUri,
            ["state"] = state,
            ["code_challenge"] = SealedState.Challenge(verifier),
            ["code_challenge_method"] = "S256",
        };
        if (!string.IsNullOrWhiteSpace(connection.Scopes)) query["scope"] = connection.Scopes.Trim();
        foreach (var (key, value) in QueryHelpers.ParseQuery((connection.AuthorizeParameters ?? "").TrimStart('?')))
            query[key] = value.ToString();
        return QueryHelpers.AddQueryString(connection.AuthorizeUrl.Trim(), query);
    }

    /// <summary>Finishes an approval: the code traded for tokens, which are kept. Returns which connection it was.</summary>
    public async Task<(int Id, string Name)> CompleteAuthorizationAsync(string code, string state, string actor, CancellationToken cancellation = default)
    {
        var context = httpContextAccessor.HttpContext;
        var flow = sealedState.Open<Flow>(FlowPurpose, context?.Request.Cookies[FlowCookie]);
        context?.Response.Cookies.Delete(FlowCookie, new CookieOptions { Path = "/", Secure = true, HttpOnly = true, SameSite = SameSiteMode.Lax });

        if (flow == null || DateTimeOffset.UtcNow.ToUnixTimeSeconds() > flow.Expires)
            throw new SWValidationException("CONNECTION_FLOW", "The approval took too long or was started in another browser. Choose Authorize again.");
        if (string.IsNullOrEmpty(state) || !System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(
                Encoding.UTF8.GetBytes(state), Encoding.UTF8.GetBytes(flow.State)))
            throw new SWValidationException("CONNECTION_STATE", "The approval didn't come back from the request this browser made. Choose Authorize again.");

        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var connection = await db.Set<Connection>().SingleOrDefaultAsync(c => c.Id == flow.ConnectionId, cancellation)
                         ?? throw new SWNotFoundException(flow.ConnectionId.ToString());
        await ExchangeCodeAsync(db, connection, code, flow.RedirectUri, flow.Verifier, actor, cancellation);
        return (connection.Id, connection.Name);
    }

    /// <summary>
    /// Trades an approval's code for tokens and keeps them on <paramref name="connection"/>, tracked in
    /// <paramref name="db"/>. A refusal is recorded on the connection and thrown as CONNECTION_AUTHORIZE.
    /// </summary>
    async Task ExchangeCodeAsync(BitweenDbContext db, Connection connection, string code, string redirectUri, string verifier,
        string actor, CancellationToken cancellation)
    {
        TokenAnswer answer;
        try
        {
            answer = await RequestTokenAsync(connection, new Dictionary<string, string>
            {
                ["grant_type"] = "authorization_code",
                ["code"] = code ?? "",
                ["redirect_uri"] = redirectUri,
                ["code_verifier"] = verifier,
            }, cancellation);
        }
        catch (Exception ex) when (ex is TokenRefused or HttpRequestException or TaskCanceledException)
        {
            logger.LogWarning("Authorizing connection {Name} failed: {Reason}", connection.Name, ex.Message);
            connection.Status = ConnectionStatus.Error;
            connection.LastError = Shorten($"Authorizing failed: {ex.Message}", 2000);
            await db.SaveChangesAsync(cancellation);
            throw new SWValidationException("CONNECTION_AUTHORIZE", $"The provider didn't authorize the connection: {ex.Message}");
        }

        if (string.IsNullOrEmpty(answer.RefreshToken))
            logger.LogWarning("Connection {Name} was authorized without a refresh token; it will need authorizing again when the token expires.", connection.Name);

        // Through the change tracker, unlike a renewal: who authorized a connection is what the trail is for.
        connection.AccessToken = answer.AccessToken;
        connection.AccessTokenExpiresOn = DateTime.UtcNow.AddSeconds(answer.ExpiresIn is > 0 ? answer.ExpiresIn.Value : 3600);
        connection.RefreshToken = answer.RefreshToken;
        connection.Status = ConnectionStatus.Connected;
        connection.LastError = string.IsNullOrEmpty(answer.RefreshToken)
            ? "The provider gave no refresh token, so this will need authorizing again when the token expires. Some providers give one only when asked for offline access (a scope such as offline_access, or access_type=offline)."
            : null;
        connection.AuthorizedBy = actor;
        connection.AuthorizedOn = DateTime.UtcNow;
        connection.RenewingUntil = null;
        await db.SaveChangesAsync(cancellation);
    }

    // --- Approvals an app starts through the API ---------------------------------------------

    /// <summary>What the state of an approval an app started begins with, so the callback can tell it from the UI's.</summary>
    public const string ApprovalStatePrefix = "a.";
    const string ApprovalPurpose = "bitween:connection-approval:v1";

    /// <summary>How long the person has to approve, from when the app started the approval.</summary>
    public static readonly TimeSpan ApprovalLifetime = TimeSpan.FromMinutes(10);

    /// <summary>The longest return address taken: it travels to the provider and back inside the state.</summary>
    const int MaxReturnUrlLength = 1000;

    /// <summary>
    /// An approval an app started, sealed into the OAuth state: only Bitween can read or make one, and
    /// <see cref="Nonce"/> is recorded when it comes back, so it works once.
    /// </summary>
    record Approval(int ConnectionId, string Nonce, string Verifier, string RedirectUri, string ReturnUrl, string Actor,
        string AccountId, long Expires);

    /// <summary>What the audit trail shows an approval an app started came through, beside the app's account.</summary>
    public const string ApprovalVia = "API approval";

    /// <summary>The provider's page to send the person to, and until when the approval can be finished.</summary>
    public record ApprovalStart(string Url, DateTime ExpiresOn);

    /// <summary>
    /// Where the callback sends the browser: <see cref="RedirectTo"/>, the app's return address with the
    /// outcome, or, when there's no return address it may trust, nowhere, and <see cref="Problem"/> is shown.
    /// </summary>
    public record ApprovalOutcome(Uri RedirectTo, string Problem);

    /// <summary>Whether <paramref name="state"/> belongs to an approval an app started, rather than to the UI's.</summary>
    public static bool IsApprovalState(string state) => state?.StartsWith(ApprovalStatePrefix, StringComparison.Ordinal) == true;

    /// <summary>
    /// Starts approving the connection named <paramref name="name"/> for an app that drives Bitween
    /// through the API: the provider's page to send the person to. No cookie: what the callback needs is
    /// sealed into the state, which is good once and for <see cref="ApprovalLifetime"/>. Once the code
    /// is traded, the browser goes back to <paramref name="returnUrl"/>, which must be on
    /// <see cref="BitweenOptions.ConnectionReturnUrls"/>.
    /// </summary>
    /// <param name="actor">Who started it, kept as who authorized the connection.</param>
    /// <param name="accountId">The account that started it, which the audit trail names for the authorizing.</param>
    public async Task<ApprovalStart> StartApprovalAsync(string name, string returnUrl, string actor, string accountId, DateTimeOffset now,
        CancellationToken cancellation = default)
    {
        if (string.IsNullOrWhiteSpace(options.PublicUrl))
            throw new SWValidationException("CONNECTION_PUBLIC_URL",
                "This Bitween has no public address (Bitween:PublicUrl), so the provider can't be told where to send the person back to.");
        var back = returnUrl?.Length <= MaxReturnUrlLength ? ReturnUrls.Allowed(returnUrl, options.ConnectionReturnUrls) : null;
        if (back is null)
            throw new SWValidationException("CONNECTION_RETURN_URL", options.ConnectionReturnUrls is { Length: > 0 }
                ? "The return address isn't one this Bitween allows. An administrator adds it in Settings, API behavior, Return addresses for apps."
                : "This Bitween allows no return addresses yet. An administrator adds the app's in Settings, API behavior, Return addresses for apps.");

        var lowered = (name ?? "").Trim().ToLowerInvariant();
        await using var scope = scopes.CreateAsyncScope();
        var connection = await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Connection>().AsNoTracking()
                             .SingleOrDefaultAsync(c => c.Name.ToLower() == lowered, cancellation)
                         ?? throw new SWNotFoundException(name);
        EnsureApprovable(connection);

        var expires = now.Add(ApprovalLifetime);
        var approval = new Approval(connection.Id, SealedState.Random(16), SealedState.Random(48), RedirectUri, back.AbsoluteUri,
            Shorten(actor, 200), accountId, expires.ToUnixTimeSeconds());
        var state = ApprovalStatePrefix + sealedState.Seal(ApprovalPurpose, approval);
        // Who it was for stays out of the log: the connection and the audit trail keep it.
        logger.LogInformation("Approval of connection {Name} started through the API, returning to {ReturnHost}", connection.Name, back.Authority);
        return new ApprovalStart(ProviderPage(connection, state, approval.Verifier, approval.RedirectUri), expires.UtcDateTime);
    }

    /// <summary>
    /// Finishes an approval an app started, with what the provider sent the browser back with: the
    /// code traded for tokens, then back to the app's return address with <c>result=connected</c>, or
    /// <c>result=error</c> and an <c>error</c> code. Never a token, a code or the provider's wording.
    /// </summary>
    /// <param name="error">The provider's <c>error</c>, when the person refused or the provider did.</param>
    public async Task<ApprovalOutcome> FinishApprovalAsync(string code, string state, string error, DateTimeOffset now,
        CancellationToken cancellation = default)
    {
        var approval = IsApprovalState(state) ? sealedState.Open<Approval>(ApprovalPurpose, state[ApprovalStatePrefix.Length..]) : null;
        if (approval is null)
            return new ApprovalOutcome(null, "This approval wasn't started by this Bitween, or was changed on the way. Start it again from the app.");
        // Checked again, against the list as it is now: an address taken off it is no longer sent to.
        var back = ReturnUrls.Allowed(approval.ReturnUrl, options.ConnectionReturnUrls);
        if (back is null)
            return new ApprovalOutcome(null, "The address this approval would go back to is no longer allowed on this Bitween. Start it again from the app.");

        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
        var connection = await db.Set<Connection>().SingleOrDefaultAsync(c => c.Id == approval.ConnectionId, cancellation);
        ApprovalOutcome Back(string errorCode) => new(Answer(back, connection?.Name, errorCode), null);

        var expires = DateTimeOffset.FromUnixTimeSeconds(approval.Expires);
        if (now >= expires) return Back("expired");
        // Recorded before the code is traded, so a second arrival - a replay, a refresh - trades nothing.
        if (!await scope.ServiceProvider.GetRequiredService<Sessions>().FirstUse(approval.Nonce, expires.UtcDateTime, now.UtcDateTime))
            return Back("already_used");
        if (!string.IsNullOrEmpty(error)) return Back(ErrorCode(error));
        if (string.IsNullOrEmpty(code)) return Back("invalid_request");
        if (connection is null) return Back("connection_not_found");

        // No one is signed in here: the save is the starting account's, through an API approval, in the audit trail.
        if (approval.AccountId is { Length: > 0 } accountId)
            scope.ServiceProvider.GetRequiredService<RequestContext>().Set(new System.Security.Claims.ClaimsPrincipal(
                new System.Security.Claims.ClaimsIdentity(
                [
                    new System.Security.Claims.Claim(System.Security.Claims.ClaimTypes.NameIdentifier, accountId),
                    new System.Security.Claims.Claim(Mcp.McpTokenHandler.ViaClaim, ApprovalVia),
                ], "connection-approval")));

        try
        {
            await ExchangeCodeAsync(db, connection, code, approval.RedirectUri, approval.Verifier, approval.Actor, cancellation);
        }
        catch (SWValidationException)
        {
            // Why is on the connection (LastError), where whoever may read it can.
            return Back("token_exchange_failed");
        }
        logger.LogInformation("Connection {Name} authorized through an approval started through the API", connection.Name);
        return Back(null);
    }

    static Uri Answer(Uri back, string connectionName, string errorCode)
    {
        var answer = new Dictionary<string, string> { ["result"] = errorCode is null ? "connected" : "error" };
        if (errorCode is not null) answer["error"] = errorCode;
        if (connectionName is not null) answer["connection"] = connectionName;
        return new Uri(QueryHelpers.AddQueryString(back.AbsoluteUri, answer));
    }

    /// <summary>The provider's error as a code, such as <c>access_denied</c>; anything else it may write is not passed on.</summary>
    static string ErrorCode(string error) =>
        error.Length <= 64 && error.All(c => c is >= 'a' and <= 'z' or '_') ? error : "provider_error";

    static string Shorten(string text, int length) => text == null || text.Length <= length ? text : text[..length];
}
