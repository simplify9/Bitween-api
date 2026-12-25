using System.Net;
using System.Net.Http.Json;
using System.Threading.Tasks;
using Xunit;

namespace SW.Bitween.HttpTests;

/// <summary>A name past its column's length is refused with the limit, not answered as a server error.</summary>
[Collection("Http")]
public class TooLongTextTests(HttpFixture fixture)
{
    [Theory]
    [InlineData("/api/documents", "Name can be at most 100 characters.")]
    [InlineData("/api/partners", "Name can be at most 200 characters.")]
    [InlineData("/api/globaladaptervaluessets", "200 characters")]
    public async Task A_name_too_long_is_refused_with_its_limit(string path, string expected)
    {
        var admin = await fixture.AdminAsync();
        var name = new string('x', 300);

        var answer = await admin.PostAsJsonAsync(path, new { id = path.Contains("global") ? name : null, name, documentFormat = "Json", values = new { } });

        Assert.Equal(HttpStatusCode.BadRequest, answer.StatusCode);
        Assert.Contains(expected, await answer.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task An_api_gateway_keeps_a_name()
    {
        var (admin, _, id, _, _) = await Api.GatewayAsync(fixture);
        var gateway = (await Api.Json(await admin.GetAsync($"/api/apigateways/{id}"))).AsObject();

        gateway["name"] = "";
        var answer = await admin.PostAsJsonAsync($"/api/apigateways/{id}", gateway);

        Assert.Equal(HttpStatusCode.BadRequest, answer.StatusCode);
    }
}
