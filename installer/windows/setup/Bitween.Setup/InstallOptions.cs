using System;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using WixToolset.BootstrapperApplicationApi;

namespace Bitween.Setup
{
    /// <summary>
    /// What to tell Install-Bitween.ps1, from the window or, for a silent install, from the command
    /// line: <c>Bitween-Setup.exe /quiet DATABASE=InstallPostgreSql PORT=8081</c>. Secrets go to the
    /// script in its environment, not its command line, which other programs can read.
    /// </summary>
    public sealed class InstallOptions
    {
        /// <summary>Auto, SqlServer, PostgreSql, MySql, InstallPostgreSql or ConnectionString.</summary>
        public string Database = "Auto";
        public string DatabaseType;
        public string ConnectionString;
        public string DatabaseAdminPassword;
        public string AdminPassword;
        public int? Port;
        public string DataDir;
        public bool SkipBackup;
        public bool RemoveData;

        public List<string> InstallArguments(string package)
        {
            var args = new List<string> { "-Package", package, "-ForSetupApp", "-Database", Database };
            if (!string.IsNullOrEmpty(DatabaseType)) args.AddRange(new[] { "-DatabaseType", DatabaseType });
            if (Port.HasValue) args.AddRange(new[] { "-Port", Port.Value.ToString() });
            if (!string.IsNullOrEmpty(DataDir)) args.AddRange(new[] { "-DataDir", DataDir });
            if (SkipBackup) args.Add("-SkipBackup");
            return args;
        }

        public List<string> DatabaseArguments()
        {
            var args = new List<string> { "-CheckDatabase", "-Database", Database };
            if (!string.IsNullOrEmpty(DatabaseType)) args.AddRange(new[] { "-DatabaseType", DatabaseType });
            return args;
        }

        public List<string> UninstallArguments()
        {
            var args = new List<string> { "-Force" };
            if (RemoveData) args.Add("-RemoveData");
            return args;
        }

        public Dictionary<string, string> Environment()
        {
            var env = new Dictionary<string, string>();
            if (!string.IsNullOrEmpty(AdminPassword)) env["BITWEEN_ADMIN_PASSWORD"] = AdminPassword;
            if (!string.IsNullOrEmpty(DatabaseAdminPassword)) env["BITWEEN_DATABASE_ADMIN_PASSWORD"] = DatabaseAdminPassword;
            if (!string.IsNullOrEmpty(ConnectionString)) env["BITWEEN_CONNECTION_STRING"] = ConnectionString;
            return env;
        }

        /// <summary>NAME=value pairs from the bundle's command line, for a silent install.</summary>
        public static InstallOptions FromCommandLine(string commandLine)
        {
            var options = new InstallOptions();
            // Windows' own splitting first, so "DATADIR=C:\Bitween Data" and DATADIR="C:\Bitween Data"
            // are the same; then each NAME=value at its first '='.
            foreach (var argument in BootstrapperCommand.ParseCommandLineToArgs(commandLine ?? ""))
            {
                var equals = argument.IndexOf('=');
                if (equals <= 0) continue;
                var value = argument.Substring(equals + 1);
                switch (argument.Substring(0, equals).ToUpperInvariant())
                {
                    case "DATABASE": options.Database = value; break;
                    case "DATABASETYPE": options.DatabaseType = value; break;
                    case "CONNECTIONSTRING": options.ConnectionString = value; break;
                    case "DATABASEADMINPASSWORD": options.DatabaseAdminPassword = value; break;
                    case "ADMINPASSWORD": options.AdminPassword = value; break;
                    case "PORT": if (int.TryParse(value, out var port)) options.Port = port; break;
                    case "DATADIR": options.DataDir = value; break;
                    case "SKIPBACKUP": options.SkipBackup = value == "1" || value.Equals("yes", StringComparison.OrdinalIgnoreCase); break;
                    case "REMOVEDATA": options.RemoveData = value == "1" || value.Equals("yes", StringComparison.OrdinalIgnoreCase); break;
                }
            }
            return options;
        }

        /// <summary>A password Bitween's policy takes: 16 random characters, then one of each kind.</summary>
        public static string NewPassword()
        {
            const string alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
            var bytes = new byte[16];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
            var text = new StringBuilder();
            foreach (var b in bytes) text.Append(alphabet[b % alphabet.Length]);
            return text + "!a7Q";
        }

        /// <summary>SeededAdministrator.PublishedPassword: in a public repository, so Bitween refuses it.</summary>
        private const string PublishedPassword = "Mtm@dmin!2";

        /// <summary>Why Bitween would refuse this password, or null. The same rules as its own.</summary>
        public static string PasswordProblem(string password)
        {
            if (string.IsNullOrEmpty(password) || password.Length < 8) return "The password needs at least 8 characters.";
            if (!Regex.IsMatch(password, "[A-Z]")) return "The password needs an uppercase letter.";
            if (!Regex.IsMatch(password, "[a-z]")) return "The password needs a lowercase letter.";
            if (!Regex.IsMatch(password, "[0-9]")) return "The password needs a number.";
            if (!Regex.IsMatch(password, "[^A-Za-z0-9]")) return "The password needs a symbol, such as ! or #.";
            if (password == PublishedPassword) return "That's Bitween's published sample password. Choose another.";
            return null;
        }
    }
}
