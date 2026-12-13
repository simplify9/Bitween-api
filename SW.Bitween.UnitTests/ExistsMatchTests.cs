using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Newtonsoft.Json;
using SW.Bitween.Client;
using SW.Bitween.JsonConverters;
using SW.Bitween.Model;

namespace SW.Bitween.UnitTests;

/// <summary>
/// exists / not_exists: whether the message has a value at a path. Routing a Sage vendor to "create"
/// when it has no NOZZLEID yet needs the not_exists side.
/// </summary>
[TestClass]
public class ExistsMatchTests
{
    [DataTestMethod]
    [DataRow("""{"NOZZLEID":"412"}""", true)]
    [DataRow("""{"NOZZLEID":0}""", true)]
    [DataRow("""{"NOZZLEID":"  "}""", false)]
    [DataRow("""{"NOZZLEID":""}""", false)]
    [DataRow("""{"NOZZLEID":null}""", false)]
    [DataRow("""{"VENDNAME":"Acme"}""", false)]
    public void Exists_is_a_value_there_and_not_exists_the_opposite(string payload, bool hasValue)
    {
        var reader = new JsonExchangePayloadReader(payload);

        Assert.AreEqual(hasValue, new ExistsSpec("NOZZLEID").IsMatch(reader));
        Assert.AreEqual(!hasValue, new NotExistsSpec("NOZZLEID").IsMatch(reader));
    }

    [DataTestMethod]
    [DataRow("<vendor><id>412</id></vendor>", true)]
    [DataRow("<vendor><id> </id></vendor>", false)]
    [DataRow("<vendor><name>Acme</name></vendor>", false)]
    public void Xml_reads_the_same_way(string payload, bool hasValue)
    {
        var reader = new XmlExchangePayloadReader(payload);

        Assert.AreEqual(hasValue, new ExistsSpec("/vendor/id").IsMatch(reader));
        Assert.AreEqual(!hasValue, new NotExistsSpec("/vendor/id").IsMatch(reader));
    }

    [TestMethod]
    public void The_server_writes_and_reads_them_with_a_path_alone()
    {
        var serializer = new Newtonsoft.Json.JsonSerializer();
        serializer.Converters.Add(new PropertyMatchSpecificationJsonConverter());
        IPropertyMatchSpecification spec = new AndSpec(new NotExistsSpec("NOZZLEID"), new ExistsSpec("VENDNAME"));

        using var writer = new StringWriter();
        serializer.Serialize(writer, spec);
        var json = writer.ToString();

        Assert.AreEqual(
            """{"type":"and","left":{"type":"not_exists","path":"NOZZLEID"},"right":{"type":"exists","path":"VENDNAME"}}""",
            json);
        using var reader = new JsonTextReader(new StringReader(json));
        var back = serializer.Deserialize<IPropertyMatchSpecification>(reader);
        Assert.AreEqual(spec.ToString(), back?.ToString());
        Assert.IsInstanceOfType<NotExistsSpec>(((AndSpec)back!).Left);
    }

    [TestMethod]
    public void The_server_refuses_one_without_a_path()
    {
        var serializer = new Newtonsoft.Json.JsonSerializer();
        serializer.Converters.Add(new PropertyMatchSpecificationJsonConverter());

        using var reader = new JsonTextReader(new StringReader("""{"type":"exists"}"""));
        Assert.ThrowsException<JsonSerializationException>(() => serializer.Deserialize<IPropertyMatchSpecification>(reader));
    }

    sealed class Stub(Func<HttpRequestMessage, HttpResponseMessage> answer) : HttpMessageHandler
    {
        public List<string?> Bodies { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellation)
        {
            if (request.RequestUri!.AbsolutePath.EndsWith("api/accounts/servicetoken"))
                return Json("""{"jwt":"session","expiresIn":3600}""");
            Bodies.Add(request.Content == null ? null : await request.Content.ReadAsStringAsync(cancellation));
            return answer(request);
        }
    }

    static HttpResponseMessage Json(string body) =>
        new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    [TestMethod]
    public async Task The_client_sends_and_reads_them_as_the_api_does()
    {
        var stub = new Stub(request => request.Method == HttpMethod.Get
            ? Json("""
                   {"id":3,"name":"Vendors","routes":[{"id":5,"subscriptionId":9,"subscriptionName":"Create",
                    "matchExpression":{"type":"not_exists","path":"NOZZLEID"}}]}
                   """)
            : Json("5"));
        using var bitween = new BitweenClient(
            new HttpClient(stub) { BaseAddress = new Uri("https://bitween.example.com/") }, "bwt_test");

        await bitween.BusGateways.AddRouteAsync(3, new BusGatewayRouteCreate
        {
            SubscriptionId = 9,
            MatchExpression = new OrSpec(new NotExistsSpec("NOZZLEID"), new ExistsSpec("RESET")),
        });
        var gateway = await bitween.BusGateways.GetAsync(3);

        var sent = JsonDocument.Parse(stub.Bodies.First()!).RootElement.GetProperty("matchExpression");
        Assert.AreEqual(
            """{"type":"or","left":{"type":"not_exists","path":"NOZZLEID"},"right":{"type":"exists","path":"RESET"}}""",
            sent.GetRawText());
        var read = gateway!.Routes.Single().MatchExpression;
        Assert.IsInstanceOfType<NotExistsSpec>(read);
        Assert.AreEqual("NOZZLEID", ((NotExistsSpec)read!).Path);
    }
}
