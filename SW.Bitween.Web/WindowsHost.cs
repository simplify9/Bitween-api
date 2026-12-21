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
        /// The Application event log source Bitween writes under: "Bitween" once the install has
        /// registered it, which only an administrator can do, and otherwise ".NET Runtime", the
        /// source any .NET application may write to without registering one of its own.
        /// </summary>
        public static string EventLogSource { get; } = FindEventLogSource();

        private static string FindEventLogSource()
        {
            if (!IsService || !OperatingSystem.IsWindows()) return null;
            try
            {
                if (EventLog.SourceExists("Bitween")) return "Bitween";
            }
            catch (Exception)
            {
                // Looking may need rights the service account lacks; then it can't be found.
            }
            return ".NET Runtime";
        }

        /// <summary>
        /// Writes a message the service would otherwise lose: before the host is built there is no
        /// logger, and a service's console goes nowhere.
        /// </summary>
        public static void ReportToEventLog(string message)
        {
            if (!IsService || !OperatingSystem.IsWindows()) return;
            try
            {
                EventLog.WriteEntry(EventLogSource, "Bitween: " + message, EventLogEntryType.Error, 1000);
            }
            catch (Exception)
            {
                // Nowhere else to report it.
            }
        }
    }
}
