namespace AppelloHarness.Desktop;

internal static class Program
{
    private const string SingleInstanceMutexName = @"Local\AppelloHarness.Desktop.SingleInstance";
    private const string ShowExistingEventName = @"Local\AppelloHarness.Desktop.Show";

    [STAThread]
    private static void Main(string[] args)
    {
        // Per-monitor-v2 awareness before any window exists, so remote-control
        // captures and SendInput coordinates are native physical pixels. Needs
        // Windows 10 1703+; the WinForms call below stays as the fallback.
        try { RcWin32.SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { /* older Windows */ }
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        // One Appello Harness window per signed-in user. A second launch just
        // activates the existing window (even when it is hidden in the tray)
        // and exits, instead of opening a duplicate client.
        using var instanceMutex = new Mutex(true, SingleInstanceMutexName, out var isFirstInstance);
        if (!isFirstInstance)
        {
            for (var attempt = 0; attempt < 20; attempt++)
            {
                try
                {
                    using var showExisting = EventWaitHandle.OpenExisting(ShowExistingEventName);
                    showExisting.Set();
                    return;
                }
                catch
                {
                    // The first instance may still be creating its event.
                    Thread.Sleep(50);
                }
            }
            return;
        }
        using var showExistingEvent = new EventWaitHandle(false, EventResetMode.AutoReset, ShowExistingEventName);

        var config = new BridgeConfig();
        string? startingFolder = null;

        var forcedFolder = FindFolderArgument(args);
        var bridgeUp = config.IsBridgeUpAsync().GetAwaiter().GetResult();
        if (bridgeUp && !config.IsBridgeCompatibleAsync().GetAwaiter().GetResult())
        {
            // An older Appello Harness bridge (pre-1.4) may still be running after
            // an in-place reinstall. It serves the new web index but lacks
            // /vendor and /terminal routes, so restart it before opening.
            if (!config.StopBridgeProcessAsync().GetAwaiter().GetResult())
            {
                MessageBox.Show(
                    "An older pi bridge is still running and could not be restarted automatically.\r\n\r\n" +
                    "Close the old pi window or end its pi/node process, then open Appello Harness again.",
                    "Appello Harness",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
                return;
            }
            bridgeUp = false;
        }

        if (!bridgeUp)
        {
            var folder = forcedFolder ?? config.LoadLastFolder();
            if (folder is null || !Directory.Exists(folder))
            {
                folder = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            }

            if (forcedFolder is not null)
            {
                if (!Directory.Exists(forcedFolder))
                {
                    MessageBox.Show(
                        "The folder does not exist:\r\n\r\n" + forcedFolder,
                        "Appello Harness",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                    return;
                }
                folder = forcedFolder;
            }
            else
            {
                using var picker = new FolderBrowserDialog
                {
                    Description = "Choose the folder pi should work in",
                    ShowNewFolderButton = true,
                    SelectedPath = folder,
                };
                if (picker.ShowDialog() != DialogResult.OK) return;
                folder = picker.SelectedPath;
            }

            if (!BridgeConfig.PiCommandLooksAvailable())
            {
                MessageBox.Show(
                    "Could not find the pi command. Run the Appello Harness installer, or make sure " +
                    "%USERPROFILE%\\.pi\\agent\\bin is on PATH, then reopen this app.\r\n\r\n" +
                    "Alternatively start pi yourself in PowerShell and run this app again.",
                    "Appello Harness",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
                return;
            }

            try
            {
                config.SaveLastFolder(folder);
                config.StartPi(folder);
                startingFolder = folder;
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Could not start pi:\r\n\r\n" + ex.Message,
                    "Appello Harness",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
                return;
            }
        }

        Application.Run(new MainForm(config, startingFolder, showExistingEvent));
    }

    private static string? FindFolderArgument(string[] args)
    {
        for (var i = 0; i < args.Length; i++)
        {
            if (args[i] == "--folder" && i + 1 < args.Length) return args[i + 1];
            if (args[i].StartsWith("--folder=", StringComparison.OrdinalIgnoreCase))
            {
                return args[i]["--folder=".Length..];
            }
        }
        return args.Length == 1 && Directory.Exists(args[0]) ? args[0] : null;
    }
}
