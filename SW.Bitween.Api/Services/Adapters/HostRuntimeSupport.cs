using System;
using SW.Serverless.Contract.Catalog;

namespace SW.Bitween.Services.Adapters;

/// <summary>
/// Which adapter runtimes this host supports at all, whatever is installed on it. Being able to start
/// an interpreter isn't enough: on Windows a Python or Node adapter starts, then can't reach the host.
/// </summary>
public static class HostRuntimeSupport
{
    /// <summary>The runtimes the About page and the node list report on, in that order.</summary>
    public static readonly string[] Reported =
        [AdapterManifest.DotnetRuntime, AdapterManifest.PythonRuntime, AdapterManifest.NodeRuntime];

    /// <summary>
    /// Why adapters on <paramref name="runtime"/> can't run on this host, or null when they can as
    /// long as the runtime is installed.
    /// </summary>
    public static string UnsupportedReason(string runtime) => UnsupportedReason(runtime, OperatingSystem.IsWindows());

    internal static string UnsupportedReason(string runtime, bool windows)
    {
        if (!windows) return null;
        // Their SDKs reach the host over a Unix domain socket; on Windows the host listens on a
        // named pipe, which they can't use, so they stop as they start.
        if (string.Equals(runtime, AdapterManifest.PythonRuntime, StringComparison.OrdinalIgnoreCase))
            return "Python adapters don't run on a Windows server: they connect to Bitween over a Unix domain socket.";
        if (string.Equals(runtime, AdapterManifest.NodeRuntime, StringComparison.OrdinalIgnoreCase))
            return "Node.js adapters don't run on a Windows server: they connect to Bitween over a Unix domain socket.";
        return null;
    }

    /// <summary>What a user should know about <paramref name="runtime"/> on this host even when it is supported.</summary>
    public static string Note(string runtime) => Note(runtime, OperatingSystem.IsWindows());

    internal static string Note(string runtime, bool windows) =>
        windows && string.Equals(runtime, AdapterManifest.DotnetRuntime, StringComparison.OrdinalIgnoreCase)
            // The container carries the .NET 6 and 8 runtimes for older adapters; a Windows server is
            // set up with .NET 10 alone, and an adapter only runs on the version it was built for.
            ? "On a Windows server only adapters built for .NET 10 are supported. Rebuild older adapters for .NET 10."
            : null;
}
