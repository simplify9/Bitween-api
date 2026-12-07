using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace SW.Bitween.UnitTests;

/// <summary>
/// Minimal in-process IMAP4rev1 server, enough of it for MailKit's ImapClient: LOGIN, AUTHENTICATE
/// XOAUTH2, LIST, CREATE, SELECT, UID SEARCH (UNSEEN, SEEN, ALL, UID set), UID FETCH BODY.PEEK[],
/// UID STORE, UID MOVE and LOGOUT. Folders hold messages with UIDs and flags the tests can read back.
/// </summary>
public sealed class FakeImapServer : IDisposable
{
    public sealed class Message
    {
        public uint Uid { get; init; }
        public string Raw { get; init; } = "";
        public HashSet<string> Flags { get; } = new(StringComparer.OrdinalIgnoreCase);
        public bool Seen => Flags.Contains(@"\Seen");
    }

    private readonly TcpListener _listener;
    private readonly CancellationTokenSource _cts = new();
    private readonly X509Certificate2? _tls;
    private readonly object _gate = new();

    public int Port { get; }
    public uint UidValidity { get; set; } = 777;
    public string ExpectedUser { get; set; } = "user";
    public string ExpectedPassword { get; set; } = "pass";
    public string ExpectedToken { get; set; } = "token-123";

    /// <summary>What the server says it can do. Microsoft 365 and Gmail both offer MOVE and UIDPLUS.</summary>
    public string Capabilities { get; set; } = "IMAP4rev1 SASL-IR AUTH=XOAUTH2 MOVE UIDPLUS";

    /// <summary>Folder name → its messages. INBOX always exists.</summary>
    public Dictionary<string, List<Message>> Folders { get; } = new(StringComparer.OrdinalIgnoreCase) { ["INBOX"] = new() };

    /// <summary>Every command line received, tags removed and secrets left in, for the tests to read.</summary>
    public ConcurrentQueue<string> Commands { get; } = new();

    /// <summary>Whether anyone got as far as sending a password or a token.</summary>
    public bool CredentialsSent { get; private set; }

    /// <summary>The decoded XOAUTH2 initial response, when one was sent.</summary>
    public string? XOAuth2 { get; private set; }

    public List<string> Created { get; } = new();

    uint _nextUid = 1;

    /// <param name="tls">With a certificate, TLS from the first byte, as on port 993.</param>
    public FakeImapServer(X509Certificate2? tls = null)
    {
        _tls = tls;
        _listener = new TcpListener(IPAddress.Loopback, 0);
        _listener.Start();
        Port = ((IPEndPoint)_listener.LocalEndpoint).Port;
        _ = AcceptLoop(_cts.Token);
    }

    public Message Add(string raw, bool seen = false, string folder = "INBOX", uint? uid = null)
    {
        lock (_gate)
        {
            var message = new Message { Uid = uid ?? _nextUid, Raw = raw };
            _nextUid = Math.Max(_nextUid, message.Uid) + 1;
            if (seen) message.Flags.Add(@"\Seen");
            if (!Folders.TryGetValue(folder, out var list)) Folders[folder] = list = new();
            list.Add(message);
            return message;
        }
    }

    public List<Message> Inbox => Folders["INBOX"];

    private async Task AcceptLoop(CancellationToken ct)
    {
        try
        {
            while (!ct.IsCancellationRequested)
            {
                var client = await _listener.AcceptTcpClientAsync(ct);
                _ = HandleClient(client, ct);
            }
        }
        catch (OperationCanceledException) { }
        catch (ObjectDisposedException) { }
    }

    private async Task HandleClient(TcpClient client, CancellationToken ct)
    {
        using var _ = client;
        await using var network = client.GetStream();
        Stream stream = network;
        if (_tls != null)
        {
            var ssl = new SslStream(network, leaveInnerStreamOpen: true);
            try { await ssl.AuthenticateAsServerAsync(_tls); }
            catch { return; }
            stream = ssl;
        }

        var reader = new StreamReader(stream, Encoding.UTF8, false, 4096, leaveOpen: true);
        async Task Send(string text)
        {
            var bytes = Encoding.UTF8.GetBytes(text);
            await stream.WriteAsync(bytes, ct);
            await stream.FlushAsync(ct);
        }

        var capabilities = Capabilities;
        await Send($"* OK [CAPABILITY {capabilities}] Fake IMAP ready\r\n");

        string? selected = null;
        var authenticated = false;

        try
        {
            while (!ct.IsCancellationRequested)
            {
                var line = await reader.ReadLineAsync(ct);
                if (line == null) break;

                var tokens = Tokenize(line);
                if (tokens.Count < 2) { await Send("* BAD empty command\r\n"); continue; }
                var tag = tokens[0];
                var command = tokens[1].ToUpperInvariant();
                var args = tokens.Skip(2).ToList();
                var uidCommand = command == "UID";
                if (uidCommand)
                {
                    command = "UID " + args[0].ToUpperInvariant();
                    args = args.Skip(1).ToList();
                }
                Commands.Enqueue(line[(tag.Length + 1)..]);

                switch (command)
                {
                    case "CAPABILITY":
                        await Send($"* CAPABILITY {capabilities}\r\n{tag} OK CAPABILITY completed\r\n");
                        break;

                    case "NOOP":
                        await Send($"{tag} OK NOOP completed\r\n");
                        break;

                    case "LOGIN":
                        CredentialsSent = true;
                        if (args.Count == 2 && args[0] == ExpectedUser && args[1] == ExpectedPassword)
                        {
                            authenticated = true;
                            await Send($"{tag} OK [CAPABILITY {capabilities}] LOGIN completed\r\n");
                        }
                        else await Send($"{tag} NO [AUTHENTICATIONFAILED] invalid credentials\r\n");
                        break;

                    case "AUTHENTICATE":
                    {
                        string? initial = args.Count > 1 ? args[1] : null;
                        if (initial == null)
                        {
                            await Send("+ \r\n");
                            initial = await reader.ReadLineAsync(ct);
                        }
                        CredentialsSent = true;
                        XOAuth2 = Encoding.UTF8.GetString(Convert.FromBase64String(initial ?? ""));
                        if (args[0].Equals("XOAUTH2", StringComparison.OrdinalIgnoreCase) &&
                            XOAuth2 == $"user={ExpectedUser}\u0001auth=Bearer {ExpectedToken}\u0001\u0001")
                        {
                            authenticated = true;
                            await Send($"{tag} OK [CAPABILITY {capabilities}] AUTHENTICATE completed\r\n");
                        }
                        else await Send($"{tag} NO [AUTHENTICATIONFAILED] invalid token\r\n");
                        break;
                    }

                    case "LOGOUT":
                        await Send($"* BYE logging out\r\n{tag} OK LOGOUT completed\r\n");
                        return;

                    case "LIST":
                    {
                        if (!authenticated) { await Send($"{tag} NO not authenticated\r\n"); break; }
                        var pattern = args.Count > 1 ? args[1] : "";
                        var response = new StringBuilder();
                        if (pattern == "")
                            response.Append("* LIST (\\Noselect) \"/\" \"\"\r\n");
                        else
                            lock (_gate)
                                foreach (var name in Folders.Keys.Where(f => Matches(f, pattern)))
                                    response.Append($"* LIST (\\HasNoChildren) \"/\" \"{name}\"\r\n");
                        await Send(response + $"{tag} OK LIST completed\r\n");
                        break;
                    }

                    case "CREATE":
                        lock (_gate)
                        {
                            Folders.TryAdd(args[0], new List<Message>());
                            Created.Add(args[0]);
                        }
                        await Send($"{tag} OK CREATE completed\r\n");
                        break;

                    case "SELECT":
                    case "EXAMINE":
                    {
                        if (!authenticated || !Folders.ContainsKey(args[0])) { await Send($"{tag} NO no such folder\r\n"); break; }
                        selected = Folders.Keys.First(k => k.Equals(args[0], StringComparison.OrdinalIgnoreCase));
                        List<Message> messages;
                        lock (_gate) messages = Folders[selected].ToList();
                        await Send(
                            "* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)\r\n" +
                            "* OK [PERMANENTFLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft \\*)] flags\r\n" +
                            $"* {messages.Count} EXISTS\r\n" +
                            "* 0 RECENT\r\n" +
                            $"* OK [UIDVALIDITY {UidValidity}] UIDs valid\r\n" +
                            $"* OK [UIDNEXT {_nextUid}] next UID\r\n" +
                            $"{tag} OK [{(command == "SELECT" ? "READ-WRITE" : "READ-ONLY")}] {command} completed\r\n");
                        break;
                    }

                    case "UID SEARCH":
                    case "SEARCH":
                    {
                        List<Message> messages;
                        lock (_gate) messages = Folders[selected!].ToList();
                        // UID SEARCH answers UIDs, SEARCH sequence numbers.
                        var hits = Search(messages, args).Select(m => uidCommand ? m.Uid : (uint)(messages.IndexOf(m) + 1));
                        await Send($"* SEARCH {string.Join(' ', hits)}\r\n{tag} OK SEARCH completed\r\n".Replace("SEARCH \r\n", "SEARCH\r\n"));
                        break;
                    }

                    case "UID FETCH":
                    {
                        List<Message> messages;
                        lock (_gate) messages = Folders[selected!].ToList();
                        var wanted = UidSet(args[0], messages);
                        foreach (var message in messages.Where(m => wanted.Contains(m.Uid)))
                        {
                            var seq = messages.IndexOf(message) + 1;
                            var body = Encoding.UTF8.GetBytes(message.Raw);
                            await Send($"* {seq} FETCH (UID {message.Uid} BODY[] {{{body.Length}}}\r\n");
                            await stream.WriteAsync(body, ct);
                            await Send(")\r\n");
                        }
                        await Send($"{tag} OK FETCH completed\r\n");
                        break;
                    }

                    case "UID STORE":
                    {
                        var response = new StringBuilder();
                        lock (_gate)
                        {
                            var messages = Folders[selected!];
                            var wanted = UidSet(args[0], messages);
                            var mode = args[1].ToUpperInvariant();
                            var flags = args.Skip(2).Select(f => f.Trim('(', ')')).Where(f => f.Length > 0).ToList();
                            foreach (var message in messages.Where(m => wanted.Contains(m.Uid)))
                            {
                                if (mode.StartsWith("+")) message.Flags.UnionWith(flags);
                                else if (mode.StartsWith("-")) message.Flags.ExceptWith(flags);
                                else { message.Flags.Clear(); message.Flags.UnionWith(flags); }
                                if (!mode.EndsWith(".SILENT"))
                                    response.Append($"* {messages.IndexOf(message) + 1} FETCH (UID {message.Uid} FLAGS ({string.Join(' ', message.Flags)}))\r\n");
                            }
                        }
                        await Send(response + $"{tag} OK STORE completed\r\n");
                        break;
                    }

                    case "UID MOVE":
                    case "MOVE":
                    {
                        var response = new StringBuilder();
                        lock (_gate)
                        {
                            if (!Folders.TryGetValue(args[1], out var target))
                            {
                                response.Append($"{tag} NO [TRYCREATE] no such folder\r\n");
                            }
                            else
                            {
                                var messages = Folders[selected!];
                                var wanted = uidCommand ? UidSet(args[0], messages) : SequenceSet(args[0], messages);
                                var from = new List<uint>();
                                var to = new List<uint>();
                                foreach (var message in messages.Where(m => wanted.Contains(m.Uid)).ToList())
                                {
                                    var seq = messages.IndexOf(message) + 1;
                                    messages.Remove(message);
                                    var moved = new Message { Uid = _nextUid++, Raw = message.Raw };
                                    moved.Flags.UnionWith(message.Flags);
                                    target.Add(moved);
                                    from.Add(message.Uid);
                                    to.Add(moved.Uid);
                                    response.Append($"* {seq} EXPUNGE\r\n");
                                }
                                response.Insert(0, $"* OK [COPYUID {UidValidity} {string.Join(',', from)} {string.Join(',', to)}] moved\r\n");
                                response.Append($"{tag} OK MOVE completed\r\n");
                            }
                        }
                        await Send(response.ToString());
                        break;
                    }

                    default:
                        await Send($"{tag} BAD unknown command {command}\r\n");
                        break;
                }
            }
        }
        catch (IOException) { }
        catch (OperationCanceledException) { }
    }

    static bool Matches(string folder, string pattern) =>
        pattern is "*" or "%" || folder.Equals(pattern, StringComparison.OrdinalIgnoreCase);

    /// <summary>Evaluates the subset of search keys MailKit sends for these queries: UNSEEN, SEEN, ALL, NOT, UID set.</summary>
    static IEnumerable<Message> Search(List<Message> messages, List<string> args)
    {
        var keys = args.Select(a => a.Trim('(', ')')).Where(a => a.Length > 0).ToList();
        IEnumerable<Message> result = messages;
        for (var i = 0; i < keys.Count; i++)
        {
            var key = keys[i].ToUpperInvariant();
            switch (key)
            {
                case "ALL": break;
                case "UNSEEN": result = result.Where(m => !m.Seen); break;
                case "SEEN": result = result.Where(m => m.Seen); break;
                case "NOT" when i + 1 < keys.Count && keys[i + 1].Equals("SEEN", StringComparison.OrdinalIgnoreCase):
                    result = result.Where(m => !m.Seen); i++; break;
                case "UID":
                    var set = UidSet(keys[++i], messages);
                    result = result.Where(m => set.Contains(m.Uid)).ToList();
                    break;
                default: throw new NotSupportedException($"The fake IMAP server can't search by {key}.");
            }
        }
        return result.ToList();
    }

    /// <summary>A UID set as IMAP reads it: "*" is the folder's highest UID, so n:* always includes the last message.</summary>
    static HashSet<uint> UidSet(string text, List<Message> messages)
    {
        var highest = messages.Count == 0 ? 0 : messages.Max(m => m.Uid);
        uint Value(string v) => v == "*" ? highest : uint.Parse(v);
        var set = new HashSet<uint>();
        foreach (var part in text.Split(','))
        {
            var bounds = part.Split(':');
            var a = Value(bounds[0]);
            var b = bounds.Length > 1 ? Value(bounds[1]) : a;
            var (low, high) = a <= b ? (a, b) : (b, a);
            foreach (var m in messages.Where(m => m.Uid >= low && m.Uid <= high)) set.Add(m.Uid);
        }
        return set;
    }

    /// <summary>A sequence-number set, answered as the UIDs of those messages.</summary>
    static HashSet<uint> SequenceSet(string text, List<Message> messages)
    {
        uint Value(string v) => v == "*" ? (uint)messages.Count : uint.Parse(v);
        var set = new HashSet<uint>();
        foreach (var part in text.Split(','))
        {
            var bounds = part.Split(':');
            var a = Value(bounds[0]);
            var b = bounds.Length > 1 ? Value(bounds[1]) : a;
            for (var i = Math.Min(a, b); i <= Math.Max(a, b) && i <= messages.Count; i++)
                if (i > 0) set.Add(messages[(int)i - 1].Uid);
        }
        return set;
    }

    /// <summary>Splits a command line into atoms and quoted strings, the quotes removed.</summary>
    static List<string> Tokenize(string line)
    {
        var tokens = new List<string>();
        var i = 0;
        while (i < line.Length)
        {
            if (line[i] == ' ') { i++; continue; }
            if (line[i] == '"')
            {
                var sb = new StringBuilder();
                i++;
                while (i < line.Length && line[i] != '"')
                {
                    if (line[i] == '\\' && i + 1 < line.Length) i++;
                    sb.Append(line[i++]);
                }
                i++;
                tokens.Add(sb.ToString());
            }
            else
            {
                var start = i;
                var depth = 0;
                while (i < line.Length && (line[i] != ' ' || depth > 0))
                {
                    if (line[i] == '[') depth++;
                    if (line[i] == ']') depth--;
                    i++;
                }
                tokens.Add(line[start..i]);
            }
        }
        return tokens;
    }

    public void Dispose()
    {
        _cts.Cancel();
        _listener.Stop();
    }
}
