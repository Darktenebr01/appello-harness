using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace AppelloHarness.Desktop;

internal sealed class MainForm : Form
{
    private readonly BridgeConfig _config;
    private readonly WebView2 _web = new();
    private readonly Label _status = new();
    private readonly string? _startingFolder;

    public MainForm(BridgeConfig config, string? startingFolder)
    {
        _config = config;
        _startingFolder = startingFolder;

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
        Width = 1440;
        Height = 900;
        MinimumSize = new Size(900, 600);
        StartPosition = FormStartPosition.CenterScreen;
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

        Shown += async (_, _) => await LoadBridgeAsync();
        FormClosed += (_, _) =>
        {
            try { _web.Dispose(); } catch { /* already disposed */ }
        };
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        ApplyDarkTitleBar();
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
            var userData = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "AppelloHarness",
                "WebView2");
            Directory.CreateDirectory(userData);
            var environment = await CoreWebView2Environment.CreateAsync(null, userData);
            await _web.EnsureCoreWebView2Async(environment);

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
