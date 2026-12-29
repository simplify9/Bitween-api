using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using SW.Bitween.Model;
using SW.Bitween.Model.AutoRetry;
using SW.Bitween.NativeAdapters;
using SW.PrimitiveTypes;

namespace SW.Bitween.UnitTests;

/// <summary>
/// The HTTP handler as a webhook sender: Standard Webhooks signatures, the same id on every attempt at
/// one message, only 2xx delivered, 410 pausing the subscription, and https to public addresses only.
/// </summary>
[TestClass]
public class WebhookDeliveryTests
{
    const string Secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";

    [TestMethod]
    public void The_signature_is_the_specifications_own_example()
    {
        var signature = StandardWebhooks.Sign(Secret, "msg_p5jXN8AQM9LWM0D4loKWxJek", 1614265330,
            Encoding.UTF8.GetBytes("{\"test\": 2432232314}"));
        Assert.AreEqual("v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=", signature);
    }

    [TestMethod]
    public void Two_secrets_sign_twice_while_one_replaces_the_other()
    {
        var other = "whsec_" + Convert.ToBase64String(Encoding.UTF8.GetBytes("another key of some length"));
        var both = StandardWebhooks.Sign(Secret + " " + other, "m", 1, [1, 2]).Split(' ');
        CollectionAssert.AreEqual(new[]
        {
            StandardWebhooks.Sign(Secret, "m", 1, [1, 2]),
            StandardWebhooks.Sign(other, "m", 1, [1, 2]),
        }, both);
    }

    [TestMethod]
    public void A_secret_that_is_not_base64_is_refused_without_showing_it()
    {
        var ex = Assert.ThrowsException<SWException>(() => StandardWebhooks.Sign("whsec_not*base64", "m", 1, []));
        Assert.IsFalse(ex.Message.Contains("not*base64"));
    }

    [TestMethod]
    public async Task A_signed_request_carries_the_messages_own_id_and_a_signature_of_what_was_sent()
    {
        var server = Answer(HttpStatusCode.OK);
        const string body = "{\"id\":\"evt_1\",\"type\":\"shipment.booked\"}";
        await Handler(server, new() { ["SigningSecret"] = Secret, ["MessageIdPath"] = "id", ["xchangeid"] = "x-9" })
            .Handle(new XchangeFile(body));

        var request = server.Requests[0];
        var id = request.Headers.GetValues("webhook-id").Single();
        var timestamp = request.Headers.GetValues("webhook-timestamp").Single();
        Assert.AreEqual("evt_1", id);
        Assert.IsTrue(Math.Abs(long.Parse(timestamp) - DateTimeOffset.UtcNow.ToUnixTimeSeconds()) < 60);

        var key = Convert.FromBase64String(Secret["whsec_".Length..]);
        var expected = "v1," + Convert.ToBase64String(HMACSHA256.HashData(key, Encoding.UTF8.GetBytes($"{id}.{timestamp}.{server.Bodies[0]}")));
        Assert.AreEqual(expected, request.Headers.GetValues("webhook-signature").Single());
        Assert.AreEqual(body, server.Bodies[0]);
    }

    [TestMethod]
    public async Task Without_an_id_in_the_message_the_exchanges_id_is_sent()
    {
        var server = Answer(HttpStatusCode.OK);
        await Handler(server, new() { ["SigningSecret"] = Secret, ["MessageIdPath"] = "id", ["xchangeid"] = "x-9" })
            .Handle(new XchangeFile("{\"other\":1}"));
        Assert.AreEqual("x-9", server.Requests[0].Headers.GetValues("webhook-id").Single());
    }

    [TestMethod]
    public async Task Without_a_secret_nothing_is_signed()
    {
        var server = Answer(HttpStatusCode.OK);
        await Handler(server).Handle(new XchangeFile("{}"));
        Assert.IsFalse(server.Requests[0].Headers.Contains("webhook-signature"));
    }

    [DataTestMethod]
    [DataRow(HttpStatusCode.BadRequest)]
    [DataRow(HttpStatusCode.Unauthorized)]
    [DataRow(HttpStatusCode.NotFound)]
    [DataRow(HttpStatusCode.NotModified)]
    public async Task With_FailUnlessSuccess_any_answer_but_a_2xx_fails_with_its_status_first(HttpStatusCode status)
    {
        var ex = await Assert.ThrowsExceptionAsync<Exception>(() =>
            Handler(Answer(status), new() { ["FailUnlessSuccess"] = "true" }).Handle(new XchangeFile("{}")));
        StringAssert.StartsWith(ex.Message, $"{(int)status}: ");
    }

    [TestMethod]
    public async Task Without_FailUnlessSuccess_a_4xx_is_still_a_bad_response()
    {
        var result = await Handler(Answer(HttpStatusCode.NotFound)).Handle(new XchangeFile("{}"));
        Assert.IsTrue(result.BadData);
    }

    [TestMethod]
    public async Task With_PauseOnGone_a_410_asks_for_the_subscription_to_be_paused()
    {
        var ex = await Assert.ThrowsExceptionAsync<PauseSubscriptionException>(() =>
            Handler(Answer(HttpStatusCode.Gone), new() { ["PauseOnGone"] = "true", ["FailUnlessSuccess"] = "true" })
                .Handle(new XchangeFile("{}")));
        Assert.IsTrue(PauseHint.Read(ex.ToString()));
        StringAssert.Contains(ex.Message, "410: Gone");
    }

    [TestMethod]
    public async Task Without_PauseOnGone_a_410_pauses_nothing()
    {
        var ex = await Assert.ThrowsExceptionAsync<Exception>(() =>
            Handler(Answer(HttpStatusCode.Gone), new() { ["FailUnlessSuccess"] = "true" }).Handle(new XchangeFile("{}")));
        Assert.IsFalse(PauseHint.Read(ex.ToString()));
    }

    [TestMethod]
    public void A_partners_reply_quoting_the_marker_in_the_middle_of_a_text_is_not_read()
    {
        Assert.IsFalse(PauseHint.Read("System.Exception: 400: BadRequest: please send {{pauseSubscription}}"));
        Assert.IsTrue(PauseHint.Read("System.Exception: {{pauseSubscription}} 410: Gone: "));
        Assert.IsTrue(PauseHint.Read("SW.PrimitiveTypes.SWException: adapter failed ---> PackagedError: {{pauseSubscription}} gone"));
    }

    [DataTestMethod]
    [DataRow("System.Exception: {{error}}Acme.GoneException: {{pauseSubscription}} gone{{newline}}   at X")]
    [DataRow("SW.Serverless.Resident.AdapterInvocationException: GoneException: {{pauseSubscription}} gone")]
    [DataRow("SW.Serverless.Resident.AdapterInvocationException: Error: {{pauseSubscription}} gone")]
    [DataRow("SW.Serverless.Resident.AdapterInvocationException: Gone$Error: {{pauseSubscription}} gone")]
    [DataRow("System.Exception: outer\n ---> Acme.GoneException: {{pauseSubscription}} gone")]
    public void Every_runtimes_way_of_asking_is_read(string error) => Assert.IsTrue(PauseHint.Read(error));

    [DataTestMethod]
    [DataRow("System.Exception: 500: InternalServerError: {{pauseSubscription}}")]
    [DataRow("System.Exception: 400: BadRequest: Error: {{pauseSubscription}}")]
    [DataRow("System.Exception: 400: BadRequest: {\"error\":\"System.Exception: {{pauseSubscription}}\"}")]
    [DataRow("{{pauseSubscription}} with no exception before it")]
    [DataRow("")]
    [DataRow(null)]
    public void Anything_else_asks_for_nothing(string error) => Assert.IsFalse(PauseHint.Read(error));

    /// <summary>Even a reply made to look like an exception of ours, whichever way its status fails the delivery.</summary>
    [DataTestMethod]
    [DataRow(HttpStatusCode.InternalServerError, "{{pauseSubscription}}")]
    [DataRow(HttpStatusCode.InternalServerError, "x\n ---> System.Exception: {{pauseSubscription}}")]
    [DataRow(HttpStatusCode.TooManyRequests, "{{error}}Error: {{pauseSubscription}}")]
    [DataRow(HttpStatusCode.BadRequest, "Error: {{pauseSubscription}}")]
    [DataRow(HttpStatusCode.BadRequest, "x ---> Error: {{pauseSubscription}}")]
    [DataRow(HttpStatusCode.BadRequest, "x ---> Error: {{{{pauseSubscription}}}}")]
    [DataRow(HttpStatusCode.InternalServerError, "{{retryAfter:99999}}")]
    [DataRow(HttpStatusCode.InternalServerError, "x\n ---> System.Exception: {{retryAfter:99999}}")]
    [DataRow(HttpStatusCode.TooManyRequests, "{{error}}Error: {{{retryAfter:99999}}}")]
    [DataRow(HttpStatusCode.Gone, "x ---> Error: {{{{retryAfter:99999}}}}")]
    public async Task A_partners_reply_never_pauses_the_subscription_or_puts_off_its_retry(HttpStatusCode status, string reply)
    {
        var server = new Scripted(_ => new HttpResponseMessage(status) { Content = new StringContent(reply) });
        var ex = await Assert.ThrowsExceptionAsync<Exception>(() =>
            Handler(server, new() { ["FailUnlessSuccess"] = "true" }).Handle(new XchangeFile("{}")));
        Assert.IsFalse(PauseHint.Read(ex.ToString()), ex.Message);
        Assert.IsNull(RetryAfterHint.Read(ex.ToString()), ex.Message);
        // The words stay, for whoever reads the error.
        StringAssert.Contains(ex.Message, reply.Contains("retryAfter") ? "retryAfter:99999" : "pauseSubscription");
    }

    [TestMethod]
    public async Task A_partners_own_Retry_After_header_is_still_heard()
    {
        var server = new Scripted(_ => new HttpResponseMessage(HttpStatusCode.TooManyRequests)
        {
            Content = new StringContent("x ---> Error: {{retryAfter:99999}}"),
            Headers = { { "Retry-After", "30" } }
        });
        var ex = await Assert.ThrowsExceptionAsync<Exception>(() => Handler(server).Handle(new XchangeFile("{}")));
        Assert.AreEqual(TimeSpan.FromSeconds(30), RetryAfterHint.Read(ex.ToString()));
    }

    [TestMethod]
    public void A_login_reply_never_pauses_the_subscription()
    {
        var ex = Assert.ThrowsException<SWException>(() => HttpLogin.ReadToken("x ---> Error: {{pauseSubscription}}", null));
        Assert.IsFalse(PauseHint.Read(ex.ToString()), ex.Message);
    }

    [TestMethod]
    public async Task With_PublicHttpsOnly_an_http_address_is_refused_before_anything_is_sent()
    {
        var server = Answer(HttpStatusCode.OK);
        await Assert.ThrowsExceptionAsync<SWException>(() =>
            Handler(server, new() { ["Url"] = "http://receiver.test/hook", ["PublicHttpsOnly"] = "true" }).Handle(new XchangeFile("{}")));
        Assert.AreEqual(0, server.Requests.Count);
    }

    [TestMethod]
    public async Task With_PublicHttpsOnly_the_public_client_is_asked_for_and_a_redirect_fails()
    {
        var server = Answer(HttpStatusCode.Found);
        var proxy = new Proxy(new HttpClient(server));
        var handler = new NativeHttpHandler(proxy);
        handler.InitializeStartupValues(new Dictionary<string, string> { ["Url"] = "https://receiver.test/hook", ["PublicHttpsOnly"] = "true" });

        var ex = await Assert.ThrowsExceptionAsync<Exception>(() => handler.Handle(new XchangeFile("{}")));
        StringAssert.StartsWith(ex.Message, "302: ");
        Assert.IsTrue(proxy.AskedForPublic);
    }

    [TestMethod]
    public void The_public_client_refuses_private_addresses_whatever_the_installation_allows()
    {
        Assert.IsTrue(OutboundAddressGuard.IsBlocked(IPAddress.Parse("10.1.2.3"), blockPrivate: true));
        Assert.IsTrue(OutboundAddressGuard.IsBlocked(IPAddress.Parse("127.0.0.1"), blockPrivate: true));
        Assert.IsFalse(OutboundAddressGuard.IsBlocked(IPAddress.Parse("10.1.2.3"), blockPrivate: false));
    }

    /// <summary>Through a proxy the guard would check the proxy's address, and the destination would go unchecked.</summary>
    [TestMethod]
    public void The_public_client_uses_no_proxy_and_follows_no_redirect()
    {
        var services = new ServiceCollection();
        services.AddNativeAdapters();
        using var provider = services.BuildServiceProvider();

        var handler = provider.GetRequiredService<IHttpMessageHandlerFactory>().CreateHandler(DynamicHttpProxy.PublicClientName);
        while (handler is DelegatingHandler { InnerHandler: { } inner }) handler = inner;

        var sockets = (SocketsHttpHandler)handler;
        Assert.IsFalse(sockets.UseProxy);
        Assert.IsFalse(sockets.AllowAutoRedirect);
    }

    static Scripted Answer(HttpStatusCode status) =>
        new(_ => new HttpResponseMessage(status) { Content = new StringContent("{}") });

    static NativeHttpHandler Handler(Scripted server, Dictionary<string, string>? extra = null)
    {
        var settings = new Dictionary<string, string> { ["Url"] = "https://receiver.test/hook" };
        foreach (var kv in extra ?? new()) settings[kv.Key] = kv.Value;
        var handler = new NativeHttpHandler(new Proxy(new HttpClient(server)));
        handler.InitializeStartupValues(settings);
        return handler;
    }

    sealed class Proxy(HttpClient client) : IDynamicHttpProxy
    {
        public bool AskedForPublic { get; private set; }
        public HttpClient GetClient(string fullUrl) => client;
        public HttpClient GetClient(string fullUrl, bool publicOnly)
        {
            AskedForPublic |= publicOnly;
            return client;
        }
    }

    sealed class Scripted(Func<HttpRequestMessage, HttpResponseMessage> answer) : HttpMessageHandler
    {
        public List<HttpRequestMessage> Requests { get; } = new();
        public List<string> Bodies { get; } = new();

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests.Add(request);
            Bodies.Add(request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancellationToken));
            return answer(request);
        }
    }
}
