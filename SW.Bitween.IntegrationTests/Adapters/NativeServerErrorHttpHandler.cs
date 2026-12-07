using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using SW.Bitween.NativeAdapters;
using SW.PrimitiveTypes;

namespace SW.Bitween.IntegrationTests.Adapters;

/// <summary>
/// The built-in HTTP handler, unchanged, on a client whose destination answers 500 with its own JSON
/// error, in memory. For what a sync gateway call is told about a delivery that failed.
/// </summary>
public class NativeServerErrorHttpHandler : INativeInfolinkHandler
{
    /// <summary>What the destination answers, which a gateway sharing the error passes on.</summary>
    public const string ErrorBody = "{\"message\":\"Customer not found\"}";

    private readonly NativeHttpHandler inner = new(new Proxy());

    public string Name => nameof(NativeServerErrorHttpHandler);
    public Type StartupValuesType => inner.StartupValuesType;

    public void InitializeStartupValues(IDictionary<string, string> settings) => inner.InitializeStartupValues(settings);

    public Task<XchangeFile> Handle(XchangeFile xchangeFile) => inner.Handle(xchangeFile);

    private sealed class Proxy : IDynamicHttpProxy
    {
        private static readonly HttpClient Client = new(new Answer());

        public HttpClient GetClient(string fullUrl) => Client;
    }

    private sealed class Answer : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.InternalServerError) { Content = new StringContent(ErrorBody) });
    }
}
