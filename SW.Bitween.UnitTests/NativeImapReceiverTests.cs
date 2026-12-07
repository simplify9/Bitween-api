using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using SW.Bitween.NativeAdapters;
using SW.Bitween.NativeAdapters.ImapReceiver;

namespace SW.Bitween.UnitTests;

[TestClass]
public class NativeImapReceiverTests
{
    static string Email(string subject, string body = "Please quote 3 pallets to Lyon.") =>
        $"From: Sender <sender@example.org>\r\nTo: intake@example.org\r\nSubject: {subject}\r\n" +
        "Message-ID: <m1@example.org>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n" +
        body + "\r\n";

    static Dictionary<string, string> Settings(Dictionary<string, string>? extra = null)
    {
        var settings = new Dictionary<string, string>
        {
            ["Host"] = "127.0.0.1",
            ["Username"] = "user",
            ["Password"] = "pass",
        };
        foreach (var (k, v) in extra ?? new()) settings[k] = v;
        return settings;
    }

    static NativeImapReceiver Receiver(FakeImapServer server, Dictionary<string, string>? extra = null)
    {
        var receiver = new NativeImapReceiver { Port = server.Port, UseSsl = false };
        receiver.InitializeStartupValues(Settings(extra));
        return receiver;
    }

    /// <summary>Runs the receiver the way Bitween does: every listed message taken, then the bookmark asked for.</summary>
    static async Task<(List<string> Uids, List<SW.PrimitiveTypes.XchangeFile> Files, string? Bookmark)> Run(NativeImapReceiver receiver)
    {
        await receiver.Initialize();
        var uids = (await receiver.ListFiles()).ToList();
        var files = new List<SW.PrimitiveTypes.XchangeFile>();
        foreach (var uid in uids)
        {
            files.Add(await receiver.GetFile(uid));
            await receiver.DeleteFile(uid);
        }
        var bookmark = await receiver.Bookmark();
        await receiver.Finalize();
        return (uids, files, bookmark);
    }

    [TestMethod]
    public async Task Signs_in_with_the_password_and_takes_only_unseen_messages()
    {
        using var server = new FakeImapServer();
        server.Add(Email("Old"), seen: true);
        server.Add(Email("Quote one"));
        server.Add(Email("Quote two"));

        var (uids, files, bookmark) = await Run(Receiver(server));

        CollectionAssert.AreEqual(new[] { "2", "3" }, uids);
        Assert.AreEqual("Quote one", files[0].Filename);
        Assert.IsTrue(server.Commands.Any(c => c.StartsWith("LOGIN ")), "signs in with LOGIN");
        Assert.IsNull(server.XOAuth2);
        Assert.AreEqual("777:3", bookmark);
    }

    [TestMethod]
    public async Task A_wrong_password_fails_initialize()
    {
        using var server = new FakeImapServer { ExpectedPassword = "other" };
        await Assert.ThrowsExceptionAsync<MailKit.Security.AuthenticationException>(() => Receiver(server).Initialize());
    }

    [TestMethod]
    public async Task Takes_unseen_messages_above_the_bookmark_only()
    {
        using var server = new FakeImapServer();
        server.Add(Email("1"));
        server.Add(Email("2"));
        server.Add(Email("3"), seen: true);
        server.Add(Email("4"));

        var (uids, _, bookmark) = await Run(Receiver(server, new() { ["__bookmark__"] = "777:2" }));

        CollectionAssert.AreEqual(new[] { "4" }, uids);
        Assert.AreEqual("777:4", bookmark);
        Assert.IsFalse(server.Inbox[0].Seen, "a message below the bookmark is left as it is");
    }

    [TestMethod]
    public async Task A_bookmark_above_every_uid_takes_nothing_though_n_star_matches_the_last_message()
    {
        using var server = new FakeImapServer();
        server.Add(Email("1"));
        server.Add(Email("2"));

        var receiver = Receiver(server, new() { ["__bookmark__"] = "777:9" });
        await receiver.Initialize();
        var uids = (await receiver.ListFiles()).ToList();
        var bookmark = await receiver.Bookmark();
        await receiver.Finalize();

        Assert.AreEqual(0, uids.Count);
        Assert.IsNull(bookmark, "nothing taken leaves the bookmark as it was");
    }

    [TestMethod]
    public async Task A_changed_uidvalidity_falls_back_to_unseen_only()
    {
        using var server = new FakeImapServer { UidValidity = 900 };
        server.Add(Email("1"));
        server.Add(Email("2"), seen: true);
        server.Add(Email("3"));

        var (uids, _, bookmark) = await Run(Receiver(server, new() { ["__bookmark__"] = "777:5" }));

        CollectionAssert.AreEqual(new[] { "1", "3" }, uids);
        Assert.AreEqual("900:3", bookmark);
    }

    [TestMethod]
    public async Task BatchSize_takes_the_oldest_first()
    {
        using var server = new FakeImapServer();
        for (var i = 0; i < 5; i++) server.Add(Email($"m{i}"));

        var receiver = Receiver(server, new() { ["BatchSize"] = "2" });
        await receiver.Initialize();
        var uids = (await receiver.ListFiles()).ToList();
        await receiver.Finalize();

        CollectionAssert.AreEqual(new[] { "1", "2" }, uids);
    }

    [TestMethod]
    public async Task Reading_a_message_does_not_mark_it_read_and_mark_read_does_after_it_was_taken()
    {
        using var server = new FakeImapServer();
        server.Add(Email("Quote"));

        var receiver = Receiver(server);
        await receiver.Initialize();
        var uid = (await receiver.ListFiles()).Single();
        await receiver.GetFile(uid);
        Assert.IsFalse(server.Inbox[0].Seen, "fetched with BODY.PEEK");
        Assert.IsTrue(server.Commands.Any(c => c.Contains("BODY.PEEK[]")));

        await receiver.DeleteFile(uid);
        await receiver.Finalize();

        Assert.AreEqual(1, server.Inbox.Count, "never deleted");
        Assert.IsTrue(server.Inbox[0].Seen);
        Assert.IsFalse(server.Inbox[0].Flags.Contains(@"\Deleted"));
        Assert.IsFalse(server.Commands.Any(c => c.Contains("EXPUNGE")));
    }

    [TestMethod]
    public async Task Move_creates_the_folder_and_moves_the_message_there()
    {
        using var server = new FakeImapServer();
        server.Add(Email("Quote"));
        server.Add(Email("Other"), seen: true);

        var (uids, _, bookmark) = await Run(Receiver(server, new() { ["AfterRead"] = "move", ["MoveToFolder"] = "Processed" }));

        CollectionAssert.AreEqual(new[] { "1" }, uids);
        CollectionAssert.Contains(server.Created, "Processed");
        Assert.AreEqual(1, server.Inbox.Count, "only the taken message left the inbox");
        Assert.AreEqual("Other", MimeKit.MimeMessage.Load(new System.IO.MemoryStream(Encoding.UTF8.GetBytes(server.Inbox[0].Raw))).Subject);
        Assert.AreEqual(1, server.Folders["Processed"].Count);
        Assert.AreEqual("777:1", bookmark);
    }

    [TestMethod]
    public async Task Move_into_a_folder_that_exists_creates_nothing()
    {
        using var server = new FakeImapServer();
        server.Folders["Done"] = new();
        server.Add(Email("Quote"));

        await Run(Receiver(server, new() { ["AfterRead"] = "move", ["MoveToFolder"] = "Done" }));

        Assert.AreEqual(0, server.Created.Count);
        Assert.AreEqual(1, server.Folders["Done"].Count);
        Assert.AreEqual(0, server.Inbox.Count);
    }

    [TestMethod]
    public async Task Move_works_on_a_server_without_uidplus()
    {
        using var server = new FakeImapServer { Capabilities = "IMAP4rev1 SASL-IR AUTH=XOAUTH2 MOVE" };
        server.Add(Email("Seen"), seen: true);
        server.Add(Email("Quote"));

        await Run(Receiver(server, new() { ["AfterRead"] = "move", ["MoveToFolder"] = "Done" }));

        Assert.AreEqual(1, server.Folders["Done"].Count);
        Assert.AreEqual(1, server.Inbox.Count);
        Assert.IsTrue(server.Inbox[0].Seen, "the message left behind is the one that was already read");
    }

    [TestMethod]
    public async Task Each_message_is_handed_on_whole_as_json()
    {
        using var server = new FakeImapServer();
        var raw = Email("=?utf-8?B?" + Convert.ToBase64String(Encoding.UTF8.GetBytes("Devis: Lyon / Paris ✓")) + "?=");
        server.Add(raw);

        var (_, files, _) = await Run(Receiver(server, new() { ["Mailbox"] = "Quotes FR" }));

        var file = files.Single();
        Assert.AreEqual("application/json", file.ContentType);
        Assert.AreEqual("Devis Lyon Paris ✓", file.Filename);
        using var json = JsonDocument.Parse(file.Data);
        CollectionAssert.AreEqual(new[] { "Eml", "Mailbox", "Uid" }, json.RootElement.EnumerateObject().Select(p => p.Name).ToArray());
        Assert.AreEqual(raw, Encoding.UTF8.GetString(Convert.FromBase64String(json.RootElement.GetProperty("Eml").GetString()!)));
        Assert.AreEqual("Quotes FR", json.RootElement.GetProperty("Mailbox").GetString());
        Assert.AreEqual("1", json.RootElement.GetProperty("Uid").GetString());
    }

    [TestMethod]
    public async Task A_message_without_a_subject_is_named_after_its_uid_and_Mailbox_defaults_to_the_username()
    {
        using var server = new FakeImapServer();
        server.Add("From: a@example.org\r\nTo: b@example.org\r\n\r\nNo subject here.\r\n");

        var (_, files, _) = await Run(Receiver(server));

        Assert.AreEqual("message-1.eml.json", files[0].Filename);
        using var json = JsonDocument.Parse(files[0].Data);
        Assert.AreEqual("user", json.RootElement.GetProperty("Mailbox").GetString());
    }

    [TestMethod]
    public void File_names_are_sanitised()
    {
        Assert.AreEqual("a b c d", NativeImapReceiver.FileName("a/b\\c:\td", 1));
        Assert.AreEqual("message-7.eml.json", NativeImapReceiver.FileName("  ..  ", 7));
        Assert.AreEqual(150, NativeImapReceiver.FileName(new string('x', 400), 1).Length);
    }

    [TestMethod]
    public void A_bookmark_is_read_only_for_the_same_uidvalidity()
    {
        Assert.AreEqual(12u, NativeImapReceiver.AfterBookmark("5:12", 5));
        Assert.IsNull(NativeImapReceiver.AfterBookmark("4:12", 5));
        Assert.IsNull(NativeImapReceiver.AfterBookmark("12", 5));
        Assert.IsNull(NativeImapReceiver.AfterBookmark("x:y", 5));
        Assert.IsNull(NativeImapReceiver.AfterBookmark(null, 5));
    }

    // --- OAuth2 ---

    sealed class TokenEndpoint(Func<HttpRequestMessage, string, HttpResponseMessage> answer) : HttpMessageHandler
    {
        public List<(Uri Url, Dictionary<string, string> Form)> Requests { get; } = new();

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var body = await request.Content!.ReadAsStringAsync(cancellationToken);
            var form = body.Split('&').Select(p => p.Split('=')).ToDictionary(p => WebUtility.UrlDecode(p[0]), p => WebUtility.UrlDecode(p[1]));
            Requests.Add((request.RequestUri!, form));
            return answer(request, body);
        }
    }

    static HttpResponseMessage Json(string json, HttpStatusCode status = HttpStatusCode.OK) =>
        new(status) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    [TestMethod]
    public async Task Microsoft_oauth2_gets_a_client_credentials_token_and_signs_in_with_xoauth2()
    {
        using var server = new FakeImapServer { ExpectedUser = "intake@contoso.example" };
        server.Add(Email("Quote"));
        var endpoint = new TokenEndpoint((_, _) => Json("{\"access_token\":\"token-123\",\"token_type\":\"Bearer\",\"expires_in\":3599}"));

        var receiver = new NativeImapReceiver { Port = server.Port, UseSsl = false, TokenHttp = endpoint };
        receiver.InitializeStartupValues(new Dictionary<string, string>
        {
            ["Host"] = "127.0.0.1",
            ["AuthType"] = "oauth2-microsoft",
            ["Username"] = "intake@contoso.example",
            ["TenantId"] = "contoso.example",
            ["ClientId"] = "app-id",
            ["ClientSecret"] = "app-secret",
        });
        var (uids, _, _) = await Run(receiver);

        Assert.AreEqual(1, uids.Count);
        var (url, form) = endpoint.Requests.Single();
        Assert.AreEqual("https://login.microsoftonline.com/contoso.example/oauth2/v2.0/token", url.ToString());
        Assert.AreEqual("client_credentials", form["grant_type"]);
        Assert.AreEqual("app-id", form["client_id"]);
        Assert.AreEqual("app-secret", form["client_secret"]);
        Assert.AreEqual("https://outlook.office365.com/.default", form["scope"]);
        Assert.AreEqual("user=intake@contoso.example\u0001auth=Bearer token-123\u0001\u0001", server.XOAuth2);
        Assert.IsTrue(server.Commands.Any(c => c.StartsWith("AUTHENTICATE XOAUTH2")));
        Assert.IsFalse(server.Commands.Any(c => c.StartsWith("LOGIN")));
    }

    [TestMethod]
    public async Task A_refused_token_says_why_and_sends_nothing_to_the_mail_server()
    {
        using var server = new FakeImapServer();
        var endpoint = new TokenEndpoint((_, _) => Json(
            "{\"error\":\"invalid_client\",\"error_description\":\"AADSTS7000215: Invalid client secret provided.\"}", HttpStatusCode.Unauthorized));

        var receiver = new NativeImapReceiver { Port = server.Port, UseSsl = false, TokenHttp = endpoint };
        receiver.InitializeStartupValues(new Dictionary<string, string>
        {
            ["Host"] = "127.0.0.1", ["AuthType"] = "oauth2-microsoft", ["Username"] = "a@b.example",
            ["TenantId"] = "t", ["ClientId"] = "c", ["ClientSecret"] = "wrong",
        });

        var refused = await Assert.ThrowsExceptionAsync<InvalidOperationException>(() => receiver.Initialize());
        StringAssert.Contains(refused.Message, "Invalid client secret");
        Assert.IsFalse(server.CredentialsSent);
        receiver.Dispose();
    }

    [TestMethod]
    public async Task Google_oauth2_signs_a_jwt_for_the_mailbox_and_signs_in_with_xoauth2()
    {
        using var server = new FakeImapServer { ExpectedUser = "intake@example.org" };
        server.Add(Email("Quote"));
        using var key = RSA.Create(2048);
        var serviceAccount = JsonSerializer.Serialize(new
        {
            type = "service_account",
            client_email = "bitween@project.iam.gserviceaccount.com",
            private_key = key.ExportPkcs8PrivateKeyPem(),
        });
        var endpoint = new TokenEndpoint((_, _) => Json("{\"access_token\":\"token-123\",\"expires_in\":3600}"));

        var receiver = new NativeImapReceiver { Port = server.Port, UseSsl = false, TokenHttp = endpoint };
        receiver.InitializeStartupValues(new Dictionary<string, string>
        {
            ["Host"] = "127.0.0.1",
            ["AuthType"] = "oauth2-google",
            ["Username"] = "intake@example.org",
            ["ServiceAccountJson"] = serviceAccount,
        });
        await Run(receiver);

        var (url, form) = endpoint.Requests.Single();
        Assert.AreEqual("https://oauth2.googleapis.com/token", url.ToString());
        Assert.AreEqual("urn:ietf:params:oauth:grant-type:jwt-bearer", form["grant_type"]);
        var parts = form["assertion"].Split('.');
        Assert.AreEqual(3, parts.Length);
        Assert.IsTrue(key.VerifyData(Encoding.ASCII.GetBytes(parts[0] + "." + parts[1]), FromBase64Url(parts[2]),
            HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1), "signed with the service account's key");
        using var claims = JsonDocument.Parse(FromBase64Url(parts[1]));
        Assert.AreEqual("bitween@project.iam.gserviceaccount.com", claims.RootElement.GetProperty("iss").GetString());
        Assert.AreEqual("intake@example.org", claims.RootElement.GetProperty("sub").GetString());
        Assert.AreEqual("https://mail.google.com/", claims.RootElement.GetProperty("scope").GetString());
        Assert.AreEqual("https://oauth2.googleapis.com/token", claims.RootElement.GetProperty("aud").GetString());
        Assert.AreEqual("user=intake@example.org\u0001auth=Bearer token-123\u0001\u0001", server.XOAuth2);
    }

    static byte[] FromBase64Url(string s)
    {
        s = s.Replace('-', '+').Replace('_', '/');
        return Convert.FromBase64String(s.PadRight(s.Length + (4 - s.Length % 4) % 4, '='));
    }

    // --- Settings checked before connecting ---

    [DataTestMethod]
    [DataRow("AuthType", "kerberos", "Unknown AuthType")]
    [DataRow("AfterRead", "delete", "Unknown AfterRead")]
    [DataRow("AfterRead", "move", "needs MoveToFolder")]
    [DataRow("Encryption", "none", "Unknown Encryption")]
    public async Task Bad_settings_are_refused_before_connecting(string name, string value, string message)
    {
        var receiver = new NativeImapReceiver();
        receiver.InitializeStartupValues(Settings(new() { [name] = value }));
        var refused = await Assert.ThrowsExceptionAsync<ArgumentException>(() => receiver.Initialize());
        StringAssert.Contains(refused.Message, message);
    }

    [TestMethod]
    public async Task Microsoft_oauth2_without_its_settings_names_what_is_missing()
    {
        var receiver = new NativeImapReceiver();
        receiver.InitializeStartupValues(new Dictionary<string, string>
            { ["Host"] = "h", ["Username"] = "u", ["AuthType"] = "oauth2-microsoft", ["ClientId"] = "c" });
        var refused = await Assert.ThrowsExceptionAsync<ArgumentException>(() => receiver.Initialize());
        StringAssert.Contains(refused.Message, "TenantId, ClientSecret");
    }

    // --- TLS ---

    static X509Certificate2 SelfSigned()
    {
        using var key = RSA.Create(2048);
        var request = new CertificateRequest("CN=mail.lab.local", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        using var cert = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(30));
        // Exported and read back, so the server can use its private key on every platform.
        return X509CertificateLoader.LoadPkcs12(cert.Export(X509ContentType.Pfx), null);
    }

    static NativeImapReceiver Pinned(FakeImapServer server, string? thumbprint)
    {
        var receiver = new NativeImapReceiver();
        var settings = Settings(new() { ["Port"] = server.Port.ToString() });
        if (thumbprint != null) settings["CertificateThumbprint"] = thumbprint;
        receiver.InitializeStartupValues(settings);
        return receiver;
    }

    [TestMethod]
    public async Task A_pinned_certificate_is_trusted_though_self_signed()
    {
        using var cert = SelfSigned();
        using var server = new FakeImapServer(tls: cert);
        server.Add(Email("Quote"));
        var thumbprint = Convert.ToHexString(SHA256.HashData(cert.RawData));
        var receiver = Pinned(server, "SHA256:" + thumbprint.ToLowerInvariant());

        await receiver.Initialize();
        Assert.AreEqual(1, (await receiver.ListFiles()).Count());
        await receiver.Finalize();
    }

    [TestMethod]
    public async Task Another_certificate_than_the_pinned_one_is_refused_before_credentials_go()
    {
        using var cert = SelfSigned();
        using var server = new FakeImapServer(tls: cert);
        var receiver = Pinned(server, new string('A', 64));

        var refused = await Assert.ThrowsExceptionAsync<InvalidOperationException>(() => receiver.Initialize());
        StringAssert.Contains(refused.Message, "not the one configured");
        StringAssert.Contains(refused.Message, "IMAP");
        Assert.IsFalse(server.CredentialsSent);
        receiver.Dispose();
    }

    [TestMethod]
    public async Task Without_a_pin_a_self_signed_certificate_is_refused()
    {
        using var cert = SelfSigned();
        using var server = new FakeImapServer(tls: cert);
        var receiver = Pinned(server, null);

        await Assert.ThrowsExceptionAsync<MailKit.Security.SslHandshakeException>(() => receiver.Initialize());
        Assert.IsFalse(server.CredentialsSent);
        receiver.Dispose();
    }

    [TestMethod]
    public void It_keeps_a_bookmark_and_closes_what_it_opened()
    {
        Assert.IsTrue(typeof(IKeepsBookmark).IsAssignableFrom(typeof(NativeImapReceiver)));
        Assert.IsTrue(typeof(IDisposable).IsAssignableFrom(typeof(NativeImapReceiver)));
    }
}
