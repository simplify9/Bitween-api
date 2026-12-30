using System;
using System.Collections.Generic;
using System.Linq;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.Bitween.Services;
using SW.Bitween.Services.Connections;

namespace SW.Bitween.UnitTests;

/// <summary>The command makes the request the HTTP handler makes, and holds nobody's key.</summary>
[TestClass]
public class ExchangeCurlTests
{
    static CurlCommand Sent(string document, Dictionary<string, string> settings, params (string Name, string Value)[] secrets) =>
        ExchangeCurl.Sent(settings, document, "order.json",
            secrets.Select(s => new KeyValuePair<string, string>(s.Name, s.Value)).ToList());

    [TestMethod]
    public void A_json_delivery_with_its_address_filled_from_the_document()
    {
        var curl = Sent("""{"id":7,"note":"it's here"}""", new()
        {
            ["Url"] = "https://erp.example.com/orders/{{id}}?tag=a[1]", ["Verb"] = "put",
            ["Headers"] = "Accept:application/json,X-Tenant:acme-42"
        });
        Assert.AreEqual("""
            curl --request PUT 'https://erp.example.com/orders/7?tag=a[1]' \
              --globoff \
              --header 'Accept: application/json' \
              --header 'X-Tenant: YOUR_X_TENANT' \
              --header 'Content-Type: application/json; charset=utf-8' \
              --data-raw '{"id":7,"note":"it'\''s here"}'
            """.ReplaceLineEndings("\n"), curl.Command);
        Assert.AreEqual(0, curl.Notes.Count);
    }

    [TestMethod]
    [DataRow("ApiKey", "--header 'ApiKey: YOUR_API_KEY'")]
    [DataRow("Bearer", "--header 'Authorization: Bearer YOUR_TOKEN'")]
    [DataRow("Basic", "--user 'bob:YOUR_PASSWORD'")]
    [DataRow("Login", "--header 'X-Auth: YOUR_TOKEN'")]
    [DataRow("OAuth2", "--header 'Authorization: Bearer YOUR_TOKEN'")]
    public void No_way_of_signing_in_gives_its_secret_away(string auth, string expected)
    {
        var curl = Sent("{}", new()
        {
            ["Url"] = "https://user:s3cret-1@erp.example.com/in?api_key=s3cret-2&code=s3cret-3&page=2",
            ["AuthType"] = auth, ["ApiKey"] = "s3cret-4", ["LoginUsername"] = "bob", ["LoginPassword"] = "s3cret-5",
            ["ClientSecret"] = "s3cret-6", ["LoginUrl"] = "https://erp.example.com/login", ["LoginTokenHeader"] = "X-Auth: {{token}}",
            ["Headers"] = "X-Signature:s3cret-7"
        });
        StringAssert.Contains(curl.Command, expected);
        StringAssert.Contains(curl.Command, "'https://erp.example.com/in?api_key=YOUR_API_KEY&code=YOUR_CODE&page=2'");
        Assert.IsFalse((curl.Command + string.Concat(curl.Notes)).Contains("s3cret"), curl.Command);
    }

    [TestMethod]
    public void A_signed_delivery_says_its_signature_has_to_be_worked_out()
    {
        var curl = Sent("{}", new() { ["Url"] = "https://x.example", ["SigningSecret"] = "whsec_czNjcmV0" });
        StringAssert.Contains(curl.Command, "--header 'webhook-id: YOUR_WEBHOOK_ID' \\\n  " +
            "--header 'webhook-timestamp: YOUR_WEBHOOK_TIMESTAMP' \\\n  --header 'webhook-signature: YOUR_WEBHOOK_SIGNATURE'");
        StringAssert.Contains(curl.Notes.Single(), "Standard Webhooks");
        Assert.IsFalse((curl.Command + curl.Notes.Single()).Contains("czNjcmV0"));
    }

    [TestMethod]
    public void A_secret_value_filled_into_the_address_or_the_document_is_taken_out()
    {
        var curl = Sent("""<login><pass>hunter2-long</pass></login>""", new()
        {
            ["Url"] = "https://erp.example.com/hunter2/in/{{connections.shop.accessToken}}", ["ContentType"] = "text/xml"
        }, ("Path Key", "hunter2"), ("password", "hunter2-long"), ("flag", "in"));
        StringAssert.Contains(curl.Command, "https://erp.example.com/YOUR_PATH_KEY/in/YOUR_SHOP_ACCESSTOKEN");
        StringAssert.Contains(curl.Command, "<pass>YOUR_PASSWORD</pass>");
    }

    [TestMethod]
    public void A_connection_reference_the_partner_wrote_shows_as_the_text_that_was_sent()
    {
        var curl = Sent("{}", new()
        {
            ["Url"] = "https://erp.example.com/in",
            ["Headers"] = "User-Agent:" + ConnectionTokens.Literal("{{connections.shop.accessToken}}")
        });
        StringAssert.Contains(curl.Command, "--header 'User-Agent: {{connections.shop.accessToken}}'");
    }

    [TestMethod]
    public void Each_body_goes_as_the_handler_sends_it()
    {
        var form = Sent("""{"a b":"1&2","phone":"+962 79","off":"5%"}""", new() { ["Url"] = "https://x.example", ["ContentType"] = "application/x-www-form-urlencoded" });
        StringAssert.Contains(form.Command, "--data 'a+b=1%262' \\\n  --data 'phone=%2B962+79' \\\n  --data 'off=5%25'");

        var file = Sent("{}", new() { ["Url"] = "https://x.example", ["ContentType"] = "multipart/form-data" });
        StringAssert.Contains(file.Command, "--form 'file=@order.json'");
        StringAssert.Contains(file.Notes.Single(), "saved as order.json");

        var get = Sent("{}", new() { ["Url"] = "https://x.example", ["Verb"] = "get" });
        Assert.AreEqual("curl --request GET 'https://x.example/'", get.Command);

        var empty = Sent("", new() { ["Url"] = "https://x.example", ["DefaultRequest"] = "{\"all\":true}" });
        StringAssert.Contains(empty.Command, "--data-raw '{\"all\":true}'");

        var big = Sent(new string('x', ExchangeCurl.LongestInline + 1), new() { ["Url"] = "https://x.example" });
        StringAssert.Contains(big.Command, "--data-binary '@order.json'");
        Assert.IsTrue(big.Command.Length < 1000);
    }

    [TestMethod]
    [DataRow(GatewayAuthMethod.PartnerKey, null, "--header 'partnerkey: YOUR_PARTNER_KEY'")]
    [DataRow(GatewayAuthMethod.PartnerKey, "x-api-key", "--header 'x-api-key: YOUR_PARTNER_KEY'")]
    [DataRow(GatewayAuthMethod.Jwt, null, "--header 'Authorization: Bearer YOUR_TOKEN'")]
    [DataRow(GatewayAuthMethod.Signature, null, "--header 'X-Hub-Signature: YOUR_SIGNATURE'")]
    public void A_gateway_call_signs_in_the_way_the_gateway_asks(GatewayAuthMethod method, string keyHeader, string expected)
    {
        var gateway = new ApiGateway
        {
            UrlName = "logistics/orders", AuthMethod = method, PartnerKeyHeader = keyHeader, SignatureHeader = "X-Hub-Signature"
        };
        var curl = ExchangeCurl.Received(gateway, "https://bitween.example", "partnerkey", "<a/>", "application/xml", "in.xml");
        StringAssert.StartsWith(curl.Command, "curl --request POST 'https://bitween.example/api/gateway/logistics/orders/async'");
        StringAssert.Contains(curl.Command, expected);
        StringAssert.Contains(curl.Command, "--data-raw '<a/>'");
    }
}
