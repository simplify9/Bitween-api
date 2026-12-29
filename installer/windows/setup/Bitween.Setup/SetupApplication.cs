using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Threading.Tasks;
using System.Windows;
using System.Collections.Generic;
using WixToolset.BootstrapperApplicationApi;

namespace Bitween.Setup
{
    /// <summary>
    /// Bitween Setup's side of WiX's Burn engine. Burn installs the bundle's one package, the Bitween
    /// files under "C:\Program Files\Bitween Setup", and keeps Setup in Apps &amp; Features; the
    /// install scripts beside this program do everything else, with Setup showing their progress.
    /// </summary>
    public sealed class SetupApplication : BootstrapperApplication
    {
        public const int Cancelled = 1602;
        public const int Failed = 1603;
        private const int ElevationRequired = 740;

        private TaskCompletionSource<int> detecting, planning, applying;
        // Set by Apply: Burn wants a new Detect before the next Plan.
        private bool applied;

        public IBootstrapperCommand Command { get; private set; }

        /// <summary>This bundle's version, as Apps &amp; Features shows it.</summary>
        public string Version => engine.GetVariableVersion("WixBundleVersion");

        /// <summary>A newer Bitween Setup that is already installed, which this one mustn't replace.</summary>
        public string NewerInstalled { get; private set; }

        /// <summary>The last error Burn reported, to show when installing the files fails.</summary>
        public string LastError { get; private set; }

        /// <summary>Where the bundle's package puts the Bitween files the install script copies from.</summary>
        public static string PackageFolder =>
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Bitween Setup", "bitween");

        public static bool IsElevated =>
            new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator);

        protected override void OnCreate(CreateEventArgs args)
        {
            base.OnCreate(args);
            Command = args.Command;
        }

        /// <summary>Setup's own thread: runs the window, or a silent install, then tells Burn how it went.</summary>
        protected override void Run()
        {
            int exitCode;
            try
            {
                if (Command.Relation != RelationType.None) exitCode = RunForRelatedBundle();
                else if (Command.Display == Display.Full) exitCode = IsElevated ? RunWindow() : RelaunchElevated();
                else exitCode = RunQuiet().GetAwaiter().GetResult();
            }
            catch (Exception e)
            {
                engine.Log(LogLevel.Error, "Bitween Setup failed: " + e);
                exitCode = Failed;
            }
            engine.Quit(exitCode);
        }

        private int RunWindow()
        {
            var app = new Application { ShutdownMode = ShutdownMode.OnMainWindowClose };
            var window = new MainWindow(this);
            app.Run(window);
            return window.ExitCode;
        }

        /// <summary>
        /// The scripts set up services, databases and folder permissions, so Setup runs as an
        /// administrator from the start: one Windows prompt, and nothing half done by a refusal later.
        /// </summary>
        private int RelaunchElevated()
        {
            var bundle = Variable("WixBundleSourceProcessPath") ?? Variable("WixBundleOriginalSource");
            var arguments = (Command.Action == LaunchAction.Uninstall ? "/uninstall " : "") + Command.CommandLine;
            try
            {
                Process.Start(new ProcessStartInfo(bundle, arguments) { UseShellExecute = true, Verb = "runas" });
                return 0;
            }
            catch (Win32Exception)
            {
                MessageBox.Show("Bitween Setup needs administrator rights to install Bitween as a Windows service.",
                    "Bitween Setup", MessageBoxButton.OK, MessageBoxImage.Information);
                return Cancelled;
            }
        }

        /// <summary>
        /// Started by another Bitween Setup, such as a newer one removing this one after upgrading:
        /// only Burn's part. Bitween itself was already upgraded by the newer Setup's scripts.
        /// </summary>
        private int RunForRelatedBundle()
        {
            if (IsFailure(DetectAsync().GetAwaiter().GetResult())) return Failed;
            if (IsFailure(PlanAsync(Command.Action).GetAwaiter().GetResult())) return Failed;
            return IsFailure(ApplyAsync(IntPtr.Zero).GetAwaiter().GetResult()) ? Failed : 0;
        }

        /// <summary>/quiet or /passive: what the window would do, with the command line's choices.</summary>
        private async Task<int> RunQuiet()
        {
            if (!IsElevated)
            {
                engine.Log(LogLevel.Error, "Run Bitween Setup as an administrator for a silent install.");
                return ElevationRequired;
            }
            var options = InstallOptions.FromCommandLine(Command.CommandLine);
            Action<string> log = line => engine.Log(LogLevel.Standard, line);
            Action<IDictionary<string, object>> record = r => engine.Log(LogLevel.Standard, r.Str("kind") + ": " + r.Str("text"));

            if (IsFailure(await DetectAsync())) return Failed;
            if (Command.Action == LaunchAction.Uninstall)
            {
                if (await ScriptRunner.RunAsync(ScriptRunner.UninstallScript, options.UninstallArguments(), null, record, log) != 0) return Failed;
                if (IsFailure(await PlanAsync(LaunchAction.Uninstall))) return Failed;
                return IsFailure(await ApplyAsync(IntPtr.Zero)) ? Failed : 0;
            }
            if (NewerInstalled != null)
            {
                engine.Log(LogLevel.Error, $"Bitween Setup {NewerInstalled} is already installed, newer than this one.");
                return Failed;
            }
            var passwordProblem = options.AdminPassword == null ? null : InstallOptions.PasswordProblem(options.AdminPassword);
            if (passwordProblem != null)
            {
                engine.Log(LogLevel.Error, "ADMINPASSWORD: " + passwordProblem);
                return Failed;
            }
            if (IsFailure(await PlanAsync(LaunchAction.Install))) return Failed;
            if (IsFailure(await ApplyAsync(IntPtr.Zero))) return Failed;
            return await ScriptRunner.RunAsync(ScriptRunner.InstallScript, options.InstallArguments(PackageFolder), options.Environment(), record, log) == 0 ? 0 : Failed;
        }

        public Task<int> DetectAsync()
        {
            detecting = NewWait();
            engine.Detect();
            return detecting.Task;
        }

        public async Task<int> PlanAsync(LaunchAction action)
        {
            // Burn plans only after a Detect newer than the last Apply: Try again detects first.
            if (applied)
            {
                var detected = await DetectAsync();
                if (IsFailure(detected)) return detected;
                applied = false;
            }
            planning = NewWait();
            engine.Plan(action);
            return await planning.Task;
        }

        public Task<int> ApplyAsync(IntPtr window)
        {
            applied = true;
            applying = NewWait();
            LastError = null;
            // Burn refuses to run without a window, and a silent install has none of its own.
            engine.Apply(window == IntPtr.Zero ? GetDesktopWindow() : window);
            return applying.Task;
        }

        [DllImport("user32.dll")]
        private static extern IntPtr GetDesktopWindow();

        public static bool IsFailure(int status) => status < 0;

        protected override void OnDetectRelatedBundle(DetectRelatedBundleEventArgs args)
        {
            base.OnDetectRelatedBundle(args);
            if (args.RelationType == RelationType.Upgrade && engine.CompareVersions(args.Version, Version) > 0)
                NewerInstalled = args.Version;
        }

        protected override void OnDetectComplete(DetectCompleteEventArgs args)
        {
            base.OnDetectComplete(args);
            detecting?.TrySetResult(args.Status);
        }

        protected override void OnPlanComplete(PlanCompleteEventArgs args)
        {
            base.OnPlanComplete(args);
            planning?.TrySetResult(args.Status);
        }

        protected override void OnApplyComplete(ApplyCompleteEventArgs args)
        {
            base.OnApplyComplete(args);
            applying?.TrySetResult(args.Status);
        }

        protected override void OnError(WixToolset.BootstrapperApplicationApi.ErrorEventArgs args)
        {
            base.OnError(args);
            LastError = args.ErrorMessage;
        }

        public void Log(string message) => engine.Log(LogLevel.Standard, message);

        private string Variable(string name) =>
            engine.ContainsVariable(name) ? engine.GetVariableString(name) : null;

        // Burn's callbacks arrive on its thread; the window awaits on its own.
        private static TaskCompletionSource<int> NewWait() =>
            new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
    }
}
