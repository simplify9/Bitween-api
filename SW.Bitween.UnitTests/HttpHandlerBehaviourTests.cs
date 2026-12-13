using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using SW.Bitween.NativeAdapters;
using SW.PrimitiveTypes;

namespace SW.Bitween.UnitTests;

[TestClass]
public class HttpHandlerBehaviourTests
{
    [TestInitialize]
    public void ForgetTokens()
    {
        OAuthTokens.Clear();
        HttpLogin.Clear();
    }

    [DataTestMethod]
    [DataRow(HttpStatusCode.TooManyRequests)]
    [DataRow(HttpStatusCode.RequestTimeout)]
    public async Task Not_now_answers_fail_the_delivery_so_it_can_be_retried(HttpStatusCode status)
    {
        var server = new Scripted(_ =>
        {
            var response = new HttpResponseMessage(status) { Content = new StringContent("slow down") };
            response.Headers.RetryAfter = new System.Net.Http.Headers.RetryConditionHeaderValue(TimeSpan.FromSeconds(30));
            return response;
        });

        var ex = await Assert.ThrowsExceptionAsync<Exception>(() => Handler(server).Handle(new XchangeFile("{}")));
        StringAssert.Contains(ex.Message, "Retry-After: 30s");
    }

    [TestMethod]
    public async Task A_client_error_is_still_a_bad_response_not_a_failure()
    {
        var server = new Scripted(_ => new HttpResponseMessage(HttpStatusCode.BadRequest) { Content = new StringContent("no") });
        var result = await Handler(server).Handle(new XchangeFile("{}"));
        Assert.IsTrue(result.BadData);
    }

    [TestMethod]
    public async Task Patch_is_sent_as_patch()
    {
        var server = new Scripted(_ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{}") });
        await Handler(server, new() { ["Verb"] = "patch" }).Handle(new XchangeFile("{}"));
        Assert.AreEqual(HttpMethod.Patch, server.Requests[0].Method);
    }

    [TestMethod]
    public async Task A_header_value_may_contain_a_colon()
    {
        var server = new Scripted(_ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{}") });
        await Handler(server, new() { ["Headers"] = "X-Callback:https://me.example/hook" }).Handle(new XchangeFile("{}"));
        CollectionAssert.AreEqual(new[] { "https://me.example/hook" },
            new List<string>(server.Requests[0].Headers.GetValues("X-Callback")));
    }

    [TestMethod]
    public async Task An_oauth_token_is_fetched_once_and_reused()
    {
        var tokenCalls = 0;
        var server = new Scripted(request =>
        {
            if (request.RequestUri!.AbsolutePath == "/token")
            {
                tokenCalls++;
                return new HttpResponseMessage(HttpStatusCode.OK)
                    { Content = new StringContent("{\"access_token\":\"tok\",\"expires_in\":3600}") };
            }
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{}") };
        });
        var settings = new Dictionary<string, string>
        {
            ["AuthType"] = "OAuth2", ["LoginUrl"] = "https://partner.test/token", ["ClientId"] = "c", ["ClientSecret"] = "s",
        };

        await Handler(server, settings).Handle(new XchangeFile("{}"));
        await Handler(server, settings).Handle(new XchangeFile("{}"));

        Assert.AreEqual(1, tokenCalls);
        Assert.AreEqual("Bearer tok", server.Requests[^1].Headers.Authorization?.ToString());
    }

    [TestMethod]
    public async Task A_failed_token_fetch_is_an_error_not_bearer_null()
    {
        var server = new Scripted(_ => new HttpResponseMessage(HttpStatusCode.Unauthorized) { Content = new StringContent("{}") });
        var settings = new Dictionary<string, string>
        {
            ["AuthType"] = "OAuth2", ["LoginUrl"] = "https://partner.test/token", ["ClientId"] = "c", ["ClientSecret"] = "bad",
        };

        var ex = await Assert.ThrowsExceptionAsync<SWException>(() => Handler(server, settings).Handle(new XchangeFile("{}")));
        StringAssert.Contains(ex.Message, "token endpoint answered 401");
        Assert.AreEqual(1, server.Requests.Count, "nothing was sent with a missing token");
    }

    private static readonly Dictionary<string, string> LoginSettings = new()
    {
        ["AuthType"] = "Login", ["LoginUrl"] = "https://partner.test/token", ["LoginUsername"] = "c", ["LoginPassword"] = "s",
        ["LoginTokenPath"] = "access_token",
        ["LoginBody"] = "{\"grant_type\":\"client_credentials\",\"client_id\":\"{{username}}\",\"client_secret\":\"{{password}}\"}",
    };

    [TestMethod]
    public async Task A_login_token_is_fetched_once_and_reused()
    {
        var logins = 0;
        var server = new Scripted(request =>
        {
            if (request.RequestUri!.AbsolutePath == "/token")
                return new HttpResponseMessage(HttpStatusCode.OK)
                    { Content = new StringContent($"{{\"access_token\":\"tok{++logins}\",\"expires_in\":3600}}") };
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{}") };
        });

        await Handler(server, LoginSettings).Handle(new XchangeFile("{}"));
        await Handler(server, LoginSettings).Handle(new XchangeFile("{}"));

        Assert.AreEqual(1, logins);
        Assert.AreEqual("Bearer tok1", server.Requests[^1].Headers.Authorization?.ToString());
    }

    [TestMethod]
    public async Task A_reused_login_token_that_is_refused_signs_in_again_and_resends_once()
    {
        var logins = 0;
        var server = new Scripted(request =>
        {
            if (request.RequestUri!.AbsolutePath == "/token")
                return new HttpResponseMessage(HttpStatusCode.OK)
                    { Content = new StringContent($"{{\"access_token\":\"tok{++logins}\",\"expires_in\":3600}}") };
            return request.Headers.Authorization?.Parameter == "tok1"
                ? new HttpResponseMessage(HttpStatusCode.Unauthorized) { Content = new StringContent("revoked") }
                : new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{\"ok\":true}") };
        });

        await Handler(server, LoginSettings).Handle(new XchangeFile("{}")); // signs in, tok1 refused (fresh): bad response
        var result = await Handler(server, LoginSettings).Handle(new XchangeFile("{\"n\":2}"));

        Assert.IsFalse(result.BadData);
        Assert.AreEqual(2, logins);
        Assert.AreEqual("Bearer tok2", server.Requests[^1].Headers.Authorization?.ToString());
        Assert.AreEqual("{\"n\":2}", await server.Requests[^1].Content!.ReadAsStringAsync(), "the message itself is sent again");
    }

    [TestMethod]
    public async Task A_fresh_login_token_that_is_refused_is_the_partners_answer()
    {
        var logins = 0;
        var server = new Scripted(request =>
        {
            if (request.RequestUri!.AbsolutePath == "/token")
                return new HttpResponseMessage(HttpStatusCode.OK)
                    { Content = new StringContent($"{{\"access_token\":\"tok{++logins}\",\"expires_in\":3600}}") };
            return new HttpResponseMessage(HttpStatusCode.Unauthorized) { Content = new StringContent("not for you") };
        });

        var result = await Handler(server, LoginSettings).Handle(new XchangeFile("{}"));

        Assert.IsTrue(result.BadData);
        Assert.AreEqual(1, logins);
        Assert.AreEqual(2, server.Requests.Count, "one sign-in, one send");
    }

    [TestMethod]
    public async Task A_login_token_can_go_in_a_header_of_its_own()
    {
        var server = new Scripted(request => request.RequestUri!.AbsolutePath == "/token"
            ? new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{\"access_token\":\"tok\"}") }
            : new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{}") });
        var settings = new Dictionary<string, string>(LoginSettings) { ["LoginTokenHeader"] = "X-Auth-Token: {{token}}" };

        await Handler(server, settings).Handle(new XchangeFile("{}"));

        var sent = server.Requests[^1];
        Assert.IsNull(sent.Headers.Authorization);
        CollectionAssert.AreEqual(new[] { "tok" }, sent.Headers.GetValues("X-Auth-Token").ToList());
    }

    [DataTestMethod]
    [DataRow("{\"success\":true,\"data\":{\"docId\":\"PR1\"}}", false)]
    [DataRow("{\"success\":false,\"message\":\"Vendor does not exist.\"}", true)]
    [DataRow("{\"data\":{\"docId\":\"PR1\"}}", true)]  // no success field at all
    [DataRow("<html>not json</html>", true)]
    public async Task A_200_reply_that_says_it_failed_is_a_bad_response(string reply, bool bad)
    {
        var server = new Scripted(_ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(reply) });
        var result = await Handler(server, new() { ["SuccessPath"] = "success" }).Handle(new XchangeFile("{}"));
        Assert.AreEqual(bad, result.BadData);
    }

    [TestMethod]
    public async Task SuccessValue_names_what_success_looks_like()
    {
        var settings = new Dictionary<string, string> { ["SuccessPath"] = "code", ["SuccessValue"] = "200" };

        var server = new Scripted(_ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{\"code\":500}") });
        Assert.IsTrue((await Handler(server, settings).Handle(new XchangeFile("{}"))).BadData);

        server = new Scripted(_ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{\"code\":200}") });
        Assert.IsFalse((await Handler(server, settings).Handle(new XchangeFile("{}"))).BadData);
    }

    [TestMethod]
    public async Task Without_SuccessPath_a_200_is_trusted_whatever_it_says()
    {
        var server = new Scripted(_ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{\"success\":false}") });
        Assert.IsFalse((await Handler(server).Handle(new XchangeFile("{}"))).BadData);
    }

    [TestMethod]
    public async Task A_post_redirected_to_a_page_and_fetched_as_a_get_fails_the_delivery()
    {
        // What .NET leaves behind after following a 302 for a POST: the reply belongs to a GET of the
        // page it was sent to, here the partner's error page answering 200.
        var server = new Scripted(_ => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent("<html>Error</html>"),
            RequestMessage = new HttpRequestMessage(HttpMethod.Get, "https://partner.test/Error?httpStatusCode=403"),
        });

        var ex = await Assert.ThrowsExceptionAsync<Exception>(() => Handler(server).Handle(new XchangeFile("{}")));
        StringAssert.Contains(ex.Message, "Redirected");
        StringAssert.Contains(ex.Message, "https://partner.test/Error");
        Assert.IsFalse(ex.Message.Contains('?'), "the query, which can hold keys, stays out of the error");
    }

    [TestMethod]
    public async Task A_post_redirected_to_a_page_that_answers_503_keeps_the_status_and_its_retry_hint()
    {
        var server = new Scripted(_ =>
        {
            var reply = new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)
            {
                Content = new StringContent("down for maintenance"),
                RequestMessage = new HttpRequestMessage(HttpMethod.Get, "https://partner.test/maintenance"),
            };
            reply.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(120));
            return reply;
        });

        var ex = await Assert.ThrowsExceptionAsync<Exception>(() => Handler(server).Handle(new XchangeFile("{}")));
        StringAssert.StartsWith(ex.Message, "503:");
        Assert.IsInstanceOfType(ex.InnerException, typeof(RetryLaterException));
    }

    [TestMethod]
    public async Task A_get_that_was_redirected_is_still_a_get_and_is_delivered()
    {
        var server = new Scripted(_ => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent("{}"),
            RequestMessage = new HttpRequestMessage(HttpMethod.Get, "https://partner.test/moved/orders"),
        });

        var result = await Handler(server, new() { ["Verb"] = "get" }).Handle(new XchangeFile("{}"));
        Assert.IsFalse(result.BadData);
    }

    private static NativeHttpHandler Handler(Scripted server, Dictionary<string, string>? extra = null)
    {
        var settings = new Dictionary<string, string> { ["Url"] = "https://partner.test/orders" };
        foreach (var kv in extra ?? new()) settings[kv.Key] = kv.Value;
        var handler = new NativeHttpHandler(new Proxy(new HttpClient(server)));
        handler.InitializeStartupValues(settings);
        return handler;
    }

    private sealed class Proxy(HttpClient client) : IDynamicHttpProxy
    {
        public HttpClient GetClient(string fullUrl) => client;
    }

    private sealed class Scripted(Func<HttpRequestMessage, HttpResponseMessage> answer) : HttpMessageHandler
    {
        public List<HttpRequestMessage> Requests { get; } = new();

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests.Add(request);
            return Task.FromResult(answer(request));
        }
    }
}
