using System;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Newtonsoft.Json.Linq;
using SW.Bitween.Controllers;
using SW.Bitween.Model;

namespace SW.Bitween.UnitTests;

/// <summary>
/// What a sync gateway call is told when the delivery behind it failed: 400 for gateways that answer as
/// they always did, otherwise what Bitween will do next.
/// </summary>
[TestClass]
public class GatewayFailureAnswerTests
{
    static readonly DateTime Next = new(2026, 10, 12, 8, 20, 0, DateTimeKind.Utc);

    static JObject Body(GatewayFailureAnswers.Answer answer) => JObject.FromObject(answer.Body);

    const SyncErrorDetail Destination = SyncErrorDetail.DestinationAnswer;

    [TestMethod]
    public void A_legacy_gateway_answers_400_with_nothing_whatever_happened()
    {
        foreach (var retryOn in new DateTime?[] { null, Next })
        {
            var answer = GatewayFailureAnswers.For(GatewayFailureAnswer.Legacy, "x1", hasMapper: true, mapped: true, retryOn);
            Assert.AreEqual(400, answer.Status);
            Assert.IsNull(answer.Body);
        }
    }

    [TestMethod]
    public void A_failure_held_for_the_budget_is_accepted_as_held_with_no_attempt_time()
    {
        var answer = GatewayFailureAnswers.For(GatewayFailureAnswer.Accurate, "x1", hasMapper: true, mapped: true,
            SW.Bitween.Domain.DelayedRetry.HeldOn);
        Assert.AreEqual(202, answer.Status);
        Assert.AreEqual("held", (string)Body(answer)["status"]);
        Assert.IsNull(Body(answer)["nextAttemptOn"]);
    }

    [TestMethod]
    public void A_failure_Bitween_will_retry_is_accepted_so_the_caller_does_not_send_it_again()
    {
        var answer = GatewayFailureAnswers.For(GatewayFailureAnswer.Accurate, "x1", hasMapper: true, mapped: true, Next);
        Assert.AreEqual(202, answer.Status);
        Assert.AreEqual("x1", (string)Body(answer)["exchangeId"]);
        Assert.AreEqual("retrying", (string)Body(answer)["status"]);
        Assert.AreEqual(Next, (DateTime)Body(answer)["nextAttemptOn"]);
    }

    [TestMethod]
    public void A_delivery_that_failed_for_good_is_a_bad_gateway_and_a_message_that_could_not_be_mapped_is_unprocessable()
    {
        var delivery = GatewayFailureAnswers.For(GatewayFailureAnswer.Accurate, "x2", hasMapper: true, mapped: true, null);
        Assert.AreEqual(502, delivery.Status);
        Assert.AreEqual("failed", (string)Body(delivery)["status"]);

        // No mapper: what failed was the delivery.
        Assert.AreEqual(502, GatewayFailureAnswers.For(GatewayFailureAnswer.Accurate, "x3", hasMapper: false, mapped: false, null).Status);

        var mapping = GatewayFailureAnswers.For(GatewayFailureAnswer.Accurate, "x4", hasMapper: true, mapped: false, null);
        Assert.AreEqual(422, mapping.Status);
        StringAssert.Contains((string)Body(mapping)["error"], "couldn't be mapped");
    }

    [TestMethod]
    public void The_detail_is_left_out_unless_the_gateway_shares_it_and_then_rides_on_every_accurate_answer()
    {
        Assert.IsFalse(Body(GatewayFailureAnswers.For(GatewayFailureAnswer.Accurate, "x5", true, true, null)).ContainsKey("detail"));

        foreach (var retryOn in new DateTime?[] { null, Next, SW.Bitween.Domain.DelayedRetry.HeldOn })
        {
            var answer = GatewayFailureAnswers.For(GatewayFailureAnswer.Accurate, "x5", true, true, retryOn, "500: boom");
            Assert.AreEqual("500: boom", (string)Body(answer)["detail"]);
        }
        Assert.IsNull(GatewayFailureAnswers.For(GatewayFailureAnswer.Legacy, "x5", true, true, null, "500: boom").Body);
    }

    [TestMethod]
    public void The_detail_is_the_message_alone_without_the_type_inner_exceptions_or_stack_trace()
    {
        // What the native HTTP handler throws for a 5xx, as a result stores it (ex.ToString()).
        var http = "System.Exception: 500: InternalServerError: {\n  \"message\": \"Customer not found\"\n}\n"
                   + "   at SW.Bitween.NativeAdapters.NativeHttpHandler.Handle(String xchangeId) in /src/NativeHttpHandler.cs:line 192\n"
                   + "   at SW.Bitween.Services.XchangeService.Process()";
        Assert.AreEqual("500: InternalServerError: {\n  \"message\": \"Customer not found\"\n}", GatewayFailureAnswers.Detail(http, Destination));

        var refused = "System.Net.Http.HttpRequestException: Connection refused (orders.acme.example:443)\r\n"
                      + " ---> System.Net.Sockets.SocketException (61): Connection refused\r\n"
                      + "   at System.Net.Sockets.Socket.ThrowException()\r\n"
                      + "   --- End of inner exception stack trace ---\r\n"
                      + "   at System.Net.Http.HttpConnectionPool.ConnectAsync()";
        Assert.AreEqual("Connection refused (orders.acme.example:443)", GatewayFailureAnswers.Detail(refused, Destination));

        var timedOut = "System.TimeoutException: https://orders.acme.example did not answer within 30 seconds.\n   at A.B()";
        Assert.AreEqual("https://orders.acme.example did not answer within 30 seconds.", GatewayFailureAnswers.Detail(timedOut, Destination));

        Assert.IsNull(GatewayFailureAnswers.Detail(null, Destination));
        Assert.IsNull(GatewayFailureAnswers.Detail("System.Exception: \n   at A.B()", Destination));
    }

    /// <summary>
    /// Anything but what the destination said stays in Bitween. A mapping error names the rendered output,
    /// which carries the partner's and global values - passwords among them.
    /// </summary>
    [TestMethod]
    public void No_other_error_is_shared()
    {
        var mapping = "System.InvalidOperationException: Template produced invalid JSON: ',' is invalid\n\nRendered:\n"
                      + "{ \"user\": \"acme\", \"password\": \"s3cret\" ,, }\n   at SW.Bitween.NativeAdapters.ScribanJsonHelper.Render()";
        Assert.IsNull(GatewayFailureAnswers.Detail(mapping, Destination));
        Assert.IsNull(GatewayFailureAnswers.Detail("System.NullReferenceException: Object reference not set\n   at A.B()", Destination));
        Assert.IsNull(GatewayFailureAnswers.Detail("SW.Serverless.SomeAdapterException: connection string Server=db;Password=x", Destination));
        Assert.IsNull(GatewayFailureAnswers.Detail("Timeout: the partner took too long", Destination));
        // A login failure is the login server's, not the destination's answer.
        Assert.IsNull(GatewayFailureAnswers.Detail("System.Exception: Unauthorized\n   at A.B()", Destination));
    }

    /// <summary>What a mapping error stores: the rendered document, with the partner's and global values written in.</summary>
    const string MappingError =
        "System.InvalidOperationException: Template produced invalid JSON: ',' is invalid after a value.\n\nRendered:\n"
        + "{ \"user\": \"acme\", \"password\": \"s3cr\\\"et\", \"code\": \"A-77\" ,, }\n"
        + "   at SW.Bitween.NativeAdapters.ScribanJsonHelper.Render() in /src/ScribanJsonHelper.cs:line 45\n"
        + "   at SW.Bitween.Services.XchangeService.Map()";

    [TestMethod]
    public void Not_included_shares_nothing()
    {
        Assert.IsNull(GatewayFailureAnswers.Detail("System.Exception: 500: InternalServerError: {}", SyncErrorDetail.None));
        Assert.IsNull(GatewayFailureAnswers.Detail(MappingError, SyncErrorDetail.None));
    }

    [TestMethod]
    public void The_full_message_is_any_errors_message_with_the_secrets_masked_and_never_the_stack_trace()
    {
        // The secret as stored is s3cr"et; the rendered JSON holds it escaped, and that is masked too.
        var detail = GatewayFailureAnswers.Detail(MappingError, SyncErrorDetail.FullMessage, ["s3cr\"et", "ab"]);

        StringAssert.StartsWith(detail, "Template produced invalid JSON: ',' is invalid after a value.");
        StringAssert.Contains(detail, $"\"password\": \"{GatewayFailureAnswers.Masked}\"");
        // Not marked secret: shown, as the confirm on the page warns.
        StringAssert.Contains(detail, "\"code\": \"A-77\"");
        Assert.IsFalse(detail.Contains("s3cr"), detail);
        Assert.IsFalse(detail.Contains("   at "), detail);
        Assert.IsFalse(detail.Contains("InvalidOperationException"), detail);
    }

    [TestMethod]
    public void The_full_message_carries_inner_exceptions_messages_without_their_types()
    {
        var refused = "System.Net.Http.HttpRequestException: Connection refused (orders.acme.example:443)\r\n"
                      + " ---> System.Net.Sockets.SocketException (61): Connection refused\r\n"
                      + "   at System.Net.Sockets.Socket.ThrowException()\r\n"
                      + "   --- End of inner exception stack trace ---\r\n"
                      + "   at System.Net.Http.HttpConnectionPool.ConnectAsync()";

        Assert.AreEqual("Connection refused (orders.acme.example:443)\nConnection refused",
            GatewayFailureAnswers.Detail(refused, SyncErrorDetail.FullMessage));
    }

    [TestMethod]
    public void A_long_detail_is_cut_within_the_cap()
    {
        var detail = GatewayFailureAnswers.Detail("System.Exception: 500: InternalServerError: " + new string('x', 10_000), Destination);
        Assert.AreEqual(GatewayFailureAnswers.MaxDetailLength, detail.Length);
        Assert.IsTrue(detail.EndsWith("…"));
    }
}
