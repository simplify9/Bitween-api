using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SW.Bitween.Domain.Accounts;
using SW.Bitween.Domain.Connections;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.Bitween.Model;
using SW.Bitween.Services;
using SW.Bitween.Services.Connections;
using SW.PrimitiveTypes;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

/// <summary>
/// Approvals an app starts through the API with its service token: the person approves at the
/// provider, comes back to <c>/oauth-callback</c> with no Bitween session, and is sent on to the
/// app's return address. State is sealed, single-use and short-lived; return addresses come from
/// the installation's allow-list.
/// </summary>
[Collection("Bitween")]
public class ConnectionApprovalTests : IDisposable
{
    const string ReturnTo = "https://app.test/settings/mail";

    readonly BitweenFixture fixture;
    readonly BitweenOptions options;
    readonly string[] allowedBefore;
    readonly ConcurrentQueue<Dictionary<string, string>> tokenRequests = new();
    int issued;

    public ConnectionApprovalTests(BitweenFixture fixture)
    {
        this.fixture = fixture;
        options = fixture.App.Services.GetRequiredService<BitweenOptions>();
        allowedBefore = options.ConnectionReturnUrls;
        options.ConnectionReturnUrls = [ReturnTo, "http://localhost:5173"];
        ConnectionTokens.HandlerOverride = () => new Provider(this);
    }

    public void Dispose()
    {
        ConnectionTokens.HandlerOverride = null;
        options.ConnectionReturnUrls = allowedBefore;
    }

    /// <summary>A token endpoint that hands out numbered tokens for any code.</summary>
    sealed class Provider(ConnectionApprovalTests test) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var form = QueryHelpers.ParseQuery(await request.Content!.ReadAsStringAsync(cancellationToken))
                .ToDictionary(kv => kv.Key, kv => kv.Value.ToString());
            test.tokenRequests.Enqueue(form);
            if (form.GetValueOrDefault("code") == "refused")
                return Json(HttpStatusCode.BadRequest, new { error = "invalid_grant", error_description = "code expired at the provider" });
            var n = Interlocked.Increment(ref test.issued);
            return Json(HttpStatusCode.OK, new { access_token = $"access-{n}", refresh_token = $"refresh-{n}", token_type = "Bearer", expires_in = 3600 });
        }

        static HttpResponseMessage Json(HttpStatusCode status, object body) =>
            new(status) { Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json") };
    }

    static string UniqueName() => $"appr{Guid.NewGuid().ToString("N")[..10]}";

    async Task<ConnectionRow> CreateConnection()
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        return (ConnectionRow)await ActivatorUtilities.CreateInstance<Resources.Connections.Create>(scope.ServiceProvider).Handle(new ConnectionSave
        {
            Name = UniqueName(), Grant = "AuthorizationCode", TokenUrl = "https://id.test/token",
            AuthorizeUrl = "https://id.test/authorize", ClientId = "bitween", ClientSecret = "s3cret",
            Scopes = "mail.read", AuthorizeParameters = "access_type=offline&prompt=consent",
        });
    }

    /// <summary>A service account with the Member role, as an app driving Bitween would have.</summary>
    async Task<(int Id, string Name)> ServiceAccount()
    {
        await using var scope = fixture.CreateScope();
        scope.Superuser();
        var name = UniqueName();
        var id = (int)await ActivatorUtilities.CreateInstance<Resources.ServiceAccounts.Create>(scope.ServiceProvider)
            .Handle(new CreateServiceAccountModel { Name = name, RoleIds = [Role.MemberId] });
        return (id, name);
    }

    /// <summary>
    /// connections/approve, called as <paramref name="accountId"/> signed in as a service token signs
    /// in, with the same claims; or as the superuser.
    /// </summary>
    async Task<ConnectionApproveResult> Approve(string name, string returnUrl, int? accountId = null, string onBehalfOf = null)
    {
        await using var scope = fixture.CreateScope();
        if (accountId is { } id)
        {
            var account = await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Account>().SingleAsync(a => a.Id == id);
            scope.ServiceProvider.GetRequiredService<RequestContext>()
                .Set(new ClaimsPrincipal(account.CreateClaimsIdentity(LoginMethod.ApiKey)));
        }
        else scope.Superuser();
        var accessor = scope.ServiceProvider.GetRequiredService<IHttpContextAccessor>();
        accessor.HttpContext = new DefaultHttpContext();
        var result = await ActivatorUtilities.CreateInstance<Resources.Connections.Approve>(scope.ServiceProvider)
            .Handle(new ConnectionApprove { Name = name, ReturnUrl = returnUrl, OnBehalfOf = onBehalfOf });
        // Nothing for a browser to keep: the app's server made this call, not its person's browser.
        Assert.Empty(accessor.HttpContext.Response.Headers.SetCookie.ToString());
        return result;
    }

    static Dictionary<string, string> QueryOf(string url) =>
        QueryHelpers.ParseQuery(new Uri(url).Query).ToDictionary(kv => kv.Key, kv => kv.Value.ToString());

    /// <summary>The browser arriving at /oauth-callback with no session: what was answered, and whether the UI's page was left to answer.</summary>
    async Task<(HttpResponse Response, string Body, bool PassedOn)> Callback(string query)
    {
        await using var scope = fixture.CreateScope();
        var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
        context.Request.Method = "GET";
        context.Request.Path = ConnectionTokens.CallbackPath;
        context.Request.QueryString = new QueryString(query);
        var body = new MemoryStream();
        context.Response.Body = body;
        var passedOn = false;
        await new ConnectionApprovalCallback(_ =>
        {
            passedOn = true;
            return Task.CompletedTask;
        }).InvokeAsync(context);
        return (context.Response, Encoding.UTF8.GetString(body.ToArray()), passedOn);
    }

    static string Back(string state, string code = "the-code") =>
        QueryString.Create(new Dictionary<string, string> { ["code"] = code, ["state"] = state }).Value;

    async Task<Connection> Stored(int id)
    {
        await using var scope = fixture.CreateScope();
        return await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Connection>().AsNoTracking().SingleAsync(c => c.Id == id);
    }

    [Fact]
    public async Task A_service_account_starts_an_approval_and_the_person_returns_to_the_app_with_no_secret_in_the_address()
    {
        var c = await CreateConnection();
        var service = await ServiceAccount();

        var start = await Approve(c.Name.ToUpperInvariant(), ReturnTo + "/inbox?ref=42", service.Id, onBehalfOf: "jane@app.test");
        var asked = QueryOf(start.Url);
        Assert.StartsWith("https://id.test/authorize?", start.Url);
        Assert.Equal("https://bitween.test/oauth-callback", asked["redirect_uri"]);
        Assert.Equal("offline", asked["access_type"]);
        Assert.Equal("consent", asked["prompt"]);
        Assert.Equal("S256", asked["code_challenge_method"]);
        Assert.True(ConnectionTokens.IsApprovalState(asked["state"]));
        Assert.InRange(start.ExpiresOn, DateTime.UtcNow.AddMinutes(9), DateTime.UtcNow.AddMinutes(11));

        var (response, _, passedOn) = await Callback(Back(asked["state"]));
        Assert.False(passedOn);
        Assert.Equal(StatusCodes.Status302Found, response.StatusCode);
        Assert.Equal("no-store", response.Headers.CacheControl.ToString());
        var location = response.Headers.Location.ToString();
        Assert.StartsWith(ReturnTo + "/inbox?ref=42&", location);
        var answer = QueryOf(location);
        Assert.Equal("connected", answer["result"]);
        Assert.Equal(c.Name, answer["connection"]);
        Assert.Equal(["connection", "ref", "result"], answer.Keys.Order().ToArray());
        Assert.DoesNotContain("the-code", location);
        Assert.DoesNotContain("access-", location);

        var form = tokenRequests.Single();
        Assert.Equal("authorization_code", form["grant_type"]);
        Assert.Equal("the-code", form["code"]);
        Assert.Equal("https://bitween.test/oauth-callback", form["redirect_uri"]);
        Assert.Equal(asked["code_challenge"], SealedState.Challenge(form["code_verifier"]));

        var stored = await Stored(c.Id);
        Assert.Equal(ConnectionStatus.Connected, stored.Status);
        Assert.Equal("refresh-1", stored.RefreshToken);
        // Who approved, as the app said, and which app: the service account by its name, not its id.
        Assert.Equal($"jane@app.test (via {service.Name})", stored.AuthorizedBy);

        // In the audit trail as the service account's doing, through an API approval, without the tokens.
        await using var scope = fixture.CreateScope();
        var entry = await scope.ServiceProvider.GetRequiredService<BitweenDbContext>().Set<Domain.AuditEntry>().AsNoTracking()
            .Where(e => e.EntityName == nameof(Connection) && e.EntityKey == c.Id.ToString())
            .OrderByDescending(e => e.OccurredOn).ThenByDescending(e => e.Sequence).FirstAsync();
        Assert.Equal(service.Id.ToString(), entry.UserId);
        Assert.Equal(ConnectionTokens.ApprovalVia, entry.Via);
        Assert.DoesNotContain("access-1", entry.Changes);
        Assert.DoesNotContain("refresh-1", entry.Changes);
    }

    [Fact]
    public async Task A_state_that_comes_back_twice_trades_its_code_once()
    {
        var c = await CreateConnection();
        var state = QueryOf((await Approve(c.Name, ReturnTo)).Url)["state"];

        Assert.Equal("connected", QueryOf((await Callback(Back(state))).Response.Headers.Location.ToString())["result"]);

        // Replayed, with the same code or another: refused before the provider is asked.
        foreach (var code in new[] { "the-code", "another-code" })
        {
            var (response, _, _) = await Callback(Back(state, code));
            var answer = QueryOf(response.Headers.Location.ToString());
            Assert.Equal("error", answer["result"]);
            Assert.Equal("already_used", answer["error"]);
        }
        Assert.Single(tokenRequests);
        Assert.Equal("access-1", (await Stored(c.Id)).AccessToken);
    }

    [Fact]
    public async Task Two_arrivals_at_once_trade_the_code_once()
    {
        var c = await CreateConnection();
        var state = QueryOf((await Approve(c.Name, ReturnTo)).Url)["state"];

        var answers = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => Callback(Back(state))));
        var results = answers.Select(a => QueryOf(a.Response.Headers.Location.ToString())).ToList();
        Assert.Single(results, r => r["result"] == "connected");
        Assert.All(results.Where(r => r["result"] != "connected"), r => Assert.Equal("already_used", r["error"]));
        Assert.Single(tokenRequests);
    }

    [Theory]
    [InlineData("https://evil.test/settings/mail")]
    [InlineData("https://app.test.evil.test/settings/mail")]
    [InlineData("https://app.test/settings/mailbox")]
    [InlineData("https://app.test/settings")]
    [InlineData("https://app.test:8443/settings/mail")]
    [InlineData("http://app.test/settings/mail")]
    [InlineData("https://someone@app.test/settings/mail")]
    [InlineData("https://app.test/settings/mail#done")]
    [InlineData("https://app.test/settings/mail/../../admin")]
    [InlineData("/settings/mail")]
    [InlineData("javascript:alert(1)")]
    [InlineData("")]
    public async Task A_return_address_not_on_the_list_is_refused_before_anything_starts(string returnUrl)
    {
        var c = await CreateConnection();
        var ex = await Assert.ThrowsAsync<SWValidationException>(() => Approve(c.Name, returnUrl));
        Assert.Equal("CONNECTION_RETURN_URL", ex.Validations.First().Key);
    }

    [Fact]
    public async Task What_the_list_allows_and_an_empty_list_allows_nothing()
    {
        string[] list = [ReturnTo, "http://localhost:5173"];
        Assert.NotNull(ReturnUrls.Allowed(ReturnTo, list));
        Assert.NotNull(ReturnUrls.Allowed(ReturnTo + "/", list));
        Assert.NotNull(ReturnUrls.Allowed("HTTPS://APP.TEST/settings/mail/inbox?x=1", list));
        Assert.NotNull(ReturnUrls.Allowed("http://localhost:5173/anything", list));
        Assert.Null(ReturnUrls.Allowed("http://localhost:5174/", list));
        Assert.Null(ReturnUrls.Allowed(ReturnTo, []));
        Assert.Throws<FormatException>(() => ReturnUrls.Parse("https://app.test, http://app.test"));
        Assert.Throws<FormatException>(() => ReturnUrls.Parse("https://app.test/?x=1"));
        Assert.Equal(["https://a.test", "https://b.test/x"], ReturnUrls.Parse(" https://a.test,\nhttps://b.test/x "));

        var c = await CreateConnection();
        options.ConnectionReturnUrls = [];
        var ex = await Assert.ThrowsAsync<SWValidationException>(() => Approve(c.Name, ReturnTo));
        Assert.Contains("allows no return addresses", ex.Message);
    }

    [Fact]
    public async Task An_approval_finished_after_ten_minutes_has_expired_and_trades_nothing()
    {
        var c = await CreateConnection();
        await using (var scope = fixture.CreateScope())
        {
            var start = await scope.ServiceProvider.GetRequiredService<ConnectionTokens>()
                .StartApprovalAsync(c.Name, ReturnTo, "svc", null, DateTimeOffset.UtcNow - ConnectionTokens.ApprovalLifetime - TimeSpan.FromSeconds(1));
            var (response, _, _) = await Callback(Back(QueryOf(start.Url)["state"]));
            var answer = QueryOf(response.Headers.Location.ToString());
            Assert.Equal("error", answer["result"]);
            Assert.Equal("expired", answer["error"]);
        }
        Assert.Empty(tokenRequests);
        Assert.Equal(ConnectionStatus.NeedsAuthorizing, (await Stored(c.Id)).Status);
    }

    [Fact]
    public async Task A_forged_or_altered_state_sends_nobody_anywhere_and_the_ui_s_own_callback_is_left_alone()
    {
        var c = await CreateConnection();
        var state = QueryOf((await Approve(c.Name, ReturnTo)).Url)["state"];
        var altered = state[..^4] + (state[^4] == 'A' ? "BBBB" : "AAAA");

        foreach (var forged in new[] { altered, ConnectionTokens.ApprovalStatePrefix + "not-sealed", ConnectionTokens.ApprovalStatePrefix })
        {
            var (response, body, passedOn) = await Callback(Back(forged));
            Assert.False(passedOn);
            Assert.Equal(StatusCodes.Status400BadRequest, response.StatusCode);
            Assert.Empty(response.Headers.Location.ToString());
            Assert.Contains("started by this Bitween, or was changed on the way", body);
        }

        // The UI's own approvals carry a plain random state: its page answers them, as before.
        Assert.True((await Callback(Back("plain-random-state"))).PassedOn);
        Assert.Empty(tokenRequests);
    }

    [Fact]
    public async Task A_refusal_goes_back_as_a_code_without_the_provider_s_wording()
    {
        var c = await CreateConnection();

        var state = QueryOf((await Approve(c.Name, ReturnTo)).Url)["state"];
        var refused = QueryString.Create(new Dictionary<string, string>
        {
            ["error"] = "access_denied", ["error_description"] = "The user said no", ["state"] = state,
        }).Value;
        var answer = QueryOf((await Callback(refused)).Response.Headers.Location.ToString());
        Assert.Equal("error", answer["result"]);
        Assert.Equal("access_denied", answer["error"]);
        Assert.False(answer.ContainsKey("error_description"));

        // The provider refusing the code: the reason stays on the connection, not in the address.
        state = QueryOf((await Approve(c.Name, ReturnTo)).Url)["state"];
        var location = (await Callback(Back(state, "refused"))).Response.Headers.Location.ToString();
        Assert.Equal("token_exchange_failed", QueryOf(location)["error"]);
        Assert.DoesNotContain("expired", location);
        var stored = await Stored(c.Id);
        Assert.Equal(ConnectionStatus.Error, stored.Status);
        Assert.Contains("code expired at the provider", stored.LastError);
    }

    [Fact]
    public async Task A_return_address_taken_off_the_list_after_the_start_is_not_sent_to()
    {
        var c = await CreateConnection();
        var state = QueryOf((await Approve(c.Name, ReturnTo)).Url)["state"];
        options.ConnectionReturnUrls = ["https://other.test"];

        var (response, body, _) = await Callback(Back(state));
        Assert.Equal(StatusCodes.Status400BadRequest, response.StatusCode);
        Assert.Contains("no longer allowed", body);
        Assert.Empty(tokenRequests);
    }

    [Fact]
    public async Task Only_a_caller_that_may_edit_connections_starts_one_and_only_an_authorization_code_connection()
    {
        var c = await CreateConnection();
        int viewer;
        await using (var scope = fixture.CreateScope())
            viewer = await scope.AsNewViewer(UniqueName());
        await Assert.ThrowsAsync<SWUnauthorizedException>(() => Approve(c.Name, ReturnTo, viewer));

        await Assert.ThrowsAsync<SWNotFoundException>(() => Approve(UniqueName(), ReturnTo));

        await using (var scope = fixture.CreateScope())
        {
            scope.Superuser();
            var cc = (ConnectionRow)await ActivatorUtilities.CreateInstance<Resources.Connections.Create>(scope.ServiceProvider).Handle(new ConnectionSave
            {
                Name = UniqueName(), Grant = "ClientCredentials", TokenUrl = "https://id.test/token", ClientId = "bitween", ClientSecret = "s",
            });
            var ex = await Assert.ThrowsAsync<SWValidationException>(() => Approve(cc.Name, ReturnTo));
            Assert.Equal("CONNECTION_GRANT", ex.Validations.First().Key);
        }
    }
}
