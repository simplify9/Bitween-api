using System.Globalization;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using MailKit;
using MailKit.Net.Imap;
using MailKit.Search;
using MailKit.Security;
using MimeKit;
using SW.PrimitiveTypes;

namespace SW.Bitween.NativeAdapters.ImapReceiver;

/// <summary>
/// Reads unseen messages from an IMAP folder and hands each one on whole, as its raw RFC 822 bytes,
/// for whatever comes next to parse. A message taken in is marked read or moved, never deleted.
/// </summary>
/// <remarks>
/// <para>
/// The bookmark is the highest UID handed on, with the folder's UIDVALIDITY in front of it
/// (<c>{uidvalidity}:{uid}</c>). A message is taken when it is unseen and its UID is above the bookmark,
/// so one a person opened before the run, or one marked unread again after it was taken, is not taken
/// twice. When the folder's UIDVALIDITY changed, its UIDs mean something else and unseen alone decides.
/// </para>
/// <para>
/// Message bodies are fetched with BODY.PEEK, so reading one does not mark it read: only
/// <see cref="DeleteFile"/>, which Bitween calls once the message was taken in, does.
/// </para>
/// </remarks>
public class NativeImapReceiver : INativeInfolinkReceiver, IKeepsBookmark, IDisposable
{
    internal const string MicrosoftScope = "https://outlook.office365.com/.default";
    internal const string GoogleScope = "https://mail.google.com/";
    const string GoogleTokenEndpoint = "https://oauth2.googleapis.com/token";

    static readonly HttpClient SharedHttp = new(new SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(2) })
    {
        Timeout = TimeSpan.FromSeconds(60)
    };

    private ImapReceiverInput _options = new();
    private string? _givenBookmark;
    private ImapClient? _client;
    private IMailFolder? _folder;
    private IMailFolder? _moveTo;
    private uint _uidValidity;
    private uint? _after;
    private uint _highest;
    private string? _token;

    // For tests pointing at a local fake server: when set, these win over the settings.
    internal int? Port { get; set; }
    internal bool? UseSsl { get; set; }
    internal HttpMessageHandler? TokenHttp { get; set; }
    internal string? MicrosoftTokenUrl { get; set; }
    internal string? GoogleTokenUrl { get; set; }

    public string Name => "NativeImapReceiver";

    public Type StartupValuesType => typeof(ImapReceiverInput);

    public void InitializeStartupValues(IDictionary<string, string> settings)
    {
        _options = settings.ConvertTo<ImapReceiverInput>();
        _givenBookmark = settings.FirstOrDefault(s =>
            string.Equals(s.Key, "__bookmark__", StringComparison.OrdinalIgnoreCase)).Value;
    }

    /// <summary>
    /// Implicit TLS on 993 unless the settings say otherwise. The server's certificate must be valid
    /// or, when a thumbprint is pinned, be exactly that certificate; either way it's checked before
    /// any credential goes.
    /// </summary>
    public async Task Initialize()
    {
        var auth = AuthType();
        var afterRead = AfterRead();
        var security = UseSsl switch
        {
            true => SecureSocketOptions.SslOnConnect,
            false => SecureSocketOptions.None,
            null => (_options.Encryption ?? "").Trim().ToLowerInvariant() switch
            {
                "" or "implicit" => SecureSocketOptions.SslOnConnect,
                "explicit" => SecureSocketOptions.StartTls,
                // No unencrypted option: the receiver always sends a password or a token.
                _ => throw new ArgumentException($"Unknown Encryption '{_options.Encryption}': use implicit or explicit."),
            },
        };
        var port = Port ?? _options.Port ?? (security == SecureSocketOptions.SslOnConnect ? 993 : 143);

        _client = new ImapClient();
        string? refused = null;
        if (!string.IsNullOrWhiteSpace(_options.CertificateThumbprint))
        {
            var pinned = FtpTransfer.NormalizeThumbprint(_options.CertificateThumbprint);
            _client.ServerCertificateValidationCallback = (_, certificate, _, _) =>
            {
                var presented = certificate == null ? "" : FtpTransfer.Thumbprint(certificate);
                if (presented == pinned) return true;
                refused = presented;
                return false;
            };
        }

        try
        {
            await _client.ConnectAsync(_options.Host, port, security);
        }
        catch (Exception) when (refused is not null)
        {
            throw new InvalidOperationException(
                $"The IMAP server's certificate (SHA-256 {refused}) is not the one configured. Refusing to send credentials to it.");
        }

        if (auth == "password")
            await _client.AuthenticateAsync(_options.Username, _options.Password!);
        else
            await _client.AuthenticateAsync(new SaslMechanismOAuth2(_options.Username, await Token(auth)));

        _folder = string.Equals(_options.Folder?.Trim(), "INBOX", StringComparison.OrdinalIgnoreCase) || string.IsNullOrWhiteSpace(_options.Folder)
            ? _client.Inbox
            : await _client.GetFolderAsync(_options.Folder.Trim());
        await _folder.OpenAsync(FolderAccess.ReadWrite);
        _uidValidity = _folder.UidValidity;
        _after = AfterBookmark(_givenBookmark, _uidValidity);

        // Found or made before anything is taken, so a folder that can't be had fails the run
        // rather than leaving messages taken and not moved.
        if (afterRead == "move") _moveTo = await GetOrCreateFolder(_options.MoveToFolder!.Trim());
    }

    /// <summary>The UID to start above, when the bookmark is for this UIDVALIDITY; otherwise none.</summary>
    internal static uint? AfterBookmark(string? bookmark, uint uidValidity)
    {
        if (string.IsNullOrWhiteSpace(bookmark)) return null;
        var parts = bookmark.Split(':');
        if (parts.Length != 2) return null;
        if (!uint.TryParse(parts[0], NumberStyles.None, CultureInfo.InvariantCulture, out var validity) || validity != uidValidity) return null;
        return uint.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out var uid) ? uid : null;
    }

    public async Task<IEnumerable<string>> ListFiles()
    {
        SearchQuery query = SearchQuery.NotSeen;
        if (_after is { } after)
            query = query.And(SearchQuery.Uids(new UniqueIdRange(new UniqueId(_uidValidity, after + 1), UniqueId.MaxValue)));

        var found = await _folder!.SearchAsync(query);
        // "n:*" matches the folder's last message even when its UID is below n, so filter again here.
        return found
            .Where(u => _after == null || u.Id > _after)
            .Select(u => u.Id)
            .Distinct()
            .OrderBy(id => id)
            .Take(Math.Max(1, _options.BatchSize))
            .Select(id => id.ToString(CultureInfo.InvariantCulture))
            .ToList();
    }

    public async Task<XchangeFile> GetFile(string fileId)
    {
        var uid = ParseUid(fileId);
        byte[] raw;
        await using (var stream = await _folder!.GetStreamAsync(uid))
        using (var copy = new MemoryStream())
        {
            await stream.CopyToAsync(copy);
            raw = copy.ToArray();
        }

        string? subject = null;
        try
        {
            using var parse = new MemoryStream(raw, writable: false);
            subject = (await MimeMessage.LoadAsync(parse)).Subject;
        }
        catch (FormatException)
        {
            // A message MimeKit can't parse is still handed on whole; it just has no subject to name it by.
        }

        var data = new JsonObject
        {
            ["Eml"] = Convert.ToBase64String(raw),
            ["Mailbox"] = string.IsNullOrWhiteSpace(_options.Mailbox) ? _options.Username : _options.Mailbox,
            ["Uid"] = uid.Id.ToString(CultureInfo.InvariantCulture),
        }.ToJsonString();

        return new XchangeFile(data, FileName(subject, uid.Id)) { ContentType = "application/json" };
    }

    /// <summary>The subject, made safe to use as a file name; message-{uid}.eml.json when it has none.</summary>
    internal static string FileName(string? subject, uint uid)
    {
        var invalid = Path.GetInvalidFileNameChars().Concat(['/', '\\', ':', '*', '?', '"', '<', '>', '|']).ToHashSet();
        var cleaned = new StringBuilder();
        foreach (var c in subject ?? "")
            cleaned.Append(char.IsControl(c) || invalid.Contains(c) ? ' ' : c);
        var name = string.Join(' ', cleaned.ToString().Split(' ', StringSplitOptions.RemoveEmptyEntries)).Trim('.', ' ');
        if (name.Length > 150) name = name[..150].TrimEnd('.', ' ');
        return name.Length == 0 ? $"message-{uid}.eml.json" : name;
    }

    /// <summary>
    /// Called once the message was taken in: marks it read, or moves it. Never deletes it.
    /// </summary>
    public async Task DeleteFile(string fileId)
    {
        var uid = ParseUid(fileId);
        if (_moveTo != null)
            await _folder!.MoveToAsync(uid, _moveTo);
        else
            await _folder!.AddFlagsAsync(uid, MessageFlags.Seen, true);
        _highest = Math.Max(_highest, uid.Id);
    }

    public Task<string?> Bookmark() =>
        Task.FromResult(_highest == 0 ? null : $"{_uidValidity.ToString(CultureInfo.InvariantCulture)}:{_highest.ToString(CultureInfo.InvariantCulture)}");

    public async Task Finalize()
    {
        if (_client == null) return;
        if (_client.IsConnected) await _client.DisconnectAsync(true);
        _client.Dispose();
        _client = null;
        _folder = null;
        _moveTo = null;
    }

    /// <summary>Closes a connection a run left open - one that failed before Finalize.</summary>
    public void Dispose()
    {
        try { _client?.Dispose(); } catch { /* closing only */ }
        _client = null;
    }

    UniqueId ParseUid(string fileId) =>
        uint.TryParse(fileId, NumberStyles.None, CultureInfo.InvariantCulture, out var id) && id > 0
            ? new UniqueId(_uidValidity, id)
            : throw new ArgumentException($"'{fileId}' is not a message UID.");

    string AuthType()
    {
        var auth = (_options.AuthType ?? "").Trim().ToLowerInvariant();
        if (auth == "") auth = "password";
        string?[] given = auth switch
        {
            "password" => [Missing(nameof(ImapReceiverInput.Password), _options.Password)],
            "oauth2-microsoft" =>
            [
                Missing(nameof(ImapReceiverInput.TenantId), _options.TenantId),
                Missing(nameof(ImapReceiverInput.ClientId), _options.ClientId),
                Missing(nameof(ImapReceiverInput.ClientSecret), _options.ClientSecret),
            ],
            "oauth2-google" => [Missing(nameof(ImapReceiverInput.ServiceAccountJson), _options.ServiceAccountJson)],
            _ => throw new ArgumentException(
                $"Unknown AuthType '{_options.AuthType}': use password, oauth2-microsoft or oauth2-google."),
        };
        var missing = given.OfType<string>().ToArray();
        if (missing.Length > 0)
            throw new ArgumentException($"AuthType {auth} needs {string.Join(", ", missing)}.");
        if (string.IsNullOrWhiteSpace(_options.Username))
            throw new ArgumentException("Username is required: the account, or with OAuth2 the mailbox's email address.");
        return auth;
    }

    static string? Missing(string name, string? value) => string.IsNullOrWhiteSpace(value) ? name : null;

    string AfterRead()
    {
        var afterRead = (_options.AfterRead ?? "").Trim().ToLowerInvariant();
        return afterRead switch
        {
            "" or "mark-read" => "mark-read",
            "move" when string.IsNullOrWhiteSpace(_options.MoveToFolder) =>
                throw new ArgumentException("AfterRead move needs MoveToFolder."),
            "move" => "move",
            _ => throw new ArgumentException($"Unknown AfterRead '{_options.AfterRead}': use mark-read or move."),
        };
    }

    /// <summary>The folder at <paramref name="path"/>, each missing level created under the personal namespace.</summary>
    async Task<IMailFolder> GetOrCreateFolder(string path)
    {
        try
        {
            return await _client!.GetFolderAsync(path);
        }
        catch (FolderNotFoundException)
        {
        }

        var client = _client!;
        IMailFolder root = (client.PersonalNamespaces.Count > 0
                               ? client.GetFolder(client.PersonalNamespaces[0])
                               : client.Inbox.ParentFolder)
                           ?? throw new InvalidOperationException("The IMAP server has no folder to create MoveToFolder under.");
        var separator = root.DirectorySeparator == '\0' ? '/' : root.DirectorySeparator;
        var folder = root;
        foreach (var level in path.Split(separator, StringSplitOptions.RemoveEmptyEntries))
        {
            try
            {
                folder = await folder.GetSubfolderAsync(level);
            }
            catch (FolderNotFoundException)
            {
                folder = await folder.CreateAsync(level, true)
                         ?? throw new InvalidOperationException($"The IMAP server did not create the folder '{level}'.");
            }
        }

        return folder;
    }

    // One token per run: each run is a new instance, so nothing outlives it.
    async Task<string> Token(string auth)
    {
        if (_token != null) return _token;
        _token = auth == "oauth2-microsoft" ? await MicrosoftToken() : await GoogleToken();
        return _token;
    }

    HttpClient? _testHttp;
    HttpClient Http => TokenHttp == null ? SharedHttp : _testHttp ??= new HttpClient(TokenHttp, disposeHandler: false);

    async Task<string> MicrosoftToken()
    {
        var url = MicrosoftTokenUrl ??
                  $"https://login.microsoftonline.com/{Uri.EscapeDataString(_options.TenantId!.Trim())}/oauth2/v2.0/token";
        using var form = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "client_credentials",
            ["client_id"] = _options.ClientId!.Trim(),
            ["client_secret"] = _options.ClientSecret!,
            ["scope"] = MicrosoftScope,
        });
        return await RequestToken(url, form, "Microsoft");
    }

    async Task<string> GoogleToken()
    {
        string clientEmail, privateKey;
        try
        {
            var key = JsonNode.Parse(_options.ServiceAccountJson!)!;
            clientEmail = key["client_email"]!.GetValue<string>();
            privateKey = key["private_key"]!.GetValue<string>();
        }
        catch (Exception e) when (e is JsonException or NullReferenceException or InvalidOperationException)
        {
            throw new ArgumentException("ServiceAccountJson is not a service account's JSON key: it needs client_email and private_key.");
        }

        var url = GoogleTokenUrl ?? GoogleTokenEndpoint;
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var header = Base64Url(JsonSerializer.SerializeToUtf8Bytes(new { alg = "RS256", typ = "JWT" }));
        var claims = Base64Url(JsonSerializer.SerializeToUtf8Bytes(new
        {
            iss = clientEmail,
            sub = _options.Username.Trim(),
            scope = GoogleScope,
            aud = GoogleTokenEndpoint,
            iat = now,
            exp = now + 3600,
        }));
        using var rsa = RSA.Create();
        rsa.ImportFromPem(privateKey);
        var signature = rsa.SignData(Encoding.ASCII.GetBytes($"{header}.{claims}"), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);

        using var form = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "urn:ietf:params:oauth:grant-type:jwt-bearer",
            ["assertion"] = $"{header}.{claims}.{Base64Url(signature)}",
        });
        return await RequestToken(url, form, "Google");
    }

    static string Base64Url(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    async Task<string> RequestToken(string url, HttpContent form, string provider)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, url) { Content = form };
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        using var response = await Http.SendAsync(request);
        var body = await response.Content.ReadAsStringAsync();
        JsonNode? json = null;
        try { json = JsonNode.Parse(body); } catch (JsonException) { }

        var token = json?["access_token"]?.GetValue<string>();
        if (response.IsSuccessStatusCode && !string.IsNullOrEmpty(token)) return token;

        var reason = json?["error_description"]?.GetValue<string>() ?? json?["error"]?.GetValue<string>() ?? $"HTTP {(int)response.StatusCode}";
        throw new InvalidOperationException($"{provider} refused the token for the mailbox: {reason}");
    }
}
