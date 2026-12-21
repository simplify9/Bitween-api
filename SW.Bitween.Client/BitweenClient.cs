using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace SW.Bitween.Client;

/// <summary>
/// One Bitween's API, as a service account. The account's token is traded for a session on the first
/// call, and traded again whenever the session runs out or is refused, so the token is all a caller
/// hands over. Keep one for the life of the program: it can be used from many threads at once, and
/// they share one session. What the account may do is what its roles allow: <c>exchanges.view</c> to
/// read exchanges and <c>exchanges.operate</c> to retry them; <c>partners.*</c>,
/// <c>subscriptions.*</c>, <c>documents.*</c>, <c>api-gateways.*</c>, <c>bus-gateways.*</c> and
/// <c>notifiers.*</c> for the configuration each area manages, and <c>subscriptions.view</c> to read
/// adapters' manifests. Sending to a gateway is a partner's
/// call, not an account's: see <see cref="BitweenGateway"/>.
/// </summary>
/// <example>
/// <code>
/// using var bitween = new BitweenClient("https://bitween.example.com", "bwt_...");
/// var failed = await bitween.Exchanges.SearchAsync(new ExchangeQuery { Status = ExchangeStatus.Failed });
/// </code>
/// </example>
public sealed class BitweenClient : IDisposable
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter(), new MatchSpecificationConverter() },
    };

    readonly HttpClient http;
    readonly bool ownsHttp;
    readonly string token;
    readonly Lock signInLock = new();
    Task<Session>? signingIn;
    volatile Session? session;

    /// <param name="url">The Bitween's address, such as <c>https://bitween.example.com</c>.</param>
    /// <param name="token">A service account's token, starting <c>bwt_</c>.</param>
    public BitweenClient(string url, string token)
        : this(new HttpClient { BaseAddress = new Uri(url.TrimEnd('/') + "/"), Timeout = TimeSpan.FromMinutes(5) }, token)
    {
        ownsHttp = true;
    }

    /// <summary>
    /// With an <see cref="HttpClient"/> of the caller's, whose <see cref="HttpClient.BaseAddress"/> is the
    /// Bitween's address, ending in <c>/</c> when it has a path. Disposing the client leaves it open.
    /// </summary>
    public BitweenClient(HttpClient http, string token)
    {
        ArgumentNullException.ThrowIfNull(http);
        if (http.BaseAddress == null) throw new ArgumentException("The HttpClient needs a BaseAddress: the Bitween's address.", nameof(http));
        ArgumentException.ThrowIfNullOrWhiteSpace(token);
        this.http = http;
        this.token = token.Trim();
        Exchanges = new Exchanges(this);
        ScheduledRetries = new ScheduledRetries(this);
        Partners = new Partners(this);
        Subscriptions = new Subscriptions(this);
        InformationTypes = new InformationTypes(this);
        ApiGateways = new ApiGateways(this);
        BusGateways = new BusGateways(this);
        ScheduledJobs = new ScheduledJobs(this);
        NotificationChannels = new NotificationChannels(this);
        Connections = new Connections(this);
        Adapters = new Adapters(this);
    }

    /// <summary>Search exchanges, read their files, and retry or export them.</summary>
    public Exchanges Exchanges { get; }

    /// <summary>The automatic retries waiting to run, and running one now.</summary>
    public ScheduledRetries ScheduledRetries { get; }

    /// <summary>Partners: who an integration runs for, their settings and secrets, and their keys.</summary>
    public Partners Partners { get; }

    /// <summary>Subscriptions: the integrations themselves, switched on and off and paused.</summary>
    public Subscriptions Subscriptions { get; }

    /// <summary>Information types (documents, in the API): what kinds of message there are. Read only.</summary>
    public InformationTypes InformationTypes { get; }

    /// <summary>API gateways, and which partner runs which subscription through each.</summary>
    public ApiGateways ApiGateways { get; }

    /// <summary>Bus gateways, and the routes that send their messages to subscriptions.</summary>
    public BusGateways BusGateways { get; }

    /// <summary>Scheduled jobs, and the routes what they pick up goes to.</summary>
    public ScheduledJobs ScheduledJobs { get; }

    /// <summary>Notification channels: where a subscription's results and alerts are sent.</summary>
    public NotificationChannels NotificationChannels { get; }

    /// <summary>Connections: the OAuth clients adapters sign in with, their status, and approving one for a person of yours.</summary>
    public Connections Connections { get; }

    /// <summary>Adapters: an adapter version's manifest, as published. Read only.</summary>
    public Adapters Adapters { get; }

    /// <summary>The Bitween's address, as this client calls it.</summary>
    public Uri Address => http.BaseAddress!;

    internal async Task<T> GetAsync<T>(string path, CancellationToken cancellation)
    {
        using var response = await SendAsync(() => new HttpRequestMessage(HttpMethod.Get, path),
            HttpCompletionOption.ResponseContentRead, cancellation);
        return (await response.Content.ReadFromJsonAsync<T>(Json, cancellation))!;
    }

    /// <summary>The answer, or null when there is none by that id: a 404, or an empty answer.</summary>
    internal async Task<T?> GetOrNullAsync<T>(string path, CancellationToken cancellation) where T : class
    {
        try
        {
            using var response = await SendAsync(() => new HttpRequestMessage(HttpMethod.Get, path),
                HttpCompletionOption.ResponseContentRead, cancellation);
            var body = await response.Content.ReadAsStringAsync(cancellation);
            return string.IsNullOrWhiteSpace(body) ? null : JsonSerializer.Deserialize<T>(body, Json);
        }
        catch (BitweenClientException e) when (e.Status == HttpStatusCode.NotFound)
        {
            return null;
        }
    }

    /// <summary>The answer's body as text, unquoted when it is a JSON string.</summary>
    internal async Task<string> GetTextAsync(string path, CancellationToken cancellation)
    {
        using var response = await SendAsync(() => new HttpRequestMessage(HttpMethod.Get, path),
            HttpCompletionOption.ResponseContentRead, cancellation);
        var text = (await response.Content.ReadAsStringAsync(cancellation)).Trim();
        return text.StartsWith('"') ? JsonSerializer.Deserialize<string>(text) ?? "" : text;
    }

    internal async Task DeleteAsync(string path, CancellationToken cancellation)
    {
        using var _ = await SendAsync(() => new HttpRequestMessage(HttpMethod.Delete, path),
            HttpCompletionOption.ResponseContentRead, cancellation);
    }

    /// <summary>A page of a searchy list, the filters <c>Field:Rule:Value</c>.</summary>
    internal Task<Page<T>> SearchAsync<T>(string resource, List<string> filters, int page, int size,
        CancellationToken cancellation) =>
        GetAsync<Page<T>>($"{resource}?{ExchangeQuery.QueryString(filters, ("page", page.ToString()), ("size", size.ToString()))}",
            cancellation);

    internal async Task<T> PostAsync<T>(string path, object body, CancellationToken cancellation)
    {
        using var response = await SendAsync(() => Post(path, body), HttpCompletionOption.ResponseContentRead, cancellation);
        return (await response.Content.ReadFromJsonAsync<T>(Json, cancellation))!;
    }

    internal async Task PostAsync(string path, object body, CancellationToken cancellation)
    {
        using var _ = await SendAsync(() => Post(path, body), HttpCompletionOption.ResponseContentRead, cancellation);
    }

    /// <summary>The answer's body as it comes, for a file too big to hold: the caller disposes it.</summary>
    internal async Task<Stream> PostForStreamAsync(string path, object body, CancellationToken cancellation)
    {
        var response = await SendAsync(() => Post(path, body), HttpCompletionOption.ResponseHeadersRead, cancellation);
        try
        {
            return await response.Content.ReadAsStreamAsync(cancellation);
        }
        catch
        {
            response.Dispose();
            throw;
        }
    }

    static HttpRequestMessage Post(string path, object body) =>
        new(HttpMethod.Post, path) { Content = JsonContent.Create(body, body.GetType(), options: Json) };

    async Task<HttpResponseMessage> SendAsync(Func<HttpRequestMessage> make, HttpCompletionOption completion,
        CancellationToken cancellation)
    {
        var used = await SessionAsync(null, cancellation);
        var response = await SendOnceAsync(make(), used, completion, cancellation);
        if (response.StatusCode == HttpStatusCode.Unauthorized)
        {
            // Ended before its time, as by the account's roles changing: sign in again once and try again.
            response.Dispose();
            used = await SessionAsync(used, cancellation);
            response = await SendOnceAsync(make(), used, completion, cancellation);
        }

        if (response.IsSuccessStatusCode) return response;
        using (response) throw await BitweenClientException.FromAsync(response, cancellation);
    }

    async Task<HttpResponseMessage> SendOnceAsync(HttpRequestMessage request, Session with,
        HttpCompletionOption completion, CancellationToken cancellation)
    {
        using (request)
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", with.Jwt);
            return await http.SendAsync(request, completion, cancellation);
        }
    }

    /// <summary>
    /// The session to send: the one held, unless it is about to end or is <paramref name="refused"/>,
    /// when the token is traded for a new one. Calls that find it so together share one trade and its
    /// answer, a refusal included: a bad token sent once a call would soon lock the address out.
    /// </summary>
    async Task<Session> SessionAsync(Session? refused, CancellationToken cancellation)
    {
        var held = session;
        if (Usable(held, refused)) return held!;

        Task<Session> signIn;
        lock (signInLock)
        {
            held = session;
            if (Usable(held, refused)) return held!;
            // Started apart from this lock, so it can't finish, and clear itself, before it is kept.
            signIn = signingIn ??= Task.Run(SignInAsync);
        }
        return await signIn.WaitAsync(cancellation);
    }

    async Task<Session> SignInAsync()
    {
        try
        {
            using var response = await http.PostAsJsonAsync("api/accounts/servicetoken", new { token }, Json);
            if (!response.IsSuccessStatusCode) throw await BitweenClientException.FromAsync(response, CancellationToken.None);
            var answer = await response.Content.ReadFromJsonAsync<SignIn>(Json);
            if (string.IsNullOrEmpty(answer?.Jwt))
                throw new BitweenClientException("Bitween answered the sign-in without a session; is this a Bitween?", response.StatusCode);

            // Renewed a minute early, so no call goes out on a session that ends on its way; halfway
            // through one shorter than two minutes, so it is still used.
            var early = Math.Min(60, answer.ExpiresIn / 2);
            return session = new Session(answer.Jwt, DateTimeOffset.UtcNow.AddSeconds(answer.ExpiresIn - early));
        }
        finally
        {
            lock (signInLock) signingIn = null;
        }
    }

    static bool Usable(Session? held, Session? refused) =>
        held != null && held != refused && DateTimeOffset.UtcNow < held.RenewAfter;

    public void Dispose()
    {
        if (ownsHttp) http.Dispose();
    }

    sealed record Session(string Jwt, DateTimeOffset RenewAfter);

    sealed record SignIn(string Jwt, int ExpiresIn);
}
