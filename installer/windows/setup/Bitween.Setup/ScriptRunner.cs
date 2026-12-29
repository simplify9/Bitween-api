using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace Bitween.Setup
{
    /// <summary>
    /// Runs the install scripts that sit beside this program, and hands back what they report:
    /// lines starting '##' are JSON records (step, done, note, fail, result), the rest is the log.
    /// </summary>
    public static class ScriptRunner
    {
        public const string InstallScript = "Install-Bitween.ps1";
        public const string UninstallScript = "Uninstall-Bitween.ps1";

        public static string PathOf(string script) => Path.Combine(AppDomain.CurrentDomain.BaseDirectory, script);

        public static Task<int> RunAsync(string script, IEnumerable<string> arguments, IDictionary<string, string> environment,
            Action<IDictionary<string, object>> onRecord, Action<string> onLine)
        {
            var powershell = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), @"WindowsPowerShell\v1.0\powershell.exe");
            var start = new ProcessStartInfo(powershell,
                "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File " + Quote(PathOf(script)) + " " +
                string.Join(" ", arguments.Select(Quote)))
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
                WorkingDirectory = AppDomain.CurrentDomain.BaseDirectory,
            };
            if (environment != null)
                foreach (var pair in environment)
                    start.EnvironmentVariables[pair.Key] = pair.Value;

            return Task.Run(() =>
            {
                using (var process = new Process { StartInfo = start })
                {
                    process.OutputDataReceived += (s, e) => Handle(e.Data, onRecord, onLine);
                    process.ErrorDataReceived += (s, e) => { if (e.Data != null) onLine?.Invoke(e.Data); };
                    process.Start();
                    process.BeginOutputReadLine();
                    process.BeginErrorReadLine();
                    // Without a timeout this also waits for the output to be read to the end.
                    process.WaitForExit();
                    return process.ExitCode;
                }
            });
        }

        /// <summary>What Install-Bitween.ps1 -Check reports about this server.</summary>
        public static Task<IDictionary<string, object>> CheckAsync() => ReportAsync(new[] { "-Check" }, null);

        /// <summary>Why Bitween can't use the chosen database, or null.</summary>
        public static async Task<string> DatabaseProblemAsync(InstallOptions options) =>
            (await ReportAsync(options.DatabaseArguments(), options.Environment())).Str("problem");

        private static async Task<IDictionary<string, object>> ReportAsync(IEnumerable<string> arguments, IDictionary<string, string> environment)
        {
            string report = null;
            var lines = new StringBuilder();
            var exit = await RunAsync(InstallScript, arguments, environment, null, line =>
            {
                if (line.TrimStart().StartsWith("{")) report = line;
                else lines.AppendLine(line);
            });
            if (exit != 0 || report == null)
                throw new InvalidOperationException("Checking this server failed:\n" + lines);
            return Json.Parse(report);
        }

        private static void Handle(string line, Action<IDictionary<string, object>> onRecord, Action<string> onLine)
        {
            if (line == null) return;
            if (line.StartsWith("##") && onRecord != null)
            {
                IDictionary<string, object> record = null;
                try { record = Json.Parse(line.Substring(2)); }
                catch (ArgumentException) { }
                if (record != null) { onRecord(record); return; }
            }
            onLine?.Invoke(line);
        }

        private static string Quote(string value)
        {
            if (value.Length > 0 && value.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) return value;
            // Windows' rules: backslashes count only before a quote, where each must be doubled, as
            // must those before the closing quote, or C:\Bitween Data\ swallows what follows.
            var quoted = new StringBuilder("\"");
            var backslashes = 0;
            foreach (var c in value)
            {
                if (c == '\\') { backslashes++; continue; }
                quoted.Append('\\', c == '"' ? backslashes * 2 + 1 : backslashes).Append(c);
                backslashes = 0;
            }
            return quoted.Append('\\', backslashes * 2).Append('"').ToString();
        }
    }

    /// <summary>Reads the scripts' JSON without shipping a JSON library.</summary>
    public static class Json
    {
        public static IDictionary<string, object> Parse(string text) =>
            new JavaScriptSerializer().DeserializeObject(text) as IDictionary<string, object>
            ?? throw new ArgumentException("Not a JSON object.");

        public static IDictionary<string, object> Obj(this IDictionary<string, object> json, string key) =>
            json != null && json.TryGetValue(key, out var value) ? value as IDictionary<string, object> : null;

        public static string Str(this IDictionary<string, object> json, string key) =>
            json != null && json.TryGetValue(key, out var value) && value != null ? Convert.ToString(value) : null;

        public static bool Bool(this IDictionary<string, object> json, string key) =>
            json != null && json.TryGetValue(key, out var value) && value is bool flag && flag;

        public static double? Num(this IDictionary<string, object> json, string key) =>
            json != null && json.TryGetValue(key, out var value) && value != null ? Convert.ToDouble(value) : (double?)null;
    }
}
