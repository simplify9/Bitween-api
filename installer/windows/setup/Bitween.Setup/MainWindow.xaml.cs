using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Data.Common;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Shapes;
using WixToolset.BootstrapperApplicationApi;
using Forms = System.Windows.Forms;

namespace Bitween.Setup
{
    /// <summary>
    /// The setup window: one page at a time, the run's steps on the left. The pages follow the agreed
    /// mockups: Welcome, Server check, Database, Settings, Install; or Upgrade; or Remove.
    /// </summary>
    public partial class MainWindow : Window
    {
        private static readonly string[] InstallRail = { "Welcome", "Server check", "Database", "Settings", "Install" };
        private static readonly string[] UpgradeRail = { "Upgrade", "Install" };
        private static readonly string[] UninstallRail = { "Remove" };

        private readonly SetupApplication setup;
        private readonly InstallOptions options = new InstallOptions();
        private readonly Dictionary<string, StepRow> steps = new Dictionary<string, StepRow>();
        private IDictionary<string, object> report;
        private IDictionary<string, object> result;
        private string[] rail = InstallRail;
        private string currentStep;
        private string failure;
        private string logFile;
        private bool busy;
        private bool databaseShown;
        private bool settingsShown;

        /// <summary>What Setup tells Burn, and Windows, when the window closes.</summary>
        public int ExitCode { get; private set; } = SetupApplication.Cancelled;

        public MainWindow(SetupApplication setup)
        {
            this.setup = setup;
            InitializeComponent();
            VersionText.Text = "Version " + Short(setup.Version);
            NewVersionText.Text = Short(setup.Version);
            Closing += OnClosing;
            Loaded += async (s, e) => await StartAsync();
        }

        private bool Uninstalling => setup.Command.Action == LaunchAction.Uninstall;

        private async Task StartAsync()
        {
            SetRail(Uninstalling ? UninstallRail : InstallRail, 0);
            ShowPage(LoadingPage);
            SetFooter(null, Secondary("Cancel", (s, e) => Close()));
            try
            {
                var detect = setup.DetectAsync();
                report = await ScriptRunner.CheckAsync();
                await detect;
            }
            catch (Exception e)
            {
                ShowMessage("Setup can't look at this server", e.Message);
                return;
            }

            var installed = report.Obj("installed");
            if (Uninstalling) ShowUninstall(installed);
            else if (setup.NewerInstalled != null)
                ShowMessage("A newer Bitween is installed",
                    $"Bitween {setup.NewerInstalled} is already installed, newer than this Setup ({Short(setup.Version)}). " +
                    "To go back, remove it first in Settings › Apps, then run this Setup again.");
            else if (installed != null && installed.Bool("hasConfig")) ShowUpgrade(installed);
            else ShowWelcome();
        }

        #region Install

        private void ShowWelcome()
        {
            SetRail(InstallRail, 0);
            ShowPage(WelcomePage);
            SetFooter(null, Secondary("Cancel", (s, e) => Close()), Primary("Next", (s, e) => ShowCheck()));
        }

        private void ShowCheck()
        {
            SetRail(InstallRail, 1);
            ShowPage(CheckPage);
            CheckRows.Children.Clear();
            var problems = new List<string>();

            var supported = report.Bool("supported");
            AddCheckRow("Windows", report.Str("windows"), supported ? "Ready" : "Not supported", supported ? Badge.Ok : Badge.Bad,
                "Bitween runs on Windows Server 2019 or Windows 10 1809, or newer, 64-bit");
            if (!supported) problems.Add("Bitween needs Windows Server 2019 or Windows 10 1809, or newer, 64-bit.");

            var aspNet = report.Bool("aspNetCore");
            var rabbit = report.Obj("rabbitMq");
            var needsInternet = !aspNet || rabbit == null;
            var internet = report.Bool("internet");
            if (internet)
                AddCheckRow("Internet", "Can reach the downloads Setup may need", "Ready", Badge.Ok, "Setup downloads what's missing while it installs");
            else if (needsInternet)
            {
                AddCheckRow("Internet", "Can't reach github.com or Microsoft's downloads", "No connection", Badge.Bad,
                    "Setup downloads what's missing while it installs");
                problems.Add("This server needs internet access while Setup installs what's missing.");
            }
            else
                AddCheckRow("Internet", "No connection, and nothing needs downloading", "Not needed", Badge.Info, "Everything Bitween needs is already here");

            AddCheckRow(".NET runtime", aspNet ? "ASP.NET Core 10 is installed" : "ASP.NET Core 10 is not installed",
                aspNet ? "Ready" : "Will install", aspNet ? Badge.Ok : Badge.Add,
                aspNet ? "Bitween runs on it" : "Setup downloads it from Microsoft and installs it");

            var downloads = report.Obj("downloads");
            AddCheckRow("Message queue", rabbit != null ? $"RabbitMQ {rabbit.Str("version")} found" : "RabbitMQ is not installed",
                rabbit != null ? "Will use" : "Will install", rabbit != null ? Badge.Ok : Badge.Add,
                rabbit != null ? "Setup adds a user and virtual host for Bitween; nothing else changes"
                               : $"Setup installs RabbitMQ {downloads.Str("rabbitMq")} and Erlang {downloads.Str("erlang")}, which it runs on");

            var sql = report.Obj("sqlServer");
            var pg = report.Obj("postgreSql");
            var mysql = report.Obj("mySql");
            var database = sql != null ? $"{sql.Str("name") ?? "SQL Server"} found ({sql.Str("server")})"
                : pg != null ? $"PostgreSQL {pg.Str("version")} found (port {pg.Str("port")})"
                : mysql != null ? $"MySQL found (port {mysql.Str("port")})"
                : "None on this server";
            AddCheckRow("Database", database, sql != null || pg != null || mysql != null ? "Found" : "Choose next",
                sql != null || pg != null || mysql != null ? Badge.Ok : Badge.Info, "You choose the database on the next screen");

            var port = report.Str("port");
            var owner = report.Str("portOwner");
            AddCheckRow("Port", port == "8080" ? "8080 is free" : $"8080 is used{(owner != null ? " by " + owner : "")}; Bitween will use {port}",
                port, port == "8080" ? Badge.Ok : Badge.Info, "You can change the port in Settings");

            var free = report.Num("freeGb");
            var dataDir = report.Str("dataDir") ?? @"C:\BitweenData";
            AddCheckRow("Disk", free.HasValue ? $"{dataDir.Substring(0, 2)} has {free:0.#} GB free" : "Couldn't read the free space",
                free.HasValue && free < 2 ? "Low" : "Ready", free.HasValue && free < 2 ? Badge.Add : Badge.Ok,
                "Bitween needs about 1 GB, plus room for exchange files");

            CheckProblem.Text = string.Join(" ", problems);
            CheckProblem.Visibility = problems.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
            SetFooter(new[] { Ghost("Check again", async (s, e) => await CheckAgainAsync(), "Look at this server again") },
                Secondary("Back", (s, e) => ShowWelcome()),
                Primary("Next", (s, e) => ShowDatabase(), enabled: problems.Count == 0));
        }

        private async Task CheckAgainAsync()
        {
            ShowPage(LoadingPage);
            SetFooter(null);
            try { report = await ScriptRunner.CheckAsync(); }
            catch (Exception e) { ShowMessage("Setup can't look at this server", e.Message); return; }
            ShowCheck();
        }

        private void ShowDatabase()
        {
            SetRail(InstallRail, 2);
            ShowPage(DatabasePage);
            var sql = report.Obj("sqlServer");
            var pg = report.Obj("postgreSql");
            var mysql = report.Obj("mySql");
            var internet = report.Bool("internet");

            if (!databaseShown)
            {
                databaseShown = true;
                SqlServerChoice.Visibility = sql != null ? Visibility.Visible : Visibility.Collapsed;
                SqlServerDetail.Text = sql != null
                    ? $"Found {sql.Str("name") ?? "SQL Server"} ({sql.Str("server")}). Bitween signs in with its own Windows account, so there's no password to keep."
                    : null;
                PostgreSqlChoice.Visibility = pg != null ? Visibility.Visible : Visibility.Collapsed;
                PostgreSqlDetail.Text = pg != null ? $"Found PostgreSQL {pg.Str("version")} on port {pg.Str("port")}. Setup creates Bitween's database and login with the 'postgres' account." : null;
                MySqlChoice.Visibility = mysql != null ? Visibility.Visible : Visibility.Collapsed;
                MySqlDetail.Text = mysql != null ? $"Found MySQL on port {mysql.Str("port")}. Setup creates Bitween's database and login with the 'root' account." : null;

                var nothingFound = sql == null && pg == null && mysql == null;
                InstallPostgreSqlTitle.Text = $"Install PostgreSQL {report.Obj("downloads").Str("postgreSql")} on this server";
                InstallPostgreSqlRecommended.Visibility = nothingFound ? Visibility.Visible : Visibility.Collapsed;
                InstallPostgreSqlChoice.IsEnabled = internet;
                if (!internet) InstallPostgreSqlDetail.Text = "Needs internet access, to download it.";

                var first = sql != null ? SqlServerChoice : pg != null ? PostgreSqlChoice : mysql != null ? MySqlChoice
                    : internet ? InstallPostgreSqlChoice : RemoteChoice;
                first.IsChecked = true;
            }
            DatabaseProblem.Visibility = Visibility.Collapsed;
            SetFooter(null, Secondary("Back", (s, e) => ShowCheck()), Primary("Next", async (s, e) => { if (TakeDatabase()) await CheckDatabaseAsync(); }));
        }

        private void OnDatabaseChoice(object sender, RoutedEventArgs e)
        {
            if (PostgreSqlFields == null) return;   // While the window is still being built.
            PostgreSqlFields.Visibility = PostgreSqlChoice.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
            MySqlFields.Visibility = MySqlChoice.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
            RemoteFields.Visibility = RemoteChoice.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
        }

        private void OnRemoteType(object sender, RoutedEventArgs e)
        {
            if (RemotePort == null) return;
            // The usual port, unless one was typed.
            if (RemotePort.Text == "1433" || RemotePort.Text == "5432" || RemotePort.Text == "3306" || RemotePort.Text == "")
                RemotePort.Text = RemotePostgreSql.IsChecked == true ? "5432" : RemoteMySql.IsChecked == true ? "3306" : "1433";
        }

        /// <summary>Goes on if Bitween can use the chosen database, or says why not: before anything is installed.</summary>
        private async Task CheckDatabaseAsync()
        {
            DatabasePage.IsEnabled = false;
            SetFooter(null, Primary("Checking the database...", (s, e) => { }, enabled: false));
            string problem;
            try { problem = await ScriptRunner.DatabaseProblemAsync(options); }
            catch (Exception e) { problem = e.Message; }
            DatabasePage.IsEnabled = true;
            if (problem == null) { ShowSettings(); return; }
            ShowDatabase();
            DatabaseProblem.Text = char.ToUpperInvariant(problem[0]) + problem.Substring(1);
            DatabaseProblem.Visibility = Visibility.Visible;
        }

        /// <summary>Takes the database choice into the options, or says what's missing.</summary>
        private bool TakeDatabase()
        {
            string problem = null;
            options.DatabaseType = null;
            options.ConnectionString = null;
            options.DatabaseAdminPassword = null;
            if (SqlServerChoice.IsChecked == true) options.Database = "SqlServer";
            else if (InstallPostgreSqlChoice.IsChecked == true) options.Database = "InstallPostgreSql";
            else if (PostgreSqlChoice.IsChecked == true)
            {
                options.Database = "PostgreSql";
                options.DatabaseAdminPassword = PostgreSqlPassword.Password;
                if (PostgreSqlPassword.Password.Length == 0) problem = "Enter the password of PostgreSQL's 'postgres' user.";
            }
            else if (MySqlChoice.IsChecked == true)
            {
                options.Database = "MySql";
                options.DatabaseAdminPassword = MySqlPassword.Password;
                if (MySqlPassword.Password.Length == 0) problem = "Enter the password of MySQL's 'root' user.";
            }
            else if (RemoteChoice.IsChecked == true)
            {
                if (RemoteServer.Text.Trim().Length == 0 || RemoteDatabase.Text.Trim().Length == 0 || RemoteUser.Text.Trim().Length == 0 || RemotePassword.Password.Length == 0)
                    problem = "Fill in the server, database, login and password.";
                else if (!int.TryParse(RemotePort.Text.Trim(), out var port) || port < 1 || port > 65535)
                    problem = "The port is a number from 1 to 65535.";
                else
                {
                    options.Database = "ConnectionString";
                    options.DatabaseType = RemotePostgreSql.IsChecked == true ? "PgSql" : RemoteMySql.IsChecked == true ? "MySql" : "MsSql";
                    options.ConnectionString = RemoteConnectionString(options.DatabaseType, RemoteServer.Text.Trim(), port,
                        RemoteDatabase.Text.Trim(), RemoteUser.Text.Trim(), RemotePassword.Password, RemoteSelfSigned.IsChecked == true);
                }
            }
            else problem = "Choose where Bitween keeps its data.";

            DatabaseProblem.Text = problem;
            DatabaseProblem.Visibility = problem == null ? Visibility.Collapsed : Visibility.Visible;
            return problem == null;
        }

        /// <summary>
        /// A connection that is always encrypted and, unless the server's certificate is self-signed,
        /// checks that the server is who it says it is.
        /// </summary>
        private static string RemoteConnectionString(string type, string server, int port, string database, string user, string password, bool selfSigned)
        {
            // The builder quotes a value that needs it, such as a password with a ';'.
            var builder = new DbConnectionStringBuilder();
            switch (type)
            {
                case "MsSql":
                    builder["Server"] = $"{server},{port}";
                    builder["Database"] = database;
                    builder["User Id"] = user;
                    builder["Password"] = password;
                    builder["Encrypt"] = "True";
                    builder["TrustServerCertificate"] = selfSigned ? "True" : "False";
                    break;
                case "PgSql":
                    builder["Host"] = server;
                    builder["Port"] = port;
                    builder["Database"] = database;
                    builder["Username"] = user;
                    builder["Password"] = password;
                    builder["SSL Mode"] = selfSigned ? "Require" : "VerifyFull";
                    break;
                default:
                    builder["Server"] = server;
                    builder["Port"] = port;
                    builder["Database"] = database;
                    builder["User"] = user;
                    builder["Password"] = password;
                    builder["SslMode"] = selfSigned ? "Required" : "VerifyFull";
                    break;
            }
            return builder.ConnectionString;
        }

        private void ShowSettings()
        {
            SetRail(InstallRail, 3);
            ShowPage(SettingsPage);
            if (!settingsShown)
            {
                settingsShown = true;
                AdminPassword.Text = InstallOptions.NewPassword();
                var port = report.Str("port") ?? "8080";
                PortBox.Text = port;
                var owner = report.Str("portOwner");
                PortHint.Text = (port != "8080" ? $"8080 is in use{(owner != null ? " by " + owner : "")} on this server. " : "") +
                    "Bitween answers on this server only; put a reverse proxy with HTTPS in front to reach it from elsewhere.";
                DataDirBox.Text = report.Str("dataDir") ?? @"C:\BitweenData";
                if (report.Bool("savedConfig"))
                    PasswordHint.Text = "Setup found the settings of an earlier installation and reuses its keys. On its database, the administrator keeps the password it had.";
            }
            SettingsProblem.Visibility = Visibility.Collapsed;
            SetFooter(null, Secondary("Back", (s, e) => ShowDatabase()), Primary("Install", async (s, e) => { if (TakeSettings()) await InstallAsync(); }));
        }

        private bool TakeSettings()
        {
            var problem = InstallOptions.PasswordProblem(AdminPassword.Text);
            if (problem == null && (!int.TryParse(PortBox.Text.Trim(), out var port) || port < 1 || port > 65535))
                problem = "The port is a number from 1 to 65535.";
            var dataDir = DataDirBox.Text.Trim();
            if (problem == null && (!System.IO.Path.IsPathRooted(dataDir) || dataDir.Length < 4))
                problem = @"The data folder is a full path, such as C:\BitweenData.";
            if (problem == null && Overlaps(dataDir, ProgramFolder))
                problem = "Choose a data folder outside the program folder: upgrades replace that folder, and removing Bitween deletes it.";

            SettingsProblem.Text = problem;
            SettingsProblem.Visibility = problem == null ? Visibility.Collapsed : Visibility.Visible;
            if (problem != null) return false;
            options.AdminPassword = AdminPassword.Text;
            options.Port = int.Parse(PortBox.Text.Trim());
            options.DataDir = dataDir;
            return true;
        }

        private async Task InstallAsync()
        {
            SetRail(InstallRail, 4);
            BeginProgress("Installing Bitween", "This takes a few minutes. You can leave this window open and come back.",
                ("unpack", "Unpacking Bitween"), ("runtime", "ASP.NET Core 10 runtime"), ("files", "Program files and service"),
                ("data", "Data folder"), ("queue", "Message queue"), ("database", "Database"), ("config", "Configuration"),
                ("start", "Start Bitween"));
            if (await UnpackAsync()) await RunInstallScriptAsync();
        }

        #endregion

        #region Upgrade

        private void ShowUpgrade(IDictionary<string, object> installed)
        {
            SetRail(UpgradeRail, 0);
            ShowPage(UpgradePage);
            InstalledVersionText.Text = Short(installed.Str("version") ?? "?");
            UpgradeDataLine.Text = "•  Exchange files in " + (installed.Str("dataDir") ?? "the data folder");
            SetFooter(null, Secondary("Cancel", (s, e) => Close()), Primary("Upgrade", async (s, e) => await UpgradeAsync()));
        }

        private async Task UpgradeAsync()
        {
            options.SkipBackup = BackupCheck.IsChecked != true;
            SetRail(UpgradeRail, 1);
            var plan = new List<(string, string)> { ("unpack", "Unpacking Bitween"), ("stop", "Stopping Bitween") };
            if (!options.SkipBackup) plan.Add(("backup", "Backing up the database"));
            plan.Add(("files", "Replacing the program files"));
            plan.Add(("start", "Starting Bitween"));
            BeginProgress("Upgrading Bitween", "Bitween stops for about a minute.", plan.ToArray());
            if (await UnpackAsync()) await RunInstallScriptAsync();
        }

        #endregion

        #region Running

        /// <summary>Burn's part: puts the Bitween files where the install script copies them from.</summary>
        private async Task<bool> UnpackAsync()
        {
            busy = true;
            SetStep("unpack");
            var status = await setup.PlanAsync(LaunchAction.Install);
            if (!SetupApplication.IsFailure(status)) status = await setup.ApplyAsync(new WindowInteropHelper(this).Handle);
            busy = false;
            if (SetupApplication.IsFailure(status))
            {
                ShowFailed(setup.LastError ?? $"Windows Installer stopped with error 0x{status:X8}. The Setup log in %TEMP% has the details.");
                return false;
            }
            // Done, and nothing running until the script names its first step: what it says before
            // that belongs to no step on the list.
            steps["unpack"].State = StepState.Done;
            currentStep = null;
            ProgressBar.Value = steps.Values.Count(r => r.State == StepState.Done);
            return true;
        }

        private async Task RunInstallScriptAsync()
        {
            busy = true;
            failure = null;
            result = null;
            var exit = await ScriptRunner.RunAsync(ScriptRunner.InstallScript, options.InstallArguments(SetupApplication.PackageFolder),
                options.Environment(), r => Dispatcher.BeginInvoke(new Action(() => OnRecord(r))), line => Dispatcher.BeginInvoke(new Action(() => OnLine(line))));
            // Let the last lines land before deciding.
            await Dispatcher.InvokeAsync(() => { });
            busy = false;
            if (exit == 0) ShowDone();
            else ShowFailed(failure ?? $"The install stopped with exit code {exit}. The log has the details.");
        }

        private void OnRecord(IDictionary<string, object> record)
        {
            switch (record.Str("kind"))
            {
                case "step":
                    var id = record.Str("id");
                    if (steps.ContainsKey(id)) SetStep(id);
                    break;
                case "done":
                case "note":
                    if (currentStep != null && steps.TryGetValue(currentStep, out var row)) row.Detail = record.Str("text");
                    OnLine("   " + record.Str("text"));
                    break;
                case "fail":
                    failure = record.Str("text");
                    break;
                case "result":
                    result = record;
                    break;
            }
        }

        private void OnLine(string line)
        {
            if (line.StartsWith("Log: ")) logFile = line.Substring(5).Trim();
            DetailsBox.AppendText(line + Environment.NewLine);
            DetailsBox.ScrollToEnd();
        }

        private void ShowDone()
        {
            ExitCode = 0;
            SetRail(rail, rail.Length);
            ShowPage(DonePage);
            // Only the welcome path sets a password: a fresh install whose retry the script finished
            // keeps showing it.
            var upgraded = options.AdminPassword == null && result != null && result.Bool("upgraded");
            var existing = result != null && result.Bool("existingDatabase");
            var url = result?.Str("url") ?? $"http://localhost:{options.Port}";
            DoneTitle.Text = upgraded ? "Bitween is upgraded" : "Bitween is running";
            DoneLead.Text = upgraded ? $"Version {Short(setup.Version)} is running." : "It starts by itself with the server. Windows restarts it if it ever stops.";
            DoneAddress.Text = url;
            // A database that was there already may have an administrator with its own password; only
            // Bitween knows, so show the new one and say so.
            var showPassword = !upgraded;
            DonePassword.Text = showPassword ? options.AdminPassword : null;
            foreach (var element in new UIElement[] { DonePasswordLabel, DonePassword, DonePasswordCopy })
                element.Visibility = showPassword ? Visibility.Visible : Visibility.Collapsed;

            var notes = new List<string>();
            if (upgraded) notes.Add("Sign in as before.");
            else
            {
                notes.Add(@"Save the password now: you'll be asked to change it when you first sign in. Settings are in C:\Program Files\Bitween\appsettings.Production.json, readable by administrators only.");
                if (existing) notes.Add("If Bitween used this database before, the administrator keeps the password it had there.");
            }
            if (result != null && result.TryGetValue("notes", out var extra) && extra is object[] lines)
                notes.AddRange(lines.Select(Convert.ToString));
            notes.Add($"The bitween CLI is installed too: in a new terminal, run bitween login {url}");
            DoneNote.Text = string.Join(" ", notes);

            SetFooter(logFile != null ? new[] { Ghost("Open log", (s, e) => Open("notepad.exe", logFile)) } : null,
                Secondary("Close", (s, e) => Close()),
                Primary("Open Bitween", (s, e) => { Open(url); Close(); }));
        }

        private void ShowFailed(string message)
        {
            ExitCode = SetupApplication.Failed;
            ShowPage(FailedPage);
            if (currentStep != null && steps.TryGetValue(currentStep, out var row)) row.State = StepState.Failed;
            var title = currentStep != null && steps.TryGetValue(currentStep, out var failed) ? failed.Title : "Setup";
            FailedTitle.Text = currentStep == "start" ? "Bitween didn't start" : Uninstalling ? "Bitween wasn't removed" : "Bitween didn't install";
            FailedStep.Text = title + " failed";
            FailedMessage.Text = message;
            FailedLead.Text = "Everything before this step is in place. Fix the problem below and click Try again.";

            var settingsFile = @"C:\Program Files\Bitween\appsettings.Production.json";
            var left = new List<Button>();
            if (logFile != null) left.Add(Ghost("Open log", (s, e) => Open("notepad.exe", logFile)));
            if (File.Exists(settingsFile)) left.Add(Ghost("Open settings file", (s, e) => Open("notepad.exe", settingsFile), "Administrators can edit it; Try again starts Bitween with it"));
            SetFooter(left.ToArray(), Secondary("Close", (s, e) => Close()), Primary("Try again", async (s, e) => await TryAgainAsync()));
        }

        private async Task TryAgainAsync()
        {
            if (Uninstalling) { await UninstallAsync(); return; }
            ShowPage(ProgressPage);
            SetFooter(new[] { DetailsToggle() });
            foreach (var row in steps.Values.Where(r => r.State != StepState.Done)) row.State = StepState.Pending;
            if (steps.TryGetValue("unpack", out var unpack) && unpack.State != StepState.Done) { if (!await UnpackAsync()) return; }
            await RunInstallScriptAsync();
        }

        #endregion

        #region Uninstall

        private void ShowUninstall(IDictionary<string, object> installed)
        {
            SetRail(UninstallRail, 0);
            ShowPage(UninstallPage);
            var type = installed?.Str("databaseType");
            var name = type == "MsSql" ? "SQL Server" : type == "PgSql" ? "PostgreSQL" : type == "MySql" ? "MySQL" : null;
            UninstallDatabaseLine.Text = name != null ? $"•  Its {name} database 'bitween'" : "•  Its database";
            var dataDir = installed?.Str("dataDir");
            if (dataDir != null) RemoveDataHint.Text = $"{dataDir}: every stored exchange file and adapter package. This can't be undone.";
            SetFooter(null, Secondary("Cancel", (s, e) => Close()), Primary("Remove", async (s, e) => await UninstallAsync()));
        }

        private async Task UninstallAsync()
        {
            options.RemoveData = RemoveDataCheck.IsChecked == true;
            BeginProgress("Removing Bitween", "This takes a minute.", ("service", "Stopping and removing Bitween"), ("files", "Removing Setup's files"));
            busy = true;
            SetStep("service");
            var exit = await ScriptRunner.RunAsync(ScriptRunner.UninstallScript, options.UninstallArguments(), null, null,
                line => Dispatcher.BeginInvoke(new Action(() => OnLine(line))));
            await Dispatcher.InvokeAsync(() => { });
            if (exit != 0) { busy = false; ShowFailed($"Removing the service stopped with exit code {exit}:\n\n{DetailsBox.Text}"); return; }

            SetStep("files");
            var status = await setup.PlanAsync(LaunchAction.Uninstall);
            if (!SetupApplication.IsFailure(status)) status = await setup.ApplyAsync(new WindowInteropHelper(this).Handle);
            busy = false;
            if (SetupApplication.IsFailure(status))
            {
                ShowFailed(setup.LastError ?? $"Windows Installer stopped with error 0x{status:X8}.");
                return;
            }
            ExitCode = 0;
            SetRail(UninstallRail, 1);
            ShowMessage("Bitween is removed",
                "Its database, settings and keys stayed, so you can install it again on the same data." +
                (options.RemoveData ? "" : " So did the data folder with its exchange files."));
        }

        #endregion

        #region Pieces

        private void ShowMessage(string title, string text)
        {
            ShowPage(MessagePage);
            MessageTitle.Text = title;
            MessageText.Text = text;
            SetFooter(null, Primary("Close", (s, e) => Close()));
        }

        private void ShowPage(UIElement page)
        {
            foreach (var each in new UIElement[] { LoadingPage, WelcomePage, CheckPage, DatabasePage, SettingsPage, ProgressPage, DonePage, FailedPage, UpgradePage, UninstallPage, MessagePage })
                each.Visibility = each == page ? Visibility.Visible : Visibility.Collapsed;
        }

        private void BeginProgress(string title, string lead, params (string Id, string Title)[] plan)
        {
            ShowPage(ProgressPage);
            ProgressTitle.Text = title;
            ProgressLead.Text = lead;
            ProgressSteps.Children.Clear();
            steps.Clear();
            currentStep = null;
            DetailsBox.Clear();
            foreach (var (id, stepTitle) in plan)
            {
                var row = new StepRow(stepTitle, (Brush)FindResource("Ink900"), (Brush)FindResource("Ink300"), (Brush)FindResource("Crimson600"), (Brush)FindResource("Ok600"), (Brush)FindResource("Ink500"));
                steps[id] = row;
                ProgressSteps.Children.Add(row.Element);
            }
            ProgressBar.Maximum = plan.Length;
            ProgressBar.Value = 0;
            SetFooter(new[] { DetailsToggle() });
        }

        private Button DetailsToggle()
        {
            Button toggle = null;
            toggle = Ghost(DetailsBox.Visibility == Visibility.Visible ? "Hide details" : "Show details", (s, e) =>
            {
                var show = DetailsBox.Visibility != Visibility.Visible;
                DetailsBox.Visibility = show ? Visibility.Visible : Visibility.Collapsed;
                toggle.Content = show ? "Hide details" : "Show details";
            }, "What Setup is doing, line by line");
            return toggle;
        }

        /// <summary>Marks the step running so far as done and this one as running.</summary>
        private void SetStep(string id)
        {
            if (currentStep != null && currentStep != id && steps.TryGetValue(currentStep, out var previous)) previous.State = StepState.Done;
            currentStep = id;
            steps[id].State = StepState.Running;
            ProgressBar.Value = steps.Values.Count(r => r.State == StepState.Done);
        }

        private void SetRail(string[] names, int current)
        {
            rail = names;
            StepsPanel.Children.Clear();
            for (var i = 0; i < names.Length; i++)
            {
                var done = i < current;
                var now = i == current;
                var circle = new Grid { Width = 22, Height = 22, Margin = new Thickness(0, 0, 10, 0) };
                circle.Children.Add(new Ellipse
                {
                    Stroke = (Brush)FindResource(done ? "Ok600" : now ? "Crimson600" : "Ink300"),
                    Fill = (Brush)FindResource(done ? "Ok600" : now ? "Crimson50" : "Canvas"),
                    StrokeThickness = 1.5,
                });
                circle.Children.Add(new TextBlock
                {
                    Text = done ? "✓" : (i + 1).ToString(),
                    FontSize = 11,
                    FontWeight = FontWeights.SemiBold,
                    Foreground = done ? Brushes.White : (Brush)FindResource(now ? "Crimson600" : "Ink500"),
                    HorizontalAlignment = HorizontalAlignment.Center,
                    VerticalAlignment = VerticalAlignment.Center,
                });
                var row = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 7, 0, 7) };
                row.Children.Add(circle);
                row.Children.Add(new TextBlock
                {
                    Text = names[i],
                    FontSize = 13,
                    VerticalAlignment = VerticalAlignment.Center,
                    FontWeight = now ? FontWeights.SemiBold : FontWeights.Normal,
                    Foreground = (Brush)FindResource(now ? "Ink900" : done ? "Ink700" : "Ink500"),
                });
                StepsPanel.Children.Add(row);
            }
        }

        private enum Badge { Ok, Add, Info, Bad }

        private void AddCheckRow(string what, string detail, string badge, Badge kind, string tooltip)
        {
            var row = new DockPanel { Margin = new Thickness(14, 9, 14, 9) };
            var (fill, text) = kind == Badge.Ok ? ("Ok100", "Ok800") : kind == Badge.Add ? ("Warn100", "Warn700") : kind == Badge.Bad ? ("Crimson100", "Crimson700") : ("Ink100", "Ink700");
            var pill = new Border
            {
                Background = (Brush)FindResource(fill),
                CornerRadius = new CornerRadius(9),
                Padding = new Thickness(8, 1, 8, 1),
                VerticalAlignment = VerticalAlignment.Center,
                ToolTip = tooltip,
                Child = new TextBlock { Text = badge, FontSize = 11.5, FontWeight = FontWeights.SemiBold, Foreground = (Brush)FindResource(text) },
            };
            DockPanel.SetDock(pill, Dock.Right);
            row.Children.Add(pill);
            var name = new TextBlock { Text = what, Width = 150, FontWeight = FontWeights.Medium, VerticalAlignment = VerticalAlignment.Center };
            DockPanel.SetDock(name, Dock.Left);
            row.Children.Add(name);
            row.Children.Add(new TextBlock { Text = detail, FontSize = 13, Foreground = (Brush)FindResource("Ink600"), TextWrapping = TextWrapping.Wrap, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 0, 10, 0) });

            if (CheckRows.Children.Count > 0)
                CheckRows.Children.Add(new Border { Height = 1, Background = (Brush)FindResource("Ink100") });
            CheckRows.Children.Add(row);
        }

        private void SetFooter(Button[] left, params Button[] right)
        {
            FooterLeft.Children.Clear();
            FooterRight.Children.Clear();
            foreach (var button in left ?? new Button[0]) FooterLeft.Children.Add(button);
            foreach (var button in right) FooterRight.Children.Add(button);
        }

        private Button Primary(string text, RoutedEventHandler click, string tooltip = null, bool enabled = true) => MakeButton("PrimaryButton", text, click, tooltip, enabled);
        private Button Secondary(string text, RoutedEventHandler click, string tooltip = null) => MakeButton("SecondaryButton", text, click, tooltip, true);
        private Button Ghost(string text, RoutedEventHandler click, string tooltip = null) => MakeButton("GhostButton", text, click, tooltip, true);

        private Button MakeButton(string style, string text, RoutedEventHandler click, string tooltip, bool enabled)
        {
            var button = new Button { Content = text, Style = (Style)FindResource(style), IsEnabled = enabled, ToolTip = tooltip };
            button.Click += click;
            return button;
        }

        private static string Short(string version) => version?.Split('+')[0];

        private static readonly string ProgramFolder = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Bitween");

        private static bool Overlaps(string a, string b)
        {
            string Full(string path) => System.IO.Path.GetFullPath(path).TrimEnd('\\') + "\\";
            try { return Full(a).StartsWith(Full(b), StringComparison.OrdinalIgnoreCase) || Full(b).StartsWith(Full(a), StringComparison.OrdinalIgnoreCase); }
            catch (Exception) { return false; }
        }

        private static void Open(string target, string argument = null)
        {
            try { Process.Start(new ProcessStartInfo(target, argument ?? "") { UseShellExecute = true }); }
            catch (Exception) { }
        }

        private static void Copy(string text)
        {
            if (string.IsNullOrEmpty(text)) return;
            try { Clipboard.SetText(text); }
            catch (Exception) { }   // Another program holding the clipboard: try again.
        }

        private void OnClosing(object sender, CancelEventArgs e)
        {
            if (!busy) return;
            e.Cancel = true;
            MessageBox.Show(this, "Setup is still working. Stopping it now could leave Bitween half installed.", "Bitween Setup",
                MessageBoxButton.OK, MessageBoxImage.Information);
        }

        private void OnReadLicence(object sender, RoutedEventArgs e) => Open("https://www.gnu.org/licenses/agpl-3.0.html");
        private void OnGeneratePassword(object sender, RoutedEventArgs e) => AdminPassword.Text = InstallOptions.NewPassword();
        private void OnCopyPassword(object sender, RoutedEventArgs e) => Copy(AdminPassword.Text);
        private void OnCopyTag(object sender, RoutedEventArgs e) => Copy(((Button)sender).Tag as string);

        private void OnBrowseDataDir(object sender, RoutedEventArgs e)
        {
            using (var dialog = new Forms.FolderBrowserDialog { SelectedPath = DataDirBox.Text, Description = "Where Bitween keeps exchange files and adapter packages" })
                if (dialog.ShowDialog() == Forms.DialogResult.OK) DataDirBox.Text = dialog.SelectedPath;
        }

        #endregion
    }

    public enum StepState { Pending, Running, Done, Failed }

    /// <summary>One line of the progress list: a circle that shows the state, the step, what it said last.</summary>
    public sealed class StepRow
    {
        private readonly Ellipse circle = new Ellipse { Width = 18, Height = 18, StrokeThickness = 1.5 };
        private readonly TextBlock mark = new TextBlock { FontSize = 10, Foreground = Brushes.White, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        private readonly TextBlock title = new TextBlock { VerticalAlignment = VerticalAlignment.Center };
        private readonly TextBlock detail = new TextBlock { FontSize = 12.5, VerticalAlignment = VerticalAlignment.Center, TextTrimming = TextTrimming.CharacterEllipsis, MaxWidth = 260 };
        private readonly Brush ink, pending, running, done, muted;
        private StepState state;

        public StepRow(string text, Brush ink, Brush pending, Brush running, Brush done, Brush muted)
        {
            this.ink = ink; this.pending = pending; this.running = running; this.done = done; this.muted = muted;
            title.Text = text;
            detail.Foreground = muted;
            var dot = new Grid { Margin = new Thickness(0, 0, 10, 0) };
            dot.Children.Add(circle);
            dot.Children.Add(mark);
            var panel = new DockPanel { Margin = new Thickness(0, 5, 0, 5) };
            DockPanel.SetDock(dot, Dock.Left);
            DockPanel.SetDock(detail, Dock.Right);
            panel.Children.Add(dot);
            panel.Children.Add(detail);
            panel.Children.Add(title);
            Element = panel;
            State = StepState.Pending;
        }

        public FrameworkElement Element { get; }
        public string Title => title.Text;
        public string Detail { set => detail.Text = value; }

        public StepState State
        {
            get => state;
            set
            {
                state = value;
                circle.Stroke = value == StepState.Done ? done : value == StepState.Pending ? pending : running;
                circle.Fill = value == StepState.Done ? done : value == StepState.Failed ? running : Brushes.Transparent;
                mark.Text = value == StepState.Done ? "✓" : value == StepState.Failed ? "!" : "";
                title.FontWeight = value == StepState.Running || value == StepState.Failed ? FontWeights.SemiBold : FontWeights.Normal;
                title.Foreground = value == StepState.Pending ? muted : value == StepState.Failed ? running : ink;
            }
        }
    }
}
