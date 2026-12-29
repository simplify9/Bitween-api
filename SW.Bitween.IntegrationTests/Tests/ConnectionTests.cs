using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Connections;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using SW.Bitween.Services.Adapters;
using SW.Bitween.Services.Connections;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>
/// Connections: tokens asked for, kept, renewed and rotated against a provider played here, and
/// put into the settings of whatever adapter refers to them.
/// </summary>
[Collection("Bitween")]
public class ConnectionTests : IDisposable
{
    readonly BitweenFixture fixture;
    readonly Provider provider = new();
    static int _seq;

    public ConnectionTests(BitweenFixture fixture)
    {
        this.fixture = fixture;
        ConnectionTokens.HandlerOverride = () => new FakeProvider(provider);
    }

    public void Dispose() => ConnectionTokens.HandlerOverride = null;

    /// <summary>A token endpoint: hands out numbered tokens, and can rotate refresh tokens, honouring each once.</summary>
    sealed class Provider
    {
        int issued;
        public readonly ConcurrentQueue<Dictionary<string, string>> Requests = new();
        public readonly ConcurrentQueue<string> Authorizations = new();
        public bool Rotate;
        public int ExpiresIn = 3600;
        public bool GiveRefreshToken = true;
        public HttpStatusCode? Refuse;
        public string RefuseWith = "invalid_client";
        public TimeSpan Delay = TimeSpan.Zero;
        readonly ConcurrentDictionary<string, bool> spent = new();

        public int Issued => issued;

        public async Task<HttpResponseMessage> Answer(HttpRequestMessage request)
        {
            var form = QueryHelpers.ParseQuery(await request.Content!.ReadAsStringAsync()).ToDictionary(kv => kv.Key, kv => kv.Value.ToString());
            Requests.Enqueue(form);
            if (request.Headers.Authorization is { } auth) Authorizations.Enqueue(auth.ToString());
            if (Delay > TimeSpan.Zero) await Task.Delay(Delay);
            if (Refuse is { } status) return Json(status, new { error = RefuseWith, error_description = "refused here" });

            if (form["grant_type"] == "refresh_token" && Rotate && !spent.TryAdd(form["refresh_token"], true))
                return Json(HttpStatusCode.BadRequest, new { error = "invalid_grant", error_description = "refresh token already used" });

            var n = Interlocked.Increment(ref issued);
            var body = new Dictionary<string, object> { ["access_token"] = $"access-{n}", ["token_type"] = "Bearer", ["expires_in"] = ExpiresIn };
            if (GiveRefreshToken && (form["grant_type"] == "authorization_code" || Rotate)) body["refresh_token"] = $"refresh-{n}";
            return Json(HttpStatusCode.OK, body);
        }

        static HttpResponseMessage Json(HttpStatusCode status, object body) =>
            new(status) { Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json") };
    }

    sealed class FakeProvider(Provider p) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) => p.Answer(request);
    }

    /// <summary>A runtime that runs nothing, and remembers the settings it was started with.</summary>
    sealed class Recording : IAdapterRuntime
    {
        public IDictionary<string, string> Started;
        public Task<bool> CanRunAsync(string adapterId) => Task.FromResult(true);

        public Task<IAdapterSession> BeginAsync(string adapterId, AdapterRole role, IDictionary<string, string> properties, string correlationId)
        {
            Started = properties;
            return Task.FromResult<IAdapterSession>(new Session());
        }

        sealed class Session : IAdapterSession
        {
            public Task<TResult> InvokeAsync<TResult>(string method, object argument = null) => Task.FromResult(default(TResult));
            public Task InvokeAsync(string method, object argument = null) => Task.CompletedTask;
            public ValueTask DisposeAsync() => ValueTask.CompletedTask;
        }
    }

    static string UniqueName() => $"conn{Interlocked.Increment(ref _seq)}{Guid.NewGuid().ToString("N")[..6]}";

    async Task<T> As<T>(Func<IServiceProvider, Task<T>> act)
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var accessor = scope.ServiceProvider.GetRequiredService<IHttpContextAccessor>();
        accessor.HttpContext ??= new DefaultHttpContext();
        return await act(scope.ServiceProvider);
    }

    Task<ConnectionRow> Create(ConnectionSave save) =>
        As(async sp => (ConnectionRow)await ActivatorUtilities.CreateInstance<Resources.Connections.Create>(sp).Handle(save));

    Task<ConnectionRow> Update(int id, ConnectionSave save) =>
        As(async sp => (ConnectionRow)await ActivatorUtilities.CreateInstance<Resources.Connections.Update>(sp).Handle(id, save));

    static ConnectionSave ClientCredentials(string name = null) => new()
    {
        Name = name ?? UniqueName(), Grant = "ClientCredentials", TokenUrl = "https://id.test/token",
        ClientId = "bitween", ClientSecret = "s3cret", Scopes = "orders.write",
    };

    static ConnectionSave AuthorizationCode(string name = null) => new()
    {
        Name = name ?? UniqueName(), Grant = "AuthorizationCode", TokenUrl = "https://id.test/token",
        AuthorizeUrl = "https://id.test/authorize", ClientId = "bitween", ClientSecret = "s3cret",
        Scopes = "api refresh_token", AuthorizeParameters = "prompt=consent",
    };

    Task<string> Token(string name) => As(sp => sp.GetRequiredService<ConnectionTokens>().AccessTokenAsync(name));

    async Task<Connection> Stored(int id)
    {
        await using var scope = fixture.CreateScope();
        return await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Connection>().AsNoTracking().SingleAsync(c => c.Id == id);
    }

    async Task Expire(int id)
    {
        await using var scope = fixture.CreateScope();
        await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Connection>().Where(c => c.Id == id)
            .ExecuteUpdateAsync(u => u.SetProperty(c => c.AccessTokenExpiresOn, DateTime.UtcNow.AddSeconds(30)));
    }

    [Fact]
    public async Task A_client_credentials_token_is_asked_for_once_and_kept_until_it_nearly_expires()
    {
        var c = await Create(ClientCredentials());

        Assert.Equal("access-1", await Token(c.Name));
        Assert.Equal("access-1", await Token(c.Name.ToUpperInvariant()));
        Assert.Single(provider.Requests);
        var form = provider.Requests.Single();
        Assert.Equal("client_credentials", form["grant_type"]);
        Assert.Equal("orders.write", form["scope"]);
        Assert.Equal("s3cret", form["client_secret"]);

        // Within two minutes of expiring it is renewed first, so it can't expire under the adapter.
        await Expire(c.Id);
        Assert.Equal("access-2", await Token(c.Name));
        Assert.Equal(ConnectionStatus.Connected, (await Stored(c.Id)).Status);
    }

    [Fact]
    public async Task Every_adapter_gets_the_token_in_its_settings_when_it_starts_and_others_are_untouched()
    {
        var c = await Create(ClientCredentials());
        var runtime = new Recording();
        var settings = new Dictionary<string, string>
        {
            ["Token"] = $"{{{{connections.{c.Name}.accessToken}}}}",
            ["Headers"] = $"Authorization: {{{{connections.{c.Name}.authorization}}}}",
            ["Other"] = "{{globals.set.key}} and {{partner.Code}}",
        };

        await As(async sp =>
        {
            var invoker = new AdapterInvoker([runtime], connections: sp.GetRequiredService<ConnectionTokens>());
            await using var session = await invoker.BeginAsync("SomeHandler", AdapterRole.Handler, settings);
            return true;
        });

        Assert.Equal("access-1", runtime.Started["Token"]);
        Assert.Equal("Authorization: Bearer access-1", runtime.Started["Headers"]);
        Assert.Equal("{{globals.set.key}} and {{partner.Code}}", runtime.Started["Other"]);
        // The caller's settings - what an exchange stores - still hold the reference, not the token.
        Assert.Equal($"{{{{connections.{c.Name}.accessToken}}}}", settings["Token"]);

        // Settings with no reference are passed on as they were, without asking the database.
        var plain = new Dictionary<string, string> { ["Url"] = "https://x.test" };
        await As(async sp =>
        {
            var invoker = new AdapterInvoker([runtime], connections: sp.GetRequiredService<ConnectionTokens>());
            await using var session = await invoker.BeginAsync("SomeHandler", AdapterRole.Handler, plain);
            return true;
        });
        Assert.Same(plain, runtime.Started);
    }

    /// <summary>
    /// A reference that came in with a partner's own property or a document's value reaches the
    /// adapter as the text it is, beside the setting's own reference, which gets its token.
    /// </summary>
    [Fact]
    public async Task A_reference_from_outside_the_configuration_reaches_the_adapter_as_text()
    {
        var c = await Create(ClientCredentials());
        var reference = $"{{{{connections.{c.Name}.accessToken}}}}";
        var partner = new SW.Bitween.Domain.Partner("p")
        {
            AdapterProperties = new Dictionary<string, string> { ["Note"] = reference },
            PortalAccess = new Dictionary<string, string> { ["Note"] = SW.Bitween.Domain.PartnerPortalAccess.Editable },
        };
        var settings = new Dictionary<string, string>
            {
                ["Token"] = reference,
                ["Note"] = "{{partner.Note}}",
                ["Order"] = "{{source.order}}",
            }
            .Fill(partner, [])
            .FillSource(new Dictionary<string, string> { ["order"] = $"{{{{connections.{c.Name}.authorization}}}}" });
        var runtime = new Recording();

        await As(async sp =>
        {
            var invoker = new AdapterInvoker([runtime], connections: sp.GetRequiredService<ConnectionTokens>());
            await using var session = await invoker.BeginAsync("SomeHandler", AdapterRole.Handler, settings);
            return true;
        });

        Assert.Equal("access-1", runtime.Started["Token"]);
        Assert.Equal(reference, runtime.Started["Note"]);
        Assert.Equal($"{{{{connections.{c.Name}.authorization}}}}", runtime.Started["Order"]);
    }

    /// <summary>The invoker every pipeline step gets from DI resolves references, not only one built by hand.</summary>
    [Fact]
    public async Task The_pipeline_s_own_invoker_resolves_references()
    {
        var ex = await Assert.ThrowsAsync<ConnectionException>(() => As(async sp =>
        {
            await using var session = await sp.GetRequiredService<IAdapterInvoker>().BeginAsync("NativeTestResponder", AdapterRole.Handler,
                new Dictionary<string, string> { ["T"] = "{{connections.missing-one.accessToken}}" });
            return true;
        }));
        Assert.Contains("missing-one", ex.Message);
    }

    [Fact]
    public async Task A_reference_to_a_connection_that_doesn_t_exist_fails_the_adapter_call_saying_so()
    {
        var ex = await Assert.ThrowsAsync<ConnectionException>(() => As(sp =>
            sp.GetRequiredService<ConnectionTokens>().ResolveAsync(new Dictionary<string, string> { ["T"] = "{{connections.nothere.accessToken}}" })));
        Assert.Contains("no connection named 'nothere'", ex.Message);

        var c = await Create(ClientCredentials());
        ex = await Assert.ThrowsAsync<ConnectionException>(() => As(sp =>
            sp.GetRequiredService<ConnectionTokens>().ResolveAsync(new Dictionary<string, string> { ["T"] = $"{{{{connections.{c.Name}.password}}}}" })));
        Assert.Contains(".accessToken", ex.Message);
    }

    [Fact]
    public async Task Approving_once_brings_a_refresh_token_that_keeps_the_connection_going()
    {
        var c = await Create(AuthorizationCode());
        Assert.Equal("NeedsAuthorizing", c.Status);
        var notYet = await Assert.ThrowsAsync<ConnectionException>(() => Token(c.Name));
        Assert.Contains("needs authorizing", notYet.Message);

        var (url, cookie) = await As(async sp =>
        {
            var accessor = sp.GetRequiredService<IHttpContextAccessor>();
            accessor.HttpContext = new DefaultHttpContext();
            accessor.HttpContext.Request.Scheme = "https";
            accessor.HttpContext.Request.Host = new HostString("bitween.test");
            var result = await ActivatorUtilities.CreateInstance<Resources.Connections.Authorize>(sp).Handle(c.Id, new ConnectionAuthorize());
            var setCookie = accessor.HttpContext.Response.Headers.SetCookie.ToString();
            return (result.Url, setCookie.Split(';')[0].Split('=', 2)[1]);
        });
        var query = QueryHelpers.ParseQuery(new Uri(url).Query).ToDictionary(kv => kv.Key, kv => kv.Value.ToString());
        Assert.StartsWith("https://id.test/authorize?", url);
        Assert.Equal("code", query["response_type"]);
        Assert.Equal("https://bitween.test/oauth-callback", query["redirect_uri"]);
        Assert.Equal("api refresh_token", query["scope"]);
        Assert.Equal("consent", query["prompt"]);
        Assert.Equal("S256", query["code_challenge_method"]);

        Task<object> Complete(string state, string withCookie) => As(async sp =>
        {
            var accessor = sp.GetRequiredService<IHttpContextAccessor>();
            accessor.HttpContext = new DefaultHttpContext();
            if (withCookie != null) accessor.HttpContext.Request.Headers.Cookie = $"{ConnectionTokens.FlowCookie}={withCookie}";
            return await ActivatorUtilities.CreateInstance<Resources.Connections.Complete>(sp)
                .Handle(new ConnectionComplete { Code = "the-code", State = state });
        });

        // A state that isn't this browser's, or no cookie, authorizes nothing.
        Assert.Equal("CONNECTION_STATE", (await Assert.ThrowsAsync<SWValidationException>(() => Complete("forged", cookie))).Validations.First().Key);
        Assert.Equal("CONNECTION_FLOW", (await Assert.ThrowsAsync<SWValidationException>(() => Complete(query["state"], null))).Validations.First().Key);
        Assert.Empty(provider.Requests);

        await Complete(query["state"], cookie);
        var form = provider.Requests.Single();
        Assert.Equal("authorization_code", form["grant_type"]);
        Assert.Equal("the-code", form["code"]);
        Assert.Equal(query["code_challenge"], SW.Bitween.Services.SealedState.Challenge(form["code_verifier"]));

        var stored = await Stored(c.Id);
        Assert.Equal(ConnectionStatus.Connected, stored.Status);
        Assert.Equal("refresh-1", stored.RefreshToken);
        Assert.NotNull(stored.AuthorizedOn);
        Assert.Equal("access-1", await Token(c.Name));

        // Renewed with the refresh token, without anyone approving again.
        await Expire(c.Id);
        Assert.Equal("access-2", await Token(c.Name));
        Assert.Equal("refresh_token", provider.Requests.Last()["grant_type"]);
        Assert.Equal("refresh-1", provider.Requests.Last()["refresh_token"]);
    }

    async Task<ConnectionRow> Authorized(bool rotate)
    {
        provider.Rotate = rotate;
        var c = await Create(AuthorizationCode());
        await using (var scope = fixture.CreateScope())
            await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Connection>().Where(x => x.Id == c.Id)
                .ExecuteUpdateAsync(u => u.SetProperty(x => x.RefreshToken, "refresh-0").SetProperty(x => x.Status, ConnectionStatus.Connected));
        return c;
    }

    [Fact]
    public async Task A_rotated_refresh_token_is_kept_and_the_next_renewal_uses_it()
    {
        var c = await Authorized(rotate: true);
        Assert.Equal("access-1", await Token(c.Name));
        Assert.Equal("refresh-1", (await Stored(c.Id)).RefreshToken);

        await Expire(c.Id);
        Assert.Equal("access-2", await Token(c.Name));
        Assert.Equal("refresh-1", provider.Requests.Last()["refresh_token"]);
        Assert.Equal("refresh-2", (await Stored(c.Id)).RefreshToken);
    }

    [Fact]
    public async Task Many_callers_at_once_renew_once_and_share_the_token()
    {
        // A provider that rotates refresh tokens honours each once: a second renewal beside the first
        // would be refused, and the connection would need authorizing again.
        var c = await Authorized(rotate: true);
        provider.Delay = TimeSpan.FromMilliseconds(400);

        var tokens = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => Task.Run(() => Token(c.Name))));

        Assert.All(tokens, t => Assert.Equal("access-1", t));
        Assert.Single(provider.Requests);
        Assert.Equal(ConnectionStatus.Connected, (await Stored(c.Id)).Status);
    }

    [Fact]
    public async Task A_refresh_token_the_provider_no_longer_honours_needs_authorizing_again()
    {
        var c = await Authorized(rotate: false);
        provider.Refuse = HttpStatusCode.BadRequest;
        provider.RefuseWith = "invalid_grant";

        var ex = await Assert.ThrowsAsync<ConnectionException>(() => Token(c.Name));
        Assert.Contains("needs authorizing again", ex.Message);
        var stored = await Stored(c.Id);
        Assert.Equal(ConnectionStatus.NeedsAuthorizing, stored.Status);
        Assert.Null(stored.RefreshToken);
        Assert.Null(stored.RenewingUntil);
        Assert.Contains("invalid_grant", stored.LastError);
    }

    [Fact]
    public async Task A_provider_that_refuses_the_client_is_an_error_saying_why_and_the_lease_is_let_go()
    {
        var c = await Create(ClientCredentials());
        provider.Refuse = HttpStatusCode.Unauthorized;

        var ex = await Assert.ThrowsAsync<ConnectionException>(() => Token(c.Name));
        Assert.Contains("invalid_client, refused here", ex.Message);
        var stored = await Stored(c.Id);
        Assert.Equal(ConnectionStatus.Error, stored.Status);
        Assert.Null(stored.RenewingUntil);

        // Test shows the same, then a working provider puts it right.
        var tested = await As(sp => ActivatorUtilities.CreateInstance<Resources.Connections.Test>(sp).Handle(c.Id, new ConnectionTest()));
        Assert.Equal("Error", tested.Status);
        provider.Refuse = null;
        tested = await As(sp => ActivatorUtilities.CreateInstance<Resources.Connections.Test>(sp).Handle(c.Id, new ConnectionTest()));
        Assert.Equal("Connected", tested.Status);
    }

    [Fact]
    public async Task A_password_connection_sends_the_service_user_and_basic_sends_the_client_in_a_header()
    {
        var c = await Create(new ConnectionSave
        {
            Name = UniqueName(), Grant = "Password", TokenUrl = "https://id.test/token", ClientId = "app", ClientSecret = "s3cret",
            Username = "svc", Password = "pw", TokenAuth = "basic",
        });
        await Token(c.Name);

        var form = provider.Requests.Single();
        Assert.Equal("password", form["grant_type"]);
        Assert.Equal("svc", form["username"]);
        Assert.Equal("pw", form["password"]);
        Assert.False(form.ContainsKey("client_secret"));
        Assert.Equal("Basic " + Convert.ToBase64String("app:s3cret"u8.ToArray()), provider.Authorizations.Single());
    }

    [Fact]
    public async Task Secrets_are_masked_kept_when_unchanged_and_tokens_forgotten_when_the_client_changes()
    {
        var c = await Create(ClientCredentials());
        Assert.Equal("__private__", c.ClientSecret);
        Assert.DoesNotContain("s3cret", JsonSerializer.Serialize(c));
        await Token(c.Name);

        // The masked secret sent back as it came keeps the stored one, and the token with it.
        var same = ClientCredentials(c.Name);
        same.ClientSecret = "__private__";
        await Update(c.Id, same);
        var stored = await Stored(c.Id);
        Assert.Equal("s3cret", stored.ClientSecret);
        Assert.Equal("access-1", stored.AccessToken);

        // Another client id: the token was the old client's.
        var other = ClientCredentials(c.Name);
        other.ClientId = "someone-else";
        other.ClientSecret = "__private__";
        await Update(c.Id, other);
        stored = await Stored(c.Id);
        Assert.Null(stored.AccessToken);
        Assert.Equal("s3cret", stored.ClientSecret);
    }

    [Fact]
    public async Task What_can_t_work_is_refused_when_saved()
    {
        async Task<string> Refused(ConnectionSave save) =>
            (await Assert.ThrowsAsync<SWValidationException>(() => Create(save))).Validations.First().Value;

        var bad = ClientCredentials("has spaces");
        Assert.Contains("A name is letters", await Refused(bad));
        bad = ClientCredentials();
        bad.TokenUrl = "http://id.test/token";
        Assert.Contains("https", await Refused(bad));
        // Plain http only to this machine, for a provider played locally.
        var local = ClientCredentials();
        local.TokenUrl = "http://127.0.0.1:9000/token";
        Assert.Equal("New", (await Create(local)).Status);
        bad = AuthorizationCode();
        bad.AuthorizeUrl = null;
        Assert.Contains("authorize URL", await Refused(bad));
        bad = ClientCredentials();
        bad.Grant = "Implicit";
        Assert.Contains("Grant is", await Refused(bad));

        var taken = await Create(ClientCredentials());
        var again = ClientCredentials(taken.Name.ToUpperInvariant());
        Assert.Equal("CONNECTION_NAME_TAKEN", (await Assert.ThrowsAsync<SWValidationException>(() => Create(again))).Validations.First().Key);
    }

    [Fact]
    public async Task A_connection_in_use_is_neither_deleted_nor_renamed()
    {
        var c = await Create(ClientCredentials());
        int notifierId;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var notifier = new Notifier(UniqueName()) { HandlerId = "NativeHttpHandler" };
            notifier.SetDictionaries(new Dictionary<string, string> { ["ApiKey"] = $"{{{{connections.{c.Name}.accessToken}}}}" });
            db.Add(notifier);
            await db.SaveChangesAsync();
            notifierId = notifier.Id;
        }

        var delete = await Assert.ThrowsAsync<SWValidationException>(() =>
            As(sp => ActivatorUtilities.CreateInstance<Resources.Connections.Delete>(sp).Handle(c.Id)));
        Assert.Contains("notifier", delete.Validations.First().Value);
        var renamed = ClientCredentials(c.Name + "x");
        Assert.Contains("can't be renamed", (await Assert.ThrowsAsync<SWValidationException>(() => Update(c.Id, renamed))).Validations.First().Value);

        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            db.Remove(await db.Set<Notifier>().SingleAsync(n => n.Id == notifierId));
            await db.SaveChangesAsync();
        }
        await As(sp => ActivatorUtilities.CreateInstance<Resources.Connections.Delete>(sp).Handle(c.Id));
        await using (var scope = fixture.CreateScope())
            Assert.False(await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Connection>().AnyAsync(x => x.Id == c.Id));
    }

    [Fact]
    public async Task A_connection_a_notification_channel_refers_to_is_neither_deleted_nor_renamed()
    {
        var c = await Create(ClientCredentials());
        var channel = new NotificationChannel
        {
            Name = UniqueName(),
            HandlerId = "NativeHttpHandler",
            HandlerProperties = new Dictionary<string, string> { ["Url"] = "https://ops.example/hook", ["ApiKey"] = $"{{{{connections.{c.Name}.authorization}}}}" },
        };
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            db.Add(channel);
            await db.SaveChangesAsync();
        }
        try
        {
            var delete = await Assert.ThrowsAsync<SWValidationException>(() =>
                As(sp => ActivatorUtilities.CreateInstance<Resources.Connections.Delete>(sp).Handle(c.Id)));
            Assert.Contains($"notification channel '{channel.Name}'", delete.Validations.First().Value);
            var renamed = ClientCredentials(c.Name + "x");
            Assert.Contains("can't be renamed", (await Assert.ThrowsAsync<SWValidationException>(() => Update(c.Id, renamed))).Validations.First().Value);
        }
        finally
        {
            await using var scope = fixture.CreateScope();
            await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<NotificationChannel>()
                .Where(x => x.Id == channel.Id).ExecuteDeleteAsync();
        }
        await As(sp => ActivatorUtilities.CreateInstance<Resources.Connections.Delete>(sp).Handle(c.Id));
    }

    [Fact]
    public async Task With_a_key_the_secret_and_the_tokens_are_encrypted_even_as_they_are_renewed()
    {
        SecretColumnCipher.Configure("integration test passphrase");
        try
        {
            var c = await Authorized(rotate: true);
            await Token(c.Name);

            await using var scope = fixture.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var raw = await db.Database.SqlQueryRaw<string>(
                    "SELECT concat_ws('|', client_secret, refresh_token, access_token) AS \"Value\" FROM infolink.\"Connections\" WHERE id = {0}", c.Id)
                .SingleAsync();
            Assert.DoesNotContain("s3cret", raw);
            Assert.DoesNotContain("refresh-1", raw);
            Assert.DoesNotContain("access-1", raw);
            Assert.StartsWith(SecretColumnCipher.Prefix, raw);

            var stored = await Stored(c.Id);
            Assert.Equal("refresh-1", stored.RefreshToken);
            Assert.Equal("access-1", stored.AccessToken);
        }
        finally
        {
            // Left encrypted, this row would be unreadable to the rest of the collection.
            await using var scope = fixture.CreateScope();
            await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Connection>().ExecuteDeleteAsync();
            SecretColumnCipher.Configure(null);
        }
    }

    [Fact]
    public async Task The_redirect_uri_to_register_is_the_public_address_s_callback()
    {
        var redirect = (ConnectionRedirect)await As(sp => ActivatorUtilities.CreateInstance<Resources.Connections.RedirectAddress>(sp).Handle());
        Assert.Equal("https://bitween.test/oauth-callback", redirect.RedirectUri);
    }

    [Fact]
    public async Task Reading_a_connection_says_what_uses_it_and_the_list_doesn_t()
    {
        var c = await Create(ClientCredentials());
        var unused = (ConnectionRow)await As(sp => ActivatorUtilities.CreateInstance<Resources.Connections.Get>(sp).Handle(c.Id));
        Assert.Empty(unused.UsedBy!);

        var subscriptionId = await SubscriptionWith(new() { ["Url"] = "https://crm.test", ["AuthType"] = "Bearer", ["LoginPassword"] = $"{{{{connections.{c.Name}.accessToken}}}}" });
        var used = (ConnectionRow)await As(sp => ActivatorUtilities.CreateInstance<Resources.Connections.Get>(sp).Handle(c.Id));
        var use = Assert.Single(used.UsedBy!);
        Assert.Equal(("subscription", subscriptionId.ToString()), (use.Kind, use.Id));

        var listed = (SearchyResponse<ConnectionRow>)await As(sp =>
            ActivatorUtilities.CreateInstance<Resources.Connections.Search>(sp).Handle(new SearchyRequest()));
        Assert.Null(listed.Result.Single(r => r.Id == c.Id).UsedBy);
    }

    [Fact]
    public async Task A_subscription_naming_a_connection_that_isn_t_there_or_what_no_connection_has_is_refused_when_saved()
    {
        var missing = await Assert.ThrowsAsync<SWValidationException>(() =>
            SubscriptionWith(new() { ["Url"] = "https://crm.test", ["LoginPassword"] = "{{connections.Nowhere.accessToken}}" }));
        Assert.Equal(ConnectionReferences.Code, missing.Validations.First().Key);
        Assert.Contains("no connection named 'Nowhere'", missing.Validations.First().Value);

        var c = await Create(ClientCredentials());
        var wrongField = await Assert.ThrowsAsync<SWValidationException>(() =>
            SubscriptionWith(new() { ["Url"] = "https://crm.test", ["Headers"] = $"Authorization:{{{{connections.{c.Name}.token}}}}" }));
        Assert.Contains(".accessToken or .authorization", wrongField.Validations.First().Value);

        // Written like a reference without being one: refused, not handed to the adapter as written.
        var typo = await Assert.ThrowsAsync<SWValidationException>(() =>
            SubscriptionWith(new() { ["Url"] = "https://crm.test", ["LoginPassword"] = $"{{{{connections.{c.Name}.access_token}}}}" }));
        Assert.Contains(".accessToken or .authorization", typo.Validations.First().Value);

        // Named as the connection is written or not: references resolve ignoring case.
        await SubscriptionWith(new() { ["Url"] = "https://crm.test", ["Headers"] = $"Authorization:{{{{connections.{c.Name.ToUpperInvariant()}.authorization}}}}" });
    }

    [Fact]
    public async Task A_secret_setting_that_only_refers_to_something_is_shown_and_anything_more_stays_hidden()
    {
        var c = await Create(ClientCredentials());
        var reference = $"{{{{connections.{c.Name}.accessToken}}}}";
        // The mail handler, whose Password is secret: the HTTP handler isn't described in this fixture.
        Dictionary<string, string> Mail(string password) => new()
            { ["Host"] = "smtp.test", ["From"] = "a@test", ["To"] = "b@test", ["Subject"] = "s", ["Body"] = "b", ["Password"] = password };
        var pure = await SubscriptionWith(Mail(reference), "NativeSmtpHandler");
        var mixed = await SubscriptionWith(Mail("Key {{partner.Key}}"), "NativeSmtpHandler");

        Task<SubscriptionGet> Read(int id) => As(async sp => (SubscriptionGet)await ActivatorUtilities.CreateInstance<Resources.Subscriptions.Get>(sp).Handle(id));
        var read = await Read(pure);
        Assert.Equal(reference, read.HandlerProperties.Single(p => p.Key == "Password").Value);
        Assert.Equal(AdapterSecretProperties.Sentinel, (await Read(mixed)).HandlerProperties.Single(p => p.Key == "Password").Value);

        // Saved back as read, the reference stays.
        await As(async sp => await ActivatorUtilities.CreateInstance<Resources.Subscriptions.Update>(sp).Handle(pure, read));
        await using var scope = fixture.CreateScope();
        var stored = await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Subscription>().AsNoTracking().SingleAsync(s => s.Id == pure);
        Assert.Equal(reference, stored.HandlerProperties["Password"]);
    }

    [Fact]
    public async Task A_test_says_whether_it_renewed_and_whether_the_refresh_token_rotated()
    {
        Task<ConnectionRow> Test(int id) => As(sp => ActivatorUtilities.CreateInstance<Resources.Connections.Test>(sp).Handle(id, new ConnectionTest()));

        var rotating = await Authorized(rotate: true);
        var rotated = await Test(rotating.Id);
        Assert.Equal("Connected", rotated.Status);
        Assert.True(rotated.Test!.Renewed);
        Assert.True(rotated.Test.RefreshTokenRotated);

        var kept = await Test((await Authorized(rotate: false)).Id);
        Assert.True(kept.Test!.Renewed);
        Assert.False(kept.Test.RefreshTokenRotated);

        // Client credentials have no refresh token to rotate.
        var client = await Test((await Create(ClientCredentials())).Id);
        Assert.True(client.Test!.Renewed);
        Assert.False(client.Test.RefreshTokenRotated);

        provider.Refuse = HttpStatusCode.BadRequest;
        var refused = await Test(rotating.Id);
        Assert.False(refused.Test!.Renewed);
        Assert.NotNull(refused.LastError);
    }

    [Fact]
    public async Task The_list_counts_what_uses_each_connection()
    {
        var used = await Create(ClientCredentials());
        var unused = await Create(ClientCredentials());
        await SubscriptionWith(new() { ["Url"] = "https://crm.test", ["LoginPassword"] = $"{{{{connections.{used.Name}.accessToken}}}}" });
        await SubscriptionWith(new() { ["Url"] = "https://crm.test", ["Headers"] = $"Authorization:{{{{connections.{used.Name.ToUpperInvariant()}.authorization}}}}" });

        var listed = (SearchyResponse<ConnectionRow>)await As(sp =>
            ActivatorUtilities.CreateInstance<Resources.Connections.Search>(sp).Handle(new SearchyRequest()));
        Assert.Equal(2, listed.Result.Single(r => r.Id == used.Id).UsedByCount);
        Assert.Equal(0, listed.Result.Single(r => r.Id == unused.Id).UsedByCount);
    }

    [Theory]
    [InlineData("{{connections.crm.accessToken}}", true)]
    [InlineData(" {{partner.ApiKey}} ", true)]
    [InlineData("{{globals.erp.password}}", true)]
    [InlineData("{{source.order.id}}", true)]
    [InlineData("Bearer {{connections.crm.accessToken}}", false)]
    [InlineData("{{connections.crm.accessToken}}{{partner.x}}", false)]
    [InlineData("s3cret", false)]
    [InlineData("", false)]
    public void Only_a_value_that_is_a_reference_alone_counts_as_one(string value, bool pure) =>
        Assert.Equal(pure, AdapterSecretProperties.IsPureReference(value));

    /// <summary>An API call subscription with these handler settings, on the HTTP handler unless another is named.</summary>
    async Task<int> SubscriptionWith(Dictionary<string, string> handlerProperties, string handlerId = "NativeHttpHandler")
    {
        int documentId, partnerId;
        await using (var scope = fixture.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<BitweenDbContext>();
            var document = new Document(null, UniqueName(), DocumentFormat.Json);
            var partner = new Partner(UniqueName());
            db.AddRange(document, partner);
            await db.SaveChangesAsync();
            (documentId, partnerId) = (document.Id, partner.Id);
        }
        return (int)await As(sp => ActivatorUtilities.CreateInstance<Resources.Subscriptions.Create>(sp).Handle(new SubscriptionCreate
        {
            Name = UniqueName(), DocumentId = documentId, PartnerId = partnerId, Type = SubscriptionType.ApiCall,
            HandlerId = handlerId,
            HandlerProperties = handlerProperties.Select(kv => new KeyAndValue { Key = kv.Key, Value = kv.Value }).ToList(),
        }));
    }

    [Fact]
    public void An_exchange_s_settings_keep_the_reference_when_globals_and_partner_values_are_filled()
    {
        var filled = new Dictionary<string, string> { ["Token"] = "{{connections.crm.accessToken}}", ["Org"] = "{{partner.Org}}" }
            .Fill(new Partner("p") { AdapterProperties = new Dictionary<string, string> { ["Org"] = "acme" } }, []);
        Assert.Equal("{{connections.crm.accessToken}}", filled["Token"]);
        Assert.Equal("acme", filled["Org"]);
    }
}
