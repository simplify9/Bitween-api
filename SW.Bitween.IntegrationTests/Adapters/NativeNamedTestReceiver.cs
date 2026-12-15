using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Threading.Tasks;
using SW.Bitween.NativeAdapters;
using SW.PrimitiveTypes;

namespace SW.Bitween.IntegrationTests.Adapters;

/// <summary>Three named files, as an SFTP folder would list them; remembers which were deleted.</summary>
public class NativeNamedTestReceiver : INativeInfolinkReceiver
{
    public static readonly ConcurrentDictionary<string, byte> Deleted = new();

    public string Name => nameof(NativeNamedTestReceiver);
    public Type StartupValuesType => typeof(object);

    public void InitializeStartupValues(IDictionary<string, string> settings) { }

    public Task Initialize() => Task.CompletedTask;

    public Task<IEnumerable<string>> ListFiles() =>
        Task.FromResult<IEnumerable<string>>(new[] { "shipments_0613.json", "returns_0613.json", "invoice_0613.json" });

    public Task<XchangeFile> GetFile(string fileId) =>
        Task.FromResult(new XchangeFile($"{{\"file\":\"{fileId}\"}}", fileId));

    public Task DeleteFile(string fileId)
    {
        Deleted[fileId] = 0;
        return Task.CompletedTask;
    }

    public Task Finalize() => Task.CompletedTask;
}
