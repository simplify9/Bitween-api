using System;
using System.Diagnostics;
using Microsoft.Extensions.Hosting.WindowsServices;

namespace SW.Bitween.Web
{
    /// <summary>What changes when Bitween runs as a Windows service rather than in a container.</summary>
    public static class WindowsHost
    {
        /// <summary>
        /// Whether this process was started by the Windows service manager. Its working directory
        /// is then C:\Windows\System32 and nothing it writes to the console is seen.
        /// </summary>
        public static bool IsService { get; } = WindowsServiceHelpers.IsWindowsService();

        /// <summary>
        /// Writes a message the service would otherwise lose: before the host is built there is no
        /// logger, and a service's console goes nowhere. Under the source any .NET application may
        /// write to without registering one of its own.
        /// </summary>
        public static void ReportToEventLog(string message)
        {
            if (!IsService || !OperatingSystem.IsWindows()) return;
            try
            {
                EventLog.WriteEntry(".NET Runtime", "Bitween: " + message, EventLogEntryType.Error, 1000);
            }
            catch (Exception)
            {
                // Nowhere else to report it.
            }
        }
    }
}
