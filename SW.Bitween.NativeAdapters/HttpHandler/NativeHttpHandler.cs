using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using DotLiquid;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using SW.PrimitiveTypes;

namespace SW.Bitween.NativeAdapters;

public class NativeHttpHandler(IDynamicHttpProxy httpProxy, DestinationCircuits? circuits = null) : INativeInfolinkHandler
{
    readonly DestinationCircuits circuits = circuits ?? DestinationCircuits.None;

    private HttpMethod HttpMethodFromString(string method)
    {
        switch (method.ToLower())
        {
            case "get":
                return HttpMethod.Get;
            case "delete":
                return HttpMethod.Delete;
            case "put":
                return HttpMethod.Put;
            case "patch":
                return HttpMethod.Patch;
            default:
                return HttpMethod.Post;
        }
    }

    private HttpHandlerInput _options = new();

    /// <summary>The exchange being delivered, which Bitween puts in the settings as <c>xchangeid</c>.</summary>
    private string? _xchangeId;



    public async Task<XchangeFile> Handle(XchangeFile xchangeFile)
    {
        if (_options.PublicHttpsOnly) EnsureHttps(_options.Url);
        HttpClient client = httpProxy.GetClient(_options.Url, _options.PublicHttpsOnly);

        var uri = RenderUrl(_options.Url, xchangeFile.Data);
        if (_options.PublicHttpsOnly) EnsureHttps(uri.AbsoluteUri);

        // Before signing in, so a destination whose circuit is open costs no login call either.
        // Userinfo is left out of the key: it is a credential, and the key is logged.
        using var pass = circuits.Enter(circuits.HttpDestination(uri, _options.Url));

        // Credentials go on this request, never on the client: the proxy shares one client per
        // origin across every subscription that calls it, so a default header set here was sent on
        // the next subscription's call too - with its credentials, or with none of its own.
        string? apiKey = null;
        AuthenticationHeaderValue? authorization = null;
        string? loginToken = null;
        var loginTokenWasCached = false;
        (string Name, string Value)? loginHeader = null;
        if (_options.AuthType == "ApiKey")
            apiKey = _options.ApiKey;
        else if (_options.AuthType == "Bearer")
            authorization = new AuthenticationHeaderValue("Bearer", _options.LoginPassword);
        else if (_options.AuthType == "Basic")
        {
            string credentials =
                Convert.ToBase64String(
                    Encoding.ASCII.GetBytes(_options.LoginUsername + ":" + _options.LoginPassword));
            authorization = new AuthenticationHeaderValue("Basic", credentials);
        }
        else if (_options.AuthType == "Login")
        {
            (loginToken, loginTokenWasCached) = await SignIn(client);
            loginHeader = HttpLogin.Header(_options.LoginTokenHeader, loginToken);
        }
        else if (_options.AuthType == "OAuth2")
        {
            authorization = new AuthenticationHeaderValue("Bearer",
                await OAuthTokens.GetAsync(client, _options.LoginUrl, _options.ClientId, _options.ClientSecret));
        }

        string requestBody = xchangeFile.Data;
        if (string.IsNullOrEmpty(requestBody))
            requestBody = _options.DefaultRequest ?? string.Empty;
        var httpMethod = HttpMethodFromString(_options.Verb);

        // Once for the message, so a second send after a refused sign-in carries the same id and time.
        var signing = string.IsNullOrWhiteSpace(_options.SigningSecret)
            ? ((string Id, long Timestamp)?)null
            : (MessageId(requestBody), DateTimeOffset.UtcNow.ToUnixTimeSeconds());

        // Built afresh for each send: a request, and its content, can only be sent once, and a
        // refused cached sign-in sends the message a second time.
        HttpContent Content()
        {
            switch (_options.ContentType.ToLower())
            {
                case "application/x-www-form-urlencoded":
                    return new FormUrlEncodedContent(
                        JsonConvert.DeserializeObject<Dictionary<string, string>>(requestBody)
                        ?? new Dictionary<string, string>());
                case "multipart/form-data":
                    var multipart = new MultipartFormDataContent();
                    multipart.Add(new ByteArrayContent(Encoding.UTF8.GetBytes(requestBody)), "file", xchangeFile.Filename ?? "file");
                    return multipart;
                case "application/json":
                    return new StringContent(requestBody, Encoding.UTF8, "application/json");
                default:
                    return new StringContent(requestBody, Encoding.UTF8, _options.ContentType);
            }
        }

        async Task<HttpRequestMessage> Request((string Name, string Value)? login)
        {
            var request = new HttpRequestMessage()
            {
                RequestUri = uri,
                Method = httpMethod,
                Content = httpMethod == HttpMethod.Get ? null : Content()
            };
            // The bytes that go, as they go: a multipart body's boundary is new each time it is built.
            if (signing is { } sign)
            {
                var body = request.Content is null ? [] : await request.Content.ReadAsByteArrayAsync();
                request.Headers.Add(StandardWebhooks.IdHeader, sign.Id);
                request.Headers.Add(StandardWebhooks.TimestampHeader, sign.Timestamp.ToString(CultureInfo.InvariantCulture));
                request.Headers.Add(StandardWebhooks.SignatureHeader, StandardWebhooks.Sign(_options.SigningSecret!, sign.Id, sign.Timestamp, body));
            }
            foreach (var (name, value) in HeaderList.Parse(_options.Headers))
                request.Headers.Add(name, value);

            if (authorization is not null)
                request.Headers.Authorization = authorization;
            if (login is { } header)
                HttpLogin.Apply(request, header);
            if (apiKey is not null)
                request.Headers.Add("ApiKey", apiKey);

            if (!string.IsNullOrEmpty(_options.CorrelationId))
                request.Headers.Add("request-context-correlation-id", _options.CorrelationId);
            return request;
        }

        // The client is shared, so the timeout is this request's own rather than the client's.
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(Math.Max(1, _options.TimeoutSeconds)));

        async Task<(HttpResponseMessage Response, string Body)> Send((string Name, string Value)? login)
        {
            try
            {
                var sent = await client.SendAsync(await Request(login), timeout.Token);
                return (sent, await sent.Content.ReadAsStringAsync());
            }
            catch (OperationCanceledException) when (timeout.IsCancellationRequested)
            {
                pass.Failed();
                throw new TimeoutException($"{uri.GetLeftPart(UriPartial.Authority)} did not answer within {_options.TimeoutSeconds} seconds.");
            }
            catch (Exception e)
            {
                pass.Failed(e);
                throw;
            }
        }

        var (response, resp) = await Send(loginHeader);

        // A reused sign-in the partner no longer accepts - revoked, or expired before the reply said
        // it would: forget it, sign in again and send once more. A fresh token refused is the
        // partner's answer, and is reported as it always was.
        if (response.StatusCode == HttpStatusCode.Unauthorized && loginToken is not null && loginTokenWasCached)
        {
            HttpLogin.Forget(loginToken);
            response.Dispose();
            var (fresh, _) = await SignIn(client);
            (response, resp) = await Send(HttpLogin.Header(_options.LoginTokenHeader, fresh));
        }

        if (DestinationCircuits.IsUnwell(response.StatusCode))
            pass.Failed();
        else
            pass.Succeeded();

        // The receiver asked for nothing more. Before the other checks, so it is never retried as a 4xx.
        if (_options.PauseOnGone && response.StatusCode == HttpStatusCode.Gone)
            throw new PauseSubscriptionException($"{(int)response.StatusCode}: {response.StatusCode}: {resp}");

        // 408 and 429 mean "not now", not "this message is wrong": they fail the delivery, so a retry
        // policy can try again, instead of being recorded as a bad response nobody retries.
        if (response.StatusCode < HttpStatusCode.OK || response.StatusCode >= HttpStatusCode.InternalServerError ||
            response.StatusCode is HttpStatusCode.RequestTimeout or HttpStatusCode.TooManyRequests)
        {
            var retryAfter = response.Headers.RetryAfter is { } after
                ? $" Retry-After: {(after.Delta is { } delta ? $"{delta.TotalSeconds:0}s" : after.Date?.ToString("u"))}."
                : "";
            // The number first, as retry policies match it ("503:"), then the name it always carried
            // ("ServiceUnavailable:"), so matchers written against either keep working.
            var message = $"{(int)response.StatusCode}: {response.StatusCode}: {PauseSubscriptionException.Quoted(resp)}{retryAfter}";
            // A partner that said when to come back is told when Bitween's retry runs: carried inside,
            // so the text above, which retry policies match, is the same as it always was.
            if (RetryLaterException.From(response.Headers.RetryAfter, DateTimeOffset.UtcNow) is { } wait)
                throw new Exception(message, new RetryLaterException(wait, $"The partner answered {(int)response.StatusCode} and asked to wait."));
            throw new Exception(message);
        }

        // A POST, PUT, PATCH or DELETE answered with a redirect is followed as a GET, without its body.
        // Whatever the GET then answers - often a sign-in or error page with 200 - is about that page,
        // not the message, which never arrived: so the delivery fails, naming where it was sent.
        // After the status check, so a redirect to a page that answers 503 keeps its retry hint.
        if (Redirected(httpMethod, response) is { } landed)
            throw new Exception(
                $"Redirected: the {httpMethod.Method} to {Shown(uri)} was redirected to {Shown(landed.RequestUri)} and arrived there as a {landed.Method.Method}, so the message wasn't delivered.");

        // Not followed for an address somebody else gave, so nothing was delivered.
        if (_options.PublicHttpsOnly && (int)response.StatusCode is >= 300 and < 400)
            throw new Exception(
                $"{(int)response.StatusCode}: {response.StatusCode}: {Shown(uri)} answered with a redirect, which is not followed for this address, so the message wasn't delivered.");

        // A receiver that didn't take the message is tried again, as webhook senders do; off, a 4xx is a bad response.
        if (_options.FailUnlessSuccess && (int)response.StatusCode is < 200 or >= 300)
            throw new Exception($"{(int)response.StatusCode}: {response.StatusCode}: {PauseSubscriptionException.Quoted(resp)}");

        XchangeFile xchangeFile1 =response.StatusCode < HttpStatusCode.BadRequest && ReplySaysItWorked(resp)
            ? new XchangeFile(resp)
            : new XchangeFile(resp, badData: true);
        return xchangeFile1;
    }

    /// <summary>The id sent as webhook-id: the message's own, at MessageIdPath, else the exchange's.</summary>
    private string MessageId(string body)
    {
        if (!string.IsNullOrWhiteSpace(_options.MessageIdPath))
        {
            try
            {
                if (JToken.Parse(body).SelectToken(_options.MessageIdPath) is JValue { Value: not null } value &&
                    Convert.ToString(value.Value, CultureInfo.InvariantCulture) is { Length: > 0 } id)
                    return id;
            }
            catch (JsonReaderException) { }
        }
        return _xchangeId ?? Guid.NewGuid().ToString("N");
    }

    /// <summary>
    /// Refuses an address that isn't https, for PublicHttpsOnly. Read as text, as the template may hold
    /// placeholders that are no address yet; the rendered address is checked again.
    /// </summary>
    private static void EnsureHttps(string url)
    {
        if (!url.TrimStart().StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            throw new SWException("Only https addresses are allowed for this delivery.");
    }

    /// <summary>The address a message goes to: the Url setting, with its placeholders filled from the message.</summary>
    internal static Uri RenderUrl(string url, string? data)
    {
        if (string.IsNullOrEmpty(data) || !url.Contains("{{")) return new Uri(url);

        Template parsedTemplate = Template.Parse(url);
        PayloadParseTally.Parsed();
        IDictionary<string, object> obj =
            JsonConvert.DeserializeObject<IDictionary<string, object>>(data,
                new DictionaryConverter()) ?? new Dictionary<string, object>();
        Hash jsonHash = Hash.FromDictionary(obj);
        var uri = new Uri(parsedTemplate.Render(jsonHash));
        EnsureSameOrigin(url, uri);
        return uri;
    }

    /// <summary>
    /// The request the reply actually answers, when a redirect turned the sent method into another
    /// one; <c>null</c> when the reply answers what was sent.
    /// </summary>
    /// <remarks>
    /// .NET follows 301, 302 and 303 for a POST by sending a GET with no body. A GET or HEAD
    /// redirected stays what it was, so following it is harmless and is left alone.
    /// </remarks>
    internal static HttpRequestMessage? Redirected(HttpMethod sent, HttpResponseMessage response) =>
        sent != HttpMethod.Get && sent != HttpMethod.Head &&
        response.RequestMessage is { } landed && landed.Method != sent
            ? landed
            : null;

    /// <summary>An address for an error message: without its query or user info, which can hold keys.</summary>
    private static string Shown(Uri? uri) =>
        uri?.GetComponents(UriComponents.SchemeAndServer | UriComponents.Path, UriFormat.UriEscaped) ?? "(unknown)";

    /// <summary>
    /// Whether a 2xx reply says the call worked, for partners that answer errors with 200 and say so
    /// in the body (<c>{"success": false, "message": ...}</c>). Always true without a SuccessPath.
    /// </summary>
    private bool ReplySaysItWorked(string reply)
    {
        if (string.IsNullOrWhiteSpace(_options.SuccessPath)) return true;
        JToken? json;
        try { json = JToken.Parse(reply); }
        catch (JsonReaderException) { return false; }
        var value = json.SelectToken(_options.SuccessPath) is JValue v ? Convert.ToString(v.Value, CultureInfo.InvariantCulture) : null;
        var expected = string.IsNullOrWhiteSpace(_options.SuccessValue) ? "true" : _options.SuccessValue.Trim();
        return value is not null && value.Trim().Equals(expected, StringComparison.OrdinalIgnoreCase);
    }


    private Task<(string Token, bool FromCache)> SignIn(HttpClient client) =>
        HttpLogin.GetTokenReused(client, new LoginOptions(_options.LoginUrl!,
            new UserLoginModel()
            {
                Email = _options.LoginUsername,
                Password = _options.LoginPassword
            })
        {
            Body = _options.LoginBody,
            ContentType = _options.LoginContentType,
            TokenPath = _options.LoginTokenPath,
            ExpiresInPath = _options.LoginExpiresInPath,
            LifetimeSeconds = _options.LoginTokenLifetimeSeconds,
            Username = _options.LoginUsername,
            Password = _options.LoginPassword
        });

    /// <summary>
    /// Refuses a rendered URL that went somewhere the template does not allow. The values come
    /// from the message, so without this a payload such as <c>"path": ".attacker.example/x"</c>
    /// could send the request - and its credentials - to a host of its choosing.
    /// </summary>
    /// <remarks>
    /// The scheme must be the template's. A placeholder inside the host may fill in one DNS label
    /// and no more - no dots, no slashes - so <c>https://{{tenant}}.api.example</c> still reaches
    /// any tenant of api.example and nothing else. The port must be the template's unless the
    /// template leaves it to a placeholder, and the message may not add a user name.
    /// </remarks>
    internal static void EnsureSameOrigin(string template, Uri rendered)
    {
        var schemeEnd = template.IndexOf("://", StringComparison.Ordinal);
        if (schemeEnd < 0 || template[..schemeEnd].Contains("{{")) return;

        var authority = AuthorityOf(template, schemeEnd + 3);
        if (!authority.Contains("{{"))
        {
            // Nothing in the message can reach the host when the template spells it out.
            return;
        }

        var at = LastIndexOutsidePlaceholders(authority, '@');
        var hostAndPort = at < 0 ? authority : authority[(at + 1)..];

        string hostTemplate = hostAndPort, portTemplate = null;
        var colon = LastIndexOutsidePlaceholders(hostAndPort, ':');
        if (colon >= 0 && !hostAndPort.StartsWith('['))
        {
            hostTemplate = hostAndPort[..colon];
            portTemplate = hostAndPort[(colon + 1)..];
        }

        var pattern = "^" + string.Join("[a-z0-9-]*",
            System.Text.RegularExpressions.Regex.Split(hostTemplate.ToLowerInvariant(), @"\{\{.*?\}\}")
                .Select(System.Text.RegularExpressions.Regex.Escape)) + "$";

        var allowed =
            string.Equals(template[..schemeEnd], rendered.Scheme, StringComparison.OrdinalIgnoreCase) &&
            System.Text.RegularExpressions.Regex.IsMatch(rendered.IdnHost.ToLowerInvariant(), pattern) &&
            (portTemplate is null
                ? rendered.IsDefaultPort
                : portTemplate.Contains("{{") || portTemplate == rendered.Port.ToString()) &&
            (at >= 0 || string.IsNullOrEmpty(rendered.UserInfo));

        if (!allowed)
            throw new SWException(
                $"The message's values changed where this request goes: the URL template allows {authority} " +
                $"but rendered to {rendered.GetLeftPart(UriPartial.Authority)}.");
    }

    /// <summary>The authority of a URL template, read past placeholders so a '/' inside one doesn't end it.</summary>
    private static string AuthorityOf(string template, int start)
    {
        var i = start;
        while (i < template.Length)
        {
            if (template.AsSpan(i).StartsWith("{{"))
            {
                var close = template.IndexOf("}}", i + 2, StringComparison.Ordinal);
                i = close < 0 ? template.Length : close + 2;
                continue;
            }
            if (template[i] is '/' or '?' or '#') break;
            i++;
        }
        return template[start..i];
    }

    private static int LastIndexOutsidePlaceholders(string value, char c)
    {
        var found = -1;
        var depth = false;
        for (var i = 0; i < value.Length; i++)
        {
            if (!depth && value.AsSpan(i).StartsWith("{{")) { depth = true; i++; continue; }
            if (depth && value.AsSpan(i).StartsWith("}}")) { depth = false; i++; continue; }
            if (!depth && value[i] == c) found = i;
        }
        return found;
    }

    public string Name => "NativeHttpHandler";
    public void InitializeStartupValues(IDictionary<string, string> settings)
    {
        _options = settings.ConvertTo<HttpHandlerInput>();
        _xchangeId = settings.TryGetValue("xchangeid", out var xchangeId) && !string.IsNullOrWhiteSpace(xchangeId) ? xchangeId : null;
    }

    public Type StartupValuesType => typeof(HttpHandlerInput);
}