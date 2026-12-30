using System;
using System.Linq;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using SW.Serverless.Runtimes;

namespace SW.Bitween.Services;

/// <summary>
/// What a custom adapter's process is given of this server's environment. An adapter gets its values
/// from Bitween through its startup values; the server's own environment holds the database
/// connection string, the token signing key and the storage and broker credentials, and none of
/// that is an adapter's to read.
/// </summary>
public static class AdapterIsolation
{
    public const string Inherit = "Inherit";
    public const string Minimal = "Minimal";

    /// <returns>The startup problem with <c>Bitween:AdapterEnvironment</c>, or null.</returns>
    public static string Problem(BitweenOptions options) =>
        IsMinimal(options) || IsInherit(options)
            ? null
            : $"Bitween:AdapterEnvironment is '{options.AdapterEnvironment}'. Set it (env: Bitween__AdapterEnvironment) to " +
              $"{Minimal}, which starts custom adapters without this server's environment, or {Inherit}, which gives them all of it.";

    public static bool IsMinimal(BitweenOptions options) =>
        string.Equals(options.AdapterEnvironment?.Trim(), Minimal, StringComparison.OrdinalIgnoreCase);

    static bool IsInherit(BitweenOptions options) =>
        string.IsNullOrWhiteSpace(options.AdapterEnvironment) ||
        string.Equals(options.AdapterEnvironment.Trim(), Inherit, StringComparison.OrdinalIgnoreCase);

    /// <summary>Applied to every adapter process the server starts, on both protocols.</summary>
    public static void Apply(BitweenOptions options, AdapterRuntimeOptions runtimes)
    {
        runtimes.Environment = IsMinimal(options) ? AdapterEnvironmentMode.Minimal : AdapterEnvironmentMode.Inherit;
        foreach (var name in (options.AdapterEnvironmentAllow ?? [])
                 .SelectMany(entry => (entry ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)))
            runtimes.EnvironmentAllow.Add(name);
    }

    /// <summary>Says so, at every start, while adapters are still given the server's whole environment.</summary>
    public static IHost WarnOfInheritedAdapterEnvironment(this IHost host)
    {
        if (!IsMinimal(host.Services.GetRequiredService<BitweenOptions>()))
            host.Services.GetRequiredService<ILoggerFactory>().CreateLogger(typeof(AdapterIsolation)).LogWarning(
                "Custom adapters are started with this server's whole environment, which includes its connection strings, " +
                "token signing key and storage credentials. Set Bitween:AdapterEnvironment (env: Bitween__AdapterEnvironment) " +
                "to Minimal to start them without it, and name any variable an adapter does read in Bitween:AdapterEnvironmentAllow.");
        return host;
    }
}
