using System;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SW.Bitween.Client;
using Xunit;

namespace SW.Bitween.HttpTests;

/// <summary>
/// SimplyWorks.Bitween.Client against a real Bitween: what clients build their own screens on. A change
/// to the exchange endpoints that breaks the client breaks these, so it is found here and not by a
/// client after they upgrade.
/// </summary>
[Collection("Http")]
public class BitweenClientTests(HttpFixture fixture)
{
    /// <summary>A gateway whose partner has made <paramref name="calls"/> exchanges, each sent its own body.</summary>
    async Task<(int PartnerId, string[] Bodies)> ExchangesAsync(int calls)
    {
        var (admin, urlName, _, partnerId, _) = await Api.GatewayAsync(fixture);
        var key = await Api.NewKeyAsync(admin);
        await Api.SetKeysAsync(admin, partnerId, ("primary", key));
        var bodies = Enumerable.Range(1, calls).Select(i => $"{{\"order\":\"{Guid.NewGuid():N}\",\"line\":{i}}}").ToArray();
        foreach (var body in bodies)
            using (var answer = await Api.CallSyncAsync(fixture, urlName, key, body))
                Assert.Equal(HttpStatusCode.OK, answer.StatusCode);
        return (partnerId, bodies);
    }

    /// <summary>A token of a new service account whose one role has <paramref name="permissions"/>.</summary>
    async Task<string> TokenAsync(params string[] permissions)
    {
        using var admin = await fixture.AdminAsync();
        var roleId = await Api.CreateAsync(admin, "/api/roles", new { name = Api.Unique("client role"), permissions });
        var accountId = await Api.CreateAsync(admin, "/api/serviceaccounts", new { name = Api.Unique("client"), roleIds = new[] { roleId } });
        var issued = await Api.Json(await admin.PostAsJsonAsync($"/api/serviceaccounts/{accountId}/issueToken",
            new { name = "client", expiresInDays = 30 }));
        return (string)issued["token"]!;
    }

    async Task<BitweenClient> ClientAsync(params string[] permissions) =>
        new(fixture.Client(), await TokenAsync(permissions));

    [Fact]
    public async Task Searches_reads_and_retries_exchanges_as_the_Exchanges_page_does()
    {
        var (partnerId, bodies) = await ExchangesAsync(2);
        using var bitween = await ClientAsync("exchanges.view", "exchanges.operate");
        var partners = new ExchangeQuery { PartnerIds = [partnerId] };

        var page = await bitween.Exchanges.SearchAsync(partners);
        Assert.Equal(2, page.TotalCount);
        Assert.Equal(2, page.Result.Count);
        Assert.All(page.Result, x => Assert.Equal(partnerId, x.PartnerId));
        Assert.Single((await bitween.Exchanges.SearchAsync(partners, page: 1, size: 1)).Result);
        Assert.Equal(0, (await bitween.Exchanges.SearchAsync(partners, count: false)).TotalCount);

        // Status and time are filters the server is particular about: each has to come through as it reads them.
        Assert.Equal(2, (await bitween.Exchanges.SearchAsync(new ExchangeQuery { PartnerIds = [partnerId], Status = ExchangeStatus.Success })).TotalCount);
        Assert.Equal(0, (await bitween.Exchanges.SearchAsync(new ExchangeQuery { PartnerIds = [partnerId], Status = ExchangeStatus.Failed })).TotalCount);
        var now = DateTimeOffset.UtcNow;
        Assert.Equal(2, (await bitween.Exchanges.SearchAsync(new ExchangeQuery { PartnerIds = [partnerId], From = now.AddHours(-1), To = now.AddHours(1) })).TotalCount);
        Assert.Equal(0, (await bitween.Exchanges.SearchAsync(new ExchangeQuery { PartnerIds = [partnerId], From = now.AddHours(1) })).TotalCount);
        // On the Gregorian calendar whatever the caller's culture: in Thai's own, this year is 2569.
        var culture = CultureInfo.CurrentCulture;
        CultureInfo.CurrentCulture = new CultureInfo("th-TH");
        try
        {
            Assert.Equal(2, (await bitween.Exchanges.SearchAsync(new ExchangeQuery { PartnerIds = [partnerId], From = now.AddHours(-1), To = now.AddHours(1) })).TotalCount);
        }
        finally
        {
            CultureInfo.CurrentCulture = culture;
        }

        var inputs = await Task.WhenAll(page.Result.Select(x => bitween.Exchanges.ReadFileAsync(x.InputKey)));
        Assert.Equal(bodies.Order(), inputs.Order());
        var first = page.Result[Array.IndexOf(inputs, bodies[0])];
        Assert.Equal(first.Id, (await bitween.Exchanges.GetAsync(first.Id))!.Id);
        Assert.Null(await bitween.Exchanges.GetAsync(Guid.NewGuid().ToString("N")));

        var retryId = await bitween.Exchanges.RetryAsync(first.Id);
        Assert.NotNull(retryId);
        Assert.NotEqual(first.Id, retryId);
        // The id search finds the retry too; asked for one exchange, it is that one.
        Assert.Equal(first.Id, (await bitween.Exchanges.GetAsync(first.Id))!.Id);
        Assert.Equal(first.Id, (await bitween.Exchanges.GetAsync(retryId!))!.RetryFor);

        var tree = await bitween.Exchanges.GetRetryTreeAsync(retryId!);
        Assert.Equal(first.Id, tree.RootId);
        Assert.Equal([first.Id, retryId], tree.Nodes.Select(n => n.Id).ToArray());

        var again = await Assert.ThrowsAsync<BitweenClientException>(() => bitween.Exchanges.RetryAsync(first.Id));
        Assert.Equal(HttpStatusCode.BadRequest, again.Status);
        Assert.Equal("ALREADY_RETRIED", again.Code);
    }

    [Fact]
    public async Task Bulk_retries_and_exports_a_selection()
    {
        var (partnerId, _) = await ExchangesAsync(3);
        using var bitween = await ClientAsync("exchanges.view", "exchanges.operate");
        var partners = new ExchangeQuery { PartnerIds = [partnerId] };
        var ids = (await bitween.Exchanges.SearchAsync(partners)).Result.Select(x => x.Id).ToList();
        Assert.Equal(3, ids.Count);
        // A bulk retry leaves out what succeeded, so these failed. Written where a real failure is: on
        // the result, and on the exchange's own status, which searches read once the startup backfill
        // of that column is done (XchangeStateReadiness) - about a minute into a full run.
        var updated = await fixture.InDbAsync(db => db.Set<Domain.XchangeResult>().Where(r => ids.Contains(r.Id))
            .ExecuteUpdateAsync(s => s.SetProperty(r => r.Success, false).SetProperty(r => r.Exception, "Refused by the client test")));
        Assert.Equal(3, updated);
        Assert.Equal(3, await fixture.InDbAsync(db => db.Set<Domain.Xchange>().Where(x => ids.Contains(x.Id))
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.Status, Domain.XchangeStatus.Failed))));
        var failed = new ExchangeQuery { PartnerIds = [partnerId], Status = ExchangeStatus.Failed, ErrorContains = "client TEST" };
        Assert.Equal(3, (await bitween.Exchanges.SearchAsync(failed)).TotalCount);

        var preview = await bitween.Exchanges.PreviewBulkRetryAsync(ExchangeSelection.Matching(failed, except: [ids[0]]));
        Assert.Equal(2, preview.Selected);
        Assert.Equal(2, preview.WillRetry);
        Assert.Equal(3, (await bitween.Exchanges.SearchAsync(partners)).TotalCount);

        // An empty list would read as no filter, and widen the selection.
        Assert.Throws<ArgumentException>(() => ExchangeSelection.Matching(new ExchangeQuery { Ids = [] }));
        Assert.Throws<ArgumentException>(() => ExchangeSelection.Matching(new ExchangeQuery { Status = ExchangeStatus.Failed, PartnerIds = [] }));

        var plan = await bitween.Exchanges.BulkRetryAsync(ExchangeSelection.Of(ids.Take(2)));
        Assert.Equal(2, plan.WillRetry);
        Assert.Equal(5, (await bitween.Exchanges.SearchAsync(partners)).TotalCount);
        Assert.Equal(3, (await bitween.Exchanges.SearchAsync(new ExchangeQuery { PartnerIds = [partnerId], LatestOnly = true })).TotalCount);

        var check = await bitween.Exchanges.CheckExportAsync(ExchangeSelection.Of(ids));
        Assert.Equal(3, check.Count);
        Assert.Equal(0, check.WithoutFiles);

        await using var zip = await bitween.Exchanges.ExportAsync(ExchangeSelection.Of(ids));
        using var copy = new MemoryStream();
        await zip.CopyToAsync(copy);
        using var archive = new ZipArchive(copy, ZipArchiveMode.Read);
        Assert.All(ids, id => Assert.Contains(archive.Entries, e => e.FullName.Contains(id)));
    }

    [Fact]
    public async Task Removes_exchanges_files_ahead_of_storage_and_keeps_the_exchanges()
    {
        var (partnerId, bodies) = await ExchangesAsync(2);
        using var bitween = await ClientAsync("exchanges.view", "exchanges.operate");
        var rows = (await bitween.Exchanges.SearchAsync(new ExchangeQuery { PartnerIds = [partnerId] })).Result;
        Assert.Equal(2, rows.Count);
        var (gone, waiting) = (rows[0], rows[1]);
        // A retry booked for one of them would read its input again: that one is left.
        await fixture.InDbAsync(db =>
        {
            db.Add(new Domain.DelayedRetry { Id = waiting.Id, On = DateTime.UtcNow.AddHours(1) });
            return db.SaveChangesAsync();
        });
        var unknown = Guid.NewGuid().ToString("N");

        var answer = await bitween.Exchanges.RemoveFilesAsync([gone.Id, waiting.Id, unknown, gone.Id]);
        Assert.Equal([gone.Id], answer.Removed);
        Assert.Equal([waiting.Id], answer.Busy);
        Assert.Equal([unknown], answer.NotFound);

        // The exchange stays; its files read as deleted on request, not as missing.
        Assert.Equal(gone.Id, (await bitween.Exchanges.GetAsync(gone.Id))!.Id);
        var read = await Assert.ThrowsAsync<BitweenClientException>(() => bitween.Exchanges.ReadFileAsync(gone.InputKey));
        Assert.Equal("FILE_REMOVED", read.Code);
        Assert.Contains(await bitween.Exchanges.ReadFileAsync(waiting.InputKey), bodies);
        Assert.Equal(1, await fixture.InDbAsync(db => db.Set<Domain.OperatorAction>()
            .CountAsync(a => a.Action == Domain.OperatorAction.RemoveFiles && a.Target == gone.Id)));

        // Asking again is harmless.
        Assert.Equal([gone.Id], (await bitween.Exchanges.RemoveFilesAsync([gone.Id])).Removed);

        var none = await Assert.ThrowsAsync<BitweenClientException>(() => bitween.Exchanges.RemoveFilesAsync([" "]));
        Assert.Equal("NO_EXCHANGES", none.Code);
        var tooMany = await Assert.ThrowsAsync<BitweenClientException>(() =>
            bitween.Exchanges.RemoveFilesAsync(Enumerable.Range(0, 501).Select(i => $"x{i}")));
        Assert.Equal("TOO_MANY", tooMany.Code);

        using var viewer = await ClientAsync("exchanges.view");
        var forbidden = await Assert.ThrowsAsync<BitweenClientException>(() => viewer.Exchanges.RemoveFilesAsync([waiting.Id]));
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.Status);
    }

    [Fact]
    public async Task Runs_a_scheduled_retry_now()
    {
        var (partnerId, _) = await ExchangesAsync(1);
        using var bitween = await ClientAsync("exchanges.view", "exchanges.operate");
        var id = (await bitween.Exchanges.SearchAsync(new ExchangeQuery { PartnerIds = [partnerId] })).Result.Single().Id;
        // Booked as a retry policy books one, an hour out so the retry job leaves it.
        await fixture.InDbAsync(db =>
        {
            db.Add(new Domain.DelayedRetry { Id = id, On = DateTime.UtcNow.AddHours(1) });
            return db.SaveChangesAsync();
        });
        var booked = new ScheduledRetryQuery { From = DateTimeOffset.UtcNow };
        Assert.Contains((await bitween.ScheduledRetries.SearchAsync(booked)).Result, r => r.Id == id);

        await bitween.ScheduledRetries.RunNowAsync(id);
        Assert.Single((await bitween.Exchanges.SearchAsync(new ExchangeQuery { RetryFor = id })).Result);
        Assert.DoesNotContain((await bitween.ScheduledRetries.SearchAsync(booked)).Result, r => r.Id == id);
    }

    [Fact]
    public async Task Says_what_Bitween_refused_and_why()
    {
        var (partnerId, _) = await ExchangesAsync(1);
        using var viewer = await ClientAsync("exchanges.view");
        var id = (await viewer.Exchanges.SearchAsync(new ExchangeQuery { PartnerIds = [partnerId] })).Result.Single().Id;

        var forbidden = await Assert.ThrowsAsync<BitweenClientException>(() => viewer.Exchanges.RetryAsync(id));
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.Status);
        Assert.Equal(HttpStatusCode.Forbidden, (await Assert.ThrowsAsync<BitweenClientException>(() => viewer.ScheduledRetries.RunNowAsync(id))).Status);
        Assert.NotNull((await viewer.ScheduledRetries.SearchAsync(new ScheduledRetryQuery { From = DateTimeOffset.UtcNow })).Result);

        // An account that may retry but not view can't look the new attempt up: the retry is made all the
        // same, so it answers with no id rather than a refusal that would read as the retry's.
        using var retrier = await ClientAsync("exchanges.operate");
        Assert.Null(await retrier.Exchanges.RetryAsync(id));
        Assert.Single((await viewer.Exchanges.SearchAsync(new ExchangeQuery { RetryFor = id })).Result);

        // Calls made at once with a bad token share its one refusal. Sent once a call, the fifth would
        // lock the address out, and a good token from it with them.
        var signIns = new SignInCounter();
        using var address = fixture.App.CreateDefaultClient(new Uri("https://localhost"), signIns);
        address.DefaultRequestHeaders.Add("X-Forwarded-For", $"10.{Random.Shared.Next(255)}.{Random.Shared.Next(255)}.{Random.Shared.Next(1, 255)}");
        using var stranger = new BitweenClient(address, "bwt_" + new string('x', 40));
        var calls = Enumerable.Range(0, 10)
            .Select(_ => Assert.ThrowsAsync<BitweenClientException>(() => stranger.Exchanges.SearchAsync())).ToList();
        signIns.Open.SetResult();
        var refusals = await Task.WhenAll(calls);
        Assert.All(refusals, refused =>
        {
            Assert.Equal(HttpStatusCode.BadRequest, refused.Status);
            Assert.StartsWith("This token isn't valid", refused.Message);
        });
        Assert.Equal(1, signIns.Count);
        using var neighbour = new BitweenClient(address, await TokenAsync("exchanges.view"));
        Assert.Equal(2, (await neighbour.Exchanges.SearchAsync(new ExchangeQuery { PartnerIds = [partnerId] })).TotalCount);
    }

    /// <summary>Counts the calls that trade a token for a session, and holds them until opened.</summary>
    sealed class SignInCounter : DelegatingHandler
    {
        public int Count;

        /// <summary>Set once every call that should share a sign-in has been made.</summary>
        public readonly TaskCompletionSource Open = new(TaskCreationOptions.RunContinuationsAsynchronously);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellation)
        {
            if (request.RequestUri!.AbsolutePath == "/api/accounts/servicetoken")
            {
                Interlocked.Increment(ref Count);
                await Open.Task;
            }
            return await base.SendAsync(request, cancellation);
        }
    }

    /// <summary>A provider's token endpoint: a numbered token for any code, remembering each request.</summary>
    sealed class TokenEndpoint : HttpMessageHandler
    {
        public readonly System.Collections.Concurrent.ConcurrentQueue<Dictionary<string, string>> Requests = new();

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests.Enqueue(Microsoft.AspNetCore.WebUtilities.QueryHelpers.ParseQuery(await request.Content!.ReadAsStringAsync(cancellationToken))
                .ToDictionary(kv => kv.Key, kv => kv.Value.ToString()));
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = JsonContent.Create(new { access_token = $"access-{Requests.Count}", refresh_token = "refresh", expires_in = 3600 }),
            };
        }
    }

    static Dictionary<string, string> QueryOf(string url) =>
        Microsoft.AspNetCore.WebUtilities.QueryHelpers.ParseQuery(new Uri(url).Query).ToDictionary(kv => kv.Key, kv => kv.Value.ToString());

    /// <summary>
    /// The whole approval an app starts with its service token, through the real pipeline: the client
    /// starts it, a browser with no Bitween session comes back to /oauth-callback, and is sent on to the
    /// app with no secret in the address. Then what may not happen: a replay, a forged state, a return
    /// address not on the list, a caller without the permission.
    /// </summary>
    [Fact]
    public async Task An_app_has_its_own_person_approve_a_connection_and_get_back_to_it()
    {
        const string returnTo = "https://app.test/settings/mail";
        using var admin = await fixture.AdminAsync();
        var options = fixture.App.Services.GetRequiredService<BitweenOptions>();
        var publicUrlBefore = options.PublicUrl;
        var endpoint = new TokenEndpoint();
        SW.Bitween.Services.Connections.ConnectionTokens.HandlerOverride = () => endpoint;
        try
        {
            var name = $"mail{Guid.NewGuid():N}"[..20];
            var connectionId = (int)(await Api.Json(await admin.PostAsJsonAsync("/api/connections", new
            {
                name, grant = "AuthorizationCode", authorizeUrl = "https://id.test/authorize", tokenUrl = "https://id.test/token",
                clientId = "app", clientSecret = "s3cret", scopes = "mail.read", authorizeParameters = "access_type=offline&prompt=consent",
            })))["id"]!;

            var accountName = Api.Unique("approver");
            var roleId = await Api.CreateAsync(admin, "/api/roles", new { name = Api.Unique("approve role"), permissions = new[] { "global-values.view", "global-values.edit" } });
            var accountId = await Api.CreateAsync(admin, "/api/serviceaccounts", new { name = accountName, roleIds = new[] { roleId } });
            var token = (string)(await Api.Json(await admin.PostAsJsonAsync($"/api/serviceaccounts/{accountId}/issueToken",
                new { name = "app", expiresInDays = 30 })))["token"]!;
            using var app = new BitweenClient(fixture.Client(), token);

            // Not without a public address to tell the provider.
            options.PublicUrl = null;
            Assert.Equal("CONNECTION_PUBLIC_URL", (await Assert.ThrowsAsync<BitweenClientException>(() => app.Connections.ApproveAsync(name, returnTo))).Code);
            options.PublicUrl = "https://bitween.test";

            // Nor until an administrator lists the app's addresses, and only https ones.
            var none = await Assert.ThrowsAsync<BitweenClientException>(() => app.Connections.ApproveAsync(name, returnTo));
            Assert.Equal("CONNECTION_RETURN_URL", none.Code);
            Assert.Equal(HttpStatusCode.BadRequest,
                (await admin.PostAsJsonAsync("/api/settings/Bitween.ConnectionReturnUrls", new { value = "http://app.test" })).StatusCode);
            await Api.Json(await admin.PostAsJsonAsync("/api/settings/Bitween.ConnectionReturnUrls", new { value = returnTo }));

            var start = await app.Connections.ApproveAsync(name.ToUpperInvariant(), returnTo + "?attempt=7f3c", "jane@app.test");
            var asked = QueryOf(start.Url);
            Assert.StartsWith("https://id.test/authorize?", start.Url);
            Assert.Equal("https://bitween.test/oauth-callback", asked["redirect_uri"]);
            Assert.Equal("offline", asked["access_type"]);
            Assert.Equal("S256", asked["code_challenge_method"]);

            // The person's browser: no Bitween session, no cookie.
            using var browser = fixture.Client();
            var callback = $"/oauth-callback?code=the-code&state={Uri.EscapeDataString(asked["state"])}";
            using (var back = await browser.GetAsync(callback))
            {
                Assert.Equal(HttpStatusCode.Redirect, back.StatusCode);
                Assert.False(back.Headers.Contains("Set-Cookie"));
                Assert.True(back.Headers.CacheControl!.NoStore);
                Assert.Equal("no-referrer", back.Headers.GetValues("Referrer-Policy").Single());
                var location = back.Headers.Location!.ToString();
                Assert.StartsWith(returnTo + "?attempt=7f3c&", location);
                var answer = QueryOf(location);
                Assert.Equal("connected", answer["result"]);
                Assert.Equal(name, answer["connection"]);
                Assert.DoesNotContain("the-code", location);
                Assert.DoesNotContain("access-", location);
            }
            var traded = endpoint.Requests.Single();
            Assert.Equal("the-code", traded["code"]);
            Assert.Equal("https://bitween.test/oauth-callback", traded["redirect_uri"]);

            var connection = (await app.Connections.FindAsync(name))!;
            Assert.Equal(connectionId, connection.Id);
            Assert.Equal("Connected", connection.Status);
            Assert.Equal($"jane@app.test (via {accountName})", connection.AuthorizedBy);

            // Once only.
            using (var replay = await browser.GetAsync(callback))
                Assert.Equal("already_used", QueryOf(replay.Headers.Location!.ToString())["error"]);
            Assert.Single(endpoint.Requests);

            // A state Bitween didn't seal sends nobody anywhere; the UI's own approvals reach its page as before.
            using (var forged = await browser.GetAsync("/oauth-callback?code=c&state=a.forged"))
            {
                Assert.Equal(HttpStatusCode.BadRequest, forged.StatusCode);
                Assert.Null(forged.Headers.Location);
                // The site-wide rule for HTML pages ("no-cache") must not weaken the callback's own.
                Assert.True(forged.Headers.CacheControl!.NoStore);
                Assert.False(forged.Headers.CacheControl.NoCache);
                Assert.Equal("no-referrer", forged.Headers.GetValues("Referrer-Policy").Single());
                Assert.False(forged.Headers.Contains("Set-Cookie"));
                Assert.Contains("Approval not finished", await forged.Content.ReadAsStringAsync());
            }
            using (var ui = await browser.GetAsync("/oauth-callback?code=c&state=plain-random-state"))
            {
                Assert.NotEqual(HttpStatusCode.Redirect, ui.StatusCode);
                Assert.DoesNotContain("Approval not finished", await ui.Content.ReadAsStringAsync());
            }

            var elsewhere = await Assert.ThrowsAsync<BitweenClientException>(() => app.Connections.ApproveAsync(name, "https://evil.test/settings/mail"));
            Assert.Equal("CONNECTION_RETURN_URL", elsewhere.Code);

            using var viewer = new BitweenClient(fixture.Client(), await TokenAsync("global-values.view"));
            Assert.Equal(HttpStatusCode.Forbidden,
                (await Assert.ThrowsAsync<BitweenClientException>(() => viewer.Connections.ApproveAsync(name, returnTo))).Status);
        }
        finally
        {
            SW.Bitween.Services.Connections.ConnectionTokens.HandlerOverride = null;
            options.PublicUrl = publicUrlBefore;
            await admin.DeleteAsync("/api/settings/Bitween.ConnectionReturnUrls");
        }
    }
}
