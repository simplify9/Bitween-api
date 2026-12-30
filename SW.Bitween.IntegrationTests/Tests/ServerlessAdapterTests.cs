using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Text;
using System.Threading.Tasks;
using Microsoft.Extensions.DependencyInjection;
using SW.Bitween.IntegrationTests.Fixtures;
using SW.PrimitiveTypes;
using SW.Serverless;
using Xunit;

namespace SW.Bitween.IntegrationTests.Tests;

[Collection("Bitween")]
public class ServerlessAdapterTests(BitweenFixture fixture)
{
    [Fact]
    public async Task SampleHandler_echo_returns_input_unchanged()
    {
        await using var scope = fixture.CreateScope();
        var serverless = scope.ServiceProvider.GetRequiredService<IServerlessService>();

        var correlationId = Guid.NewGuid().ToString();
        await serverless.StartAsync("sw.bitween.samplehandler", correlationId,
            new Dictionary<string, string> { ["ContentType"] = "text/plain" });

        var input = new XchangeFile("hello from integration test");
        var result = await serverless.InvokeAsync<XchangeFile>("Handle", input);

        Assert.NotNull(result);
        Assert.Equal(input.Data, result.Data);
    }

    [Fact]
    public async Task ConfigurableAdapter_with_output_data_overrides_response()
    {
        await using var scope = fixture.CreateScope();
        var serverless = scope.ServiceProvider.GetRequiredService<IServerlessService>();

        var correlationId = Guid.NewGuid().ToString();
        await serverless.StartAsync("sw.bitween.sampleconfigurableadapter", correlationId,
            new Dictionary<string, string> { ["OutputData"] = "overridden output" });

        var result = await serverless.InvokeAsync<XchangeFile>("Handle", new XchangeFile("{}"));

        Assert.NotNull(result);
        Assert.Equal("overridden output", result.Data);
    }

    [Fact]
    public async Task ConfigurableAdapter_simulate_error_throws_on_invoke()
    {
        await using var scope = fixture.CreateScope();
        var serverless = scope.ServiceProvider.GetRequiredService<IServerlessService>();

        var correlationId = Guid.NewGuid().ToString();
        await serverless.StartAsync("sw.bitween.sampleconfigurableadapter", correlationId,
            new Dictionary<string, string>
            {
                ["SimulateError"] = "true",
                ["ErrorMessage"] = "test failure from adapter"
            });

        await Assert.ThrowsAnyAsync<Exception>(() =>
            serverless.InvokeAsync<XchangeFile>("Handle", new XchangeFile("{}")));
    }

    [Fact]
    public async Task ConfigurableAdapter_delay_completes_within_tolerance()
    {
        await using var scope = fixture.CreateScope();
        var serverless = scope.ServiceProvider.GetRequiredService<IServerlessService>();

        var correlationId = Guid.NewGuid().ToString();
        await serverless.StartAsync("sw.bitween.sampleconfigurableadapter", correlationId,
            new Dictionary<string, string> { ["DelayMs"] = "300" });

        var sw = Stopwatch.StartNew();
        var result = await serverless.InvokeAsync<XchangeFile>("Handle", new XchangeFile("{}"));
        sw.Stop();

        Assert.NotNull(result);
        Assert.True(sw.ElapsedMilliseconds >= 300,
            $"Expected at least 300ms delay, actual: {sw.ElapsedMilliseconds}ms");
    }

    [Fact]
    public async Task A_package_that_is_not_the_one_its_metadata_describes_is_not_run()
    {
        await using var scope = fixture.CreateScope();
        var cloudFiles = scope.ServiceProvider.GetRequiredService<ICloudFilesService>();
        var serverless = scope.ServiceProvider.GetRequiredService<IServerlessService>();
        var id = "sw.bitween.swapped" + Guid.NewGuid().ToString("N")[..8];

        // The digest recorded when a package was published, and other bytes now under its key:
        // what replacing the object in the bucket leaves behind.
        await Fixtures.AdapterInstaller.InstallAsync(cloudFiles, "SW.Bitween.SampleHandler", id, "SW.Bitween.SampleHandler.dll",
            new Dictionary<string, string> { ["Sha256"] = new string('a', 64) });

        var refused = await Assert.ThrowsAnyAsync<Exception>(async () =>
        {
            await serverless.StartAsync(id, Guid.NewGuid().ToString(), new Dictionary<string, string> { ["ContentType"] = "text/plain" });
            await serverless.InvokeAsync<XchangeFile>("Handle", new XchangeFile("never handled"));
        });
        Assert.Contains("is not the one its metadata describes", refused.ToString());

        // And a digest that isn't one is refused too, rather than read as "no digest to check".
        var unreadable = id + "x";
        await Fixtures.AdapterInstaller.InstallAsync(cloudFiles, "SW.Bitween.SampleHandler", unreadable, "SW.Bitween.SampleHandler.dll",
            new Dictionary<string, string> { ["Sha256"] = "none" });
        var alsoRefused = await Assert.ThrowsAnyAsync<Exception>(async () =>
        {
            await serverless.StartAsync(unreadable, Guid.NewGuid().ToString(), new Dictionary<string, string> { ["ContentType"] = "text/plain" });
            await serverless.InvokeAsync<XchangeFile>("Handle", new XchangeFile("never handled"));
        });
        Assert.Contains("not a SHA-256 digest", alsoRefused.ToString());
    }
}
