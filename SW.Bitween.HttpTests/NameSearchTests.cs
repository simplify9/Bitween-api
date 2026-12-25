using System;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Json;
using System.Threading.Tasks;
using Xunit;

namespace SW.Bitween.HttpTests;

/// <summary>Searching a list by name ignores case, on every list with a search box.</summary>
[Collection("Http")]
public class NameSearchTests(HttpFixture fixture)
{
    [Theory]
    [InlineData("/api/partners")]
    [InlineData("/api/documents")]
    [InlineData("/api/apigateways")]
    [InlineData("/api/globaladaptervaluessets")]
    public async Task A_name_is_found_whatever_its_case(string path)
    {
        var admin = await fixture.AdminAsync();
        var tag = Guid.NewGuid().ToString("N")[..12];
        var name = $"Cedar Shop Search {tag}";
        await Api.Json(await admin.PostAsJsonAsync(path, new
        {
            id = path.Contains("global") ? tag : null, name, urlName = $"s{tag}", documentFormat = "Json", values = new { }
        }));

        async Task<string[]> FoundAsync(string text) =>
            (await Api.Json(await admin.GetAsync($"{path}?filter=Name:4:{Uri.EscapeDataString(text)}&page=0&size=10")))
            ["result"]!.AsArray().Select(r => (string)r!["name"]!).ToArray();

        Assert.Equal([name], await FoundAsync($"cEDAR sHOP search {tag.ToUpper()}"));
        Assert.Equal([name], await FoundAsync(name));
        Assert.Empty(await FoundAsync($"{tag} nothing"));
    }
}
