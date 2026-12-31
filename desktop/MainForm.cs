using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace AppelloHarness.Desktop;

internal sealed class MainForm : Form
{
    private readonly BridgeConfig _config;
    private readonly DesktopSettings _settings;
    private readonly WebView2 _web = new();
    private readonly Label _status = new();
    private readonly string? _startingFolder;
    private readonly Dictionary<string, NativeBrowserState> _nativeBrowsers = new();
    private readonly NotifyIcon _trayIcon = new();
    private readonly ContextMenuStrip _trayMenu = new();
    private readonly EventWaitHandle? _showExistingEvent;
    private CoreWebView2Environment? _environment;
    private bool _checkingUpdate;
    private bool _updateDownloading;
    private CancellationTokenSource? _updateCts;
    private object? _updateState;
    private bool _allowExit;
    private bool _trayHintShown;
    private readonly RcManager _rc;

    private sealed class NativeBrowserState
    {
        public WebView2 View { get; init; } = null!;
        public Task InitTask { get; set; } = Task.CompletedTask;
        public bool Ready;
        public string? PendingUrl;
        public bool WantsVisible;
        public double Left, Top, Width, Height, ViewportWidth, ViewportHeight;
    }

    public MainForm(BridgeConfig config, string? startingFolder, EventWaitHandle? showExistingEvent = null)
    {
        _config = config;
        _settings = DesktopSettings.Load();
        _startingFolder = startingFolder;
        _showExistingEvent = showExistingEvent;
        _rc = new RcManager(
            _config,
            message => PostToWeb(message),
            this,
            (title, body) => NotifyUpdate(title, body, ToolTipIcon.Warning));

        Text = "Appello Harness";
        try
        {
            var appIcon = System.Drawing.Icon.ExtractAssociatedIcon(Environment.ProcessPath ?? Application.ExecutablePath);
            if (appIcon is not null) Icon = appIcon;
        }
        catch
        {
            // Keep the default icon if the executable resource is unavailable.
        }
        var openItem = new ToolStripMenuItem("Open Appello Harness");
        openItem.Click += (_, _) => ShowFromTray();
        var quitItem = new ToolStripMenuItem("Quit Appello Harness");
        quitItem.Click += (_, _) => QuitFromTray();
        _trayMenu.Items.Add(openItem);
        _trayMenu.Items.Add(new ToolStripSeparator());
        _trayMenu.Items.Add(quitItem);
        _trayIcon.Icon = Icon ?? SystemIcons.Application;
        _trayIcon.Text = "Appello Harness";
        _trayIcon.ContextMenuStrip = _trayMenu;
        _trayIcon.DoubleClick += (_, _) => ShowFromTray();
        _trayIcon.Visible = true;
        Width = 1440;
        Height = 900;
        MinimumSize = new Size(900, 600);
        StartPosition = FormStartPosition.CenterScreen;
        WindowState = FormWindowState.Maximized;
        BackColor = Color.FromArgb(18, 18, 20);

        _status.Dock = DockStyle.Fill;
        _status.BackColor = BackColor;
        _status.ForeColor = Color.FromArgb(220, 222, 228);
        _status.TextAlign = ContentAlignment.MiddleCenter;
        _status.Font = new Font("Segoe UI", 12f, FontStyle.Regular, GraphicsUnit.Point);
        _status.Text = startingFolder is null
            ? "Connecting to pi..."
            : "Starting pi in " + startingFolder + "...";

        _web.Dock = DockStyle.Fill;
        _web.Visible = false;

        Controls.Add(_status);
        Controls.Add(_web);
        _status.BringToFront();

        Shown += async (_, _) =>
        {
            StartShowExistingListener();
            if (_settings.CheckUpdatesOnStartup) _ = CheckForUpdatesAsync(false);
            await LoadBridgeAsync();
        };
        FormClosed += (_, _) =>
        {
            try { _rc?.Dispose(); } catch { /* best-effort */ }
            try { _updateCts?.Cancel(); _updateCts?.Dispose(); } catch { /* best-effort */ }
            try { _trayIcon.Visible = false; _trayIcon.Dispose(); } catch { /* already disposed */ }
            try { _trayMenu.Dispose(); } catch { /* already disposed */ }
            CloseAllNativeBrowsers();
            try { _web.Dispose(); } catch { /* already disposed */ }
        };
    }

    private void ShowFromTray()
    {
        if (IsDisposed) return;
        if (!Visible) Show();
        ShowInTaskbar = true;
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
        BringToFront();
    }

    private void StartShowExistingListener()
    {
        if (_showExistingEvent is null) return;
        var listener = new Thread(() =>
        {
            while (true)
            {
                try
                {
                    if (!_showExistingEvent.WaitOne()) continue;
                    if (IsDisposed) break;
                    BeginInvoke((Action)ShowFromTray);
                }
                catch
                {
                    break;
                }
            }
        })
        {
            IsBackground = true,
            Name = "AppelloHarness single-instance activate",
        };
        listener.Start();
    }

    private void QuitFromTray()
    {
        _allowExit = true;
        try { _rc?.Disarm("quit", notifyPage: false); } catch { /* best-effort */ }
        try { _updateCts?.Cancel(); } catch { /* best-effort */ }
        try { _trayIcon.Visible = false; } catch { /* already disposed */ }
        Close();
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        // The X button hides the window instead of terminating the app, so an
        // in-flight generation keeps running. Quit (tray menu) or updater
        // shutdown sets _allowExit to close for real.
        if (!_allowExit && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            Hide();
            if (!_trayHintShown)
            {
                _trayHintShown = true;
                try
                {
                    _trayIcon.ShowBalloonTip(
                        2500,
                        "Appello Harness",
                        "Still running in the background. Right-click the tray icon and choose Quit to exit.",
                        ToolTipIcon.Info);
                }
                catch { /* notifications may be disabled by the OS */ }
            }
            return;
        }
        try { _rc?.Disarm("exit", notifyPage: false); } catch { /* best-effort */ }
        base.OnFormClosing(e);
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        ApplyDarkTitleBar();
        try { _rc?.InstallHotKey(Handle); } catch { /* the kill switch is optional */ }
    }

    protected override void WndProc(ref Message m)
    {
        // Ctrl+Alt+Q kill switch: RcManager registered the hot key on this window.
        if (m.Msg == RcWin32.WM_HOTKEY && m.WParam.ToInt64() == RcManager.HotKeyId)
        {
            try { _rc?.HandleHotkey(); } catch { /* ignore */ }
            return;
        }
        base.WndProc(ref m);
    }

    private void ApplyDarkTitleBar()
    {
        try
        {
            var dark = 1;
            if (DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int)) != 0)
            {
                // Older Windows 10 builds use attribute 19 instead.
                DwmSetWindowAttribute(Handle, 19, ref dark, sizeof(int));
            }

            var caption = ColorTranslator.ToWin32(Color.FromArgb(30, 30, 33));
            DwmSetWindowAttribute(Handle, 35, ref caption, sizeof(int));
            var text = ColorTranslator.ToWin32(Color.FromArgb(236, 236, 240));
            DwmSetWindowAttribute(Handle, 36, ref text, sizeof(int));
        }
        catch
        {
            // Dark caption attributes are optional on older Windows versions.
        }
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

    private async Task CheckForUpdatesAsync(bool manual)
    {
        if (_updateDownloading)
        {
            if (manual) NotifyUpdate(
                "Appello Harness",
                "An update is already downloading in the background.",
                ToolTipIcon.Info);
            return;
        }
        if (_checkingUpdate) return;
        _checkingUpdate = true;
        try
        {
            SetUpdateState(null, null, null, null);
            var result = await UpdateChecker.CheckAsync();
            if (IsDisposed) return;
            if (result is null)
            {
                if (manual)
                {
                    MessageBox.Show(
                        this,
                        "Could not check for updates from GitHub.\r\n\r\n" +
                        "Check your internet connection and try again.",
                        "Appello Harness",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Warning);
                }
                return;
            }
            if (result.IsNewer)
            {
                var canSelfUpdate = !string.IsNullOrWhiteSpace(result.InstallerName) &&
                                    !string.IsNullOrWhiteSpace(result.InstallerUrl) &&
                                    !string.IsNullOrWhiteSpace(result.InstallerSha256Url);
                if (!canSelfUpdate)
                {
                    var fallback = MessageBox.Show(
                        this,
                        "Appello Harness " + result.LatestVersion + " is available (you have " + AppInfo.Version + ").\r\n\r\n" +
                        "This copy cannot install updates automatically. Open the GitHub release page to download it?",
                        "Update available",
                        MessageBoxButtons.YesNo,
                        MessageBoxIcon.Information);
                    if (fallback == DialogResult.Yes) OpenInDefaultBrowser(result.ReleaseUrl);
                    return;
                }

                var inPlace = UpdateInstaller.TryGetInstallRoot(out var installRoot);
                var installLocation = inPlace ? installRoot : UpdateInstaller.DefaultInstallRoot;
                var answer = MessageBox.Show(
                    this,
                    "Appello Harness " + result.LatestVersion + " is available (you have " + AppInfo.Version + ").\r\n\r\n" +
                    "Download it in the background? You can keep working while it downloads.\r\n\r\n" +
                    "Appello will install it and restart when the update is ready. Saved sessions and settings are kept." +
                    (inPlace ? "" :
                        "\r\n\r\nThis copy is not in the standard install folder. The update will install to " +
                        installLocation + " and launch that copy."),
                    "Update available",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Information);
                if (answer != DialogResult.Yes) return;
                StartBackgroundUpdate(result, inPlace ? installRoot : null);
            }
            else if (manual)
            {
                MessageBox.Show(
                    this,
                    "Appello Harness " + AppInfo.Version + " is up to date.",
                    "Appello Harness",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information);
            }
        }
        finally
        {
            _checkingUpdate = false;
        }
    }

    private void StartBackgroundUpdate(UpdateCheckResult result, string? installRoot)
    {
        _updateDownloading = true;
        _updateCts?.Dispose();
        _updateCts = new CancellationTokenSource();
        SetUpdateState(
            "downloading",
            result.LatestVersion,
            null,
            "Downloading Appello Harness " + result.LatestVersion + " in the background\u2026");
        NotifyUpdate(
            "Appello Harness",
            "Downloading update " + result.LatestVersion + " in the background. You can keep working; Appello will restart when the update is ready.",
            ToolTipIcon.Info);
        _ = RunBackgroundUpdateAsync(result, installRoot, _updateCts.Token);
    }

    private async Task RunBackgroundUpdateAsync(
        UpdateCheckResult result,
        string? installRoot,
        CancellationToken cancellationToken)
    {
        try
        {
            int? lastPercent = null;
            var progress = new Progress<UpdateProgress>(p =>
            {
                if (IsDisposed) return;
                if (p.Phase == "Downloading")
                {
                    int? percent = p.Total is > 0
                        ? (int)Math.Clamp(p.Bytes * 100 / p.Total.Value, 0, 100)
                        : null;
                    if (percent == lastPercent) return;
                    lastPercent = percent;
                    SetUpdateState(
                        "downloading",
                        result.LatestVersion,
                        percent,
                        "Downloading Appello Harness " + result.LatestVersion + " in the background" +
                        (percent is null ? "\u2026" : " \u2014 " + percent + "%"));
                }
                else if (p.Phase == "Verifying")
                {
                    SetUpdateState(
                        "verifying",
                        result.LatestVersion,
                        null,
                        "Verifying Appello Harness " + result.LatestVersion + "\u2026");
                }
                else if (p.Phase == "Ready")
                {
                    SetUpdateState(
                        "ready",
                        result.LatestVersion,
                        100,
                        "Update " + result.LatestVersion + " downloaded and verified. Installing\u2026");
                }
            });

            var installerPath = await Task.Run(
                () => UpdateDownloader.DownloadAndVerifyAsync(result, progress, cancellationToken),
                cancellationToken);
            if (cancellationToken.IsCancellationRequested || IsDisposed) return;

            SetUpdateState(
                "installing",
                result.LatestVersion,
                100,
                "Installing Appello Harness " + result.LatestVersion + " and restarting\u2026");
            NotifyUpdate(
                "Appello Harness",
                "Update " + result.LatestVersion + " is ready. Appello will restart to install it.",
                ToolTipIcon.Info);
            await Task.Delay(1800, cancellationToken);

            if (!UpdateInstaller.LaunchInstaller(installerPath, installRoot))
            {
                SetUpdateState(
                    "error",
                    result.LatestVersion,
                    null,
                    "The update downloaded, but the installer could not be started. Run it manually from " + installerPath);
                NotifyUpdate(
                    "Appello Harness",
                    "The update downloaded, but the installer could not be started.",
                    ToolTipIcon.Warning);
                return;
            }

            try { await _config.StopBridgeProcessAsync(); } catch { /* installer can still proceed */ }
            await Task.Delay(2500, cancellationToken);
            if (!IsDisposed)
            {
                _allowExit = true;
                Close();
            }
        }
        catch (OperationCanceledException)
        {
            SetUpdateState(null, null, null, null);
        }
        catch (Exception ex)
        {
            if (IsDisposed) return;
            SetUpdateState(
                "error",
                result.LatestVersion,
                null,
                "Update failed: " + ex.Message);
            NotifyUpdate(
                "Appello Harness",
                "Update failed: " + ex.Message,
                ToolTipIcon.Warning);
        }
        finally
        {
            if (!_allowExit) _updateDownloading = false;
        }
    }

    private void SetUpdateState(string? phase, string? version, int? percent, string? message)
    {
        _updateState = string.IsNullOrWhiteSpace(message)
            ? null
            : new
            {
                phase = phase ?? "",
                version = version ?? "",
                percent,
                message,
            };
        PostToWeb(new { type = "host:update-status", update = _updateState });
    }

    private void NotifyUpdate(string title, string message, ToolTipIcon icon)
    {
        try
        {
            _trayIcon.ShowBalloonTip(4000, title, message, icon);
        }
        catch
        {
            // Notifications are optional and may be disabled by the OS.
        }
    }

    private void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            // Only the bridge page served from our own loopback port may talk to
            // the shell; anything else (an embedded site, a stray frame) is ignored.
            var src = e.Source ?? string.Empty;
            var expected = "http://127.0.0.1:" + _config.Port;
            if (!src.StartsWith(expected, StringComparison.OrdinalIgnoreCase)) return;
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return;
            var type = JsonString(root, "type");
            if (type == "host:hello")
            {
                PostToWeb(new
                {
                    type = "host:capabilities",
                    desktop = true,
                    nativeBrowser = true,
                    remoteControl = true,
                    version = AppInfo.Version,
                    checkUpdatesOnStartup = _settings.CheckUpdatesOnStartup,
                    update = _updateState,
                });
                _rc?.SetArmedFromWatchdog();
                return;
            }
            if (type == "rc:arm")
            {
                _rc?.Arm(JsonString(root, "sessionFile"));
                return;
            }
            if (type == "rc:disarm")
            {
                _rc?.Disarm("user");
                return;
            }
            if (type == "rc:stop")
            {
                _rc?.Stop();
                return;
            }
            if (type == "update:set-check-on-startup")
            {
                _settings.CheckUpdatesOnStartup = JsonBool(root, "enabled");
                _settings.Save();
                return;
            }
            if (type == "update:check-now")
            {
                _ = CheckForUpdatesAsync(true);
                return;
            }
            if (type == "browser:layout")
            {
                ApplyNativeLayout(root);
                return;
            }
            var id = JsonString(root, "id");
            if (string.IsNullOrWhiteSpace(id)) return;
            switch (type)
            {
                case "browser:navigate":
                    _ = EnsureNativeBrowserAsync(id, JsonString(root, "url"));
                    break;
                case "browser:close":
                    CloseNativeBrowser(id);
                    break;
                case "browser:back":
                    if (_nativeBrowsers.TryGetValue(id, out var back) && back.Ready && back.View.CoreWebView2.CanGoBack)
                    {
                        back.View.CoreWebView2.GoBack();
                    }
                    break;
                case "browser:forward":
                    if (_nativeBrowsers.TryGetValue(id, out var forward) && forward.Ready && forward.View.CoreWebView2.CanGoForward)
                    {
                        forward.View.CoreWebView2.GoForward();
                    }
                    break;
            }
        }
        catch
        {
            // Malformed or unexpected page messages must not break the shell.
        }
    }

    private static string? JsonString(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private static double JsonNumber(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number &&
        value.TryGetDouble(out var number)
            ? number
            : 0;

    private static bool JsonBool(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.True;

    private void PostToWeb(object payload)
    {
        try
        {
            _web.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(payload));
        }
        catch
        {
            // The main UI may be navigating or closing.
        }
    }

    private async Task EnsureNativeBrowserAsync(string id, string? url)
    {
        if (_environment is null) return;
        if (!_nativeBrowsers.TryGetValue(id, out var state))
        {
            var view = new WebView2 { Visible = false };
            Controls.Add(view);
            view.BringToFront();
            state = new NativeBrowserState { View = view };
            _nativeBrowsers[id] = state;
            state.InitTask = InitializeNativeBrowserAsync(id, state);
        }
        if (!string.IsNullOrWhiteSpace(url))
        {
            if (state.Ready && state.View.CoreWebView2 is not null) state.View.CoreWebView2.Navigate(url);
            else state.PendingUrl = url;
        }
        if (state.Ready) ApplyNativeBounds(state);
        await state.InitTask;
    }

    private async Task InitializeNativeBrowserAsync(string id, NativeBrowserState state)
    {
        if (_environment is null) return;
        try
        {
            await state.View.EnsureCoreWebView2Async(_environment);
            var core = state.View.CoreWebView2;
            state.Ready = true;
            core.NewWindowRequested += (_, e) =>
            {
                e.Handled = true;
                OpenInDefaultBrowser(e.Uri);
            };
            core.NavigationStarting += (_, e) =>
            {
                PostToWeb(new { type = "browser:navigated", id, url = e.Uri });
            };
            core.DocumentTitleChanged += (_, _) =>
            {
                PostToWeb(new { type = "browser:title", id, title = core.DocumentTitle ?? "" });
            };
            if (!string.IsNullOrWhiteSpace(state.PendingUrl))
            {
                var pending = state.PendingUrl!;
                state.PendingUrl = null;
                core.Navigate(pending);
            }
            ApplyNativeBounds(state);
        }
        catch
        {
            // Native browser startup failed (for example a missing WebView2
            // runtime); the page-side proxy fallback still works.
        }
    }

    private void ApplyNativeLayout(JsonElement root)
    {
        var vw = JsonNumber(root, "vw");
        var vh = JsonNumber(root, "vh");
        foreach (var state in _nativeBrowsers.Values) state.WantsVisible = false;
        var seen = new HashSet<string>();
        if (root.TryGetProperty("items", out var items) && items.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in items.EnumerateArray())
            {
                var id = JsonString(item, "id");
                if (string.IsNullOrWhiteSpace(id) || !_nativeBrowsers.TryGetValue(id, out var state)) continue;
                seen.Add(id);
                state.Left = JsonNumber(item, "x");
                state.Top = JsonNumber(item, "y");
                state.Width = JsonNumber(item, "width");
                state.Height = JsonNumber(item, "height");
                state.ViewportWidth = vw;
                state.ViewportHeight = vh;
                state.WantsVisible = JsonBool(item, "visible");
                ApplyNativeBounds(state);
            }
        }
        foreach (var pair in _nativeBrowsers)
        {
            if (!seen.Contains(pair.Key)) ApplyNativeBounds(pair.Value);
        }
    }

    private void ApplyNativeBounds(NativeBrowserState state)
    {
        if (!state.Ready || !state.WantsVisible || !_web.Visible || _web.ClientSize.Width <= 0 || _web.ClientSize.Height <= 0 ||
            state.Width <= 1 || state.Height <= 1 || state.ViewportWidth <= 0 || state.ViewportHeight <= 0)
        {
            state.View.Visible = false;
            return;
        }
        var origin = PointToClient(_web.PointToScreen(Point.Empty));
        var scaleX = _web.ClientSize.Width / state.ViewportWidth;
        var scaleY = _web.ClientSize.Height / state.ViewportHeight;
        state.View.Bounds = new Rectangle(
            origin.X + (int)Math.Round(state.Left * scaleX),
            origin.Y + (int)Math.Round(state.Top * scaleY),
            Math.Max(1, (int)Math.Round(state.Width * scaleX)),
            Math.Max(1, (int)Math.Round(state.Height * scaleY)));
        state.View.Visible = true;
        state.View.BringToFront();
    }

    private void CloseNativeBrowser(string id)
    {
        if (!_nativeBrowsers.Remove(id, out var state)) return;
        try { Controls.Remove(state.View); } catch { /* ignore */ }
        try { state.View.Dispose(); } catch { /* ignore */ }
    }

    private void CloseAllNativeBrowsers()
    {
        foreach (var id in _nativeBrowsers.Keys.ToArray()) CloseNativeBrowser(id);
    }

    private async Task LoadBridgeAsync()
    {
        var deadline = DateTime.UtcNow.AddSeconds(75);
        while (!IsDisposed && DateTime.UtcNow < deadline)
        {
            if (await _config.IsBridgeUpAsync()) break;
            await Task.Delay(350);
        }

        if (IsDisposed) return;
        if (!await _config.IsBridgeUpAsync())
        {
            _status.Text =
                "Could not reach the pi bridge.\r\n\r\n" +
                "Start pi in the folder you want to work in, then reopen Appello Harness.";
            return;
        }

        _status.Text = "Loading interface...";
        try
        {
            var userData = Environment.GetEnvironmentVariable("APPELLO_WEBVIEW_DATA");
            if (string.IsNullOrWhiteSpace(userData))
            {
                userData = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "AppelloHarness",
                    "WebView2");
            }
            Directory.CreateDirectory(userData);
            var environment = await CoreWebView2Environment.CreateAsync(null, userData);
            await _web.EnsureCoreWebView2Async(environment);
            _environment = environment;
            _web.CoreWebView2.WebMessageReceived += OnWebMessage;
            _web.CoreWebView2.NavigationStarting += (_, _) =>
            {
                CloseAllNativeBrowsers();
                // A reload or navigation drops the arm: the page restarts unarmed.
                _rc?.Disarm("navigate", notifyPage: false);
            };

            _web.CoreWebView2.NewWindowRequested += (_, e) =>
            {
                e.Handled = true;
                OpenInDefaultBrowser(e.Uri);
            };

            _web.Source = new Uri(_config.BridgeUrl);
            _web.Visible = true;
            _status.Visible = false;
        }
        catch (Exception ex)
        {
            _status.Text =
                "The desktop shell needs the Microsoft Edge WebView2 Runtime.\r\n\r\n" +
                ex.Message;
        }
    }

    private static void OpenInDefaultBrowser(string uri)
    {
        try
        {
            if (Uri.TryCreate(uri, UriKind.Absolute, out var parsed) &&
                (parsed.Scheme == Uri.UriSchemeHttp || parsed.Scheme == Uri.UriSchemeHttps))
            {
                Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true });
            }
        }
        catch
        {
            // A failed external link should not disturb the agent window.
        }
    }
}
