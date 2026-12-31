using System.Diagnostics;
using System.Net.Http;
using System.Text.Json;

namespace AppelloHarness.Desktop;

/// <summary>
/// Locates the local pi-remote bridge and starts pi when it is not running.
/// Environment overrides match the bridge: PI_CODING_AGENT_DIR, PI_REMOTE_PORT,
/// PI_REMOTE_TOKEN and PI_LAUNCHERS_DIR.
/// </summary>
internal sealed class BridgeConfig
{
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(2) };
    private readonly string? _explicitToken;

    public BridgeConfig()
    {
        Port = int.TryParse(Environment.GetEnvironmentVariable("PI_REMOTE_PORT"), out var port) && port > 0
            ? port
            : 8420;

        var agentEnv = Environment.GetEnvironmentVariable("PI_CODING_AGENT_DIR");
        AgentDir = !string.IsNullOrWhiteSpace(agentEnv)
            ? agentEnv!
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".pi", "agent");

        var launchersEnv = Environment.GetEnvironmentVariable("PI_LAUNCHERS_DIR");
        LaunchersDir = !string.IsNullOrWhiteSpace(launchersEnv)
            ? launchersEnv!
            : Path.Combine(AgentDir, "launchers");

        _explicitToken = Environment.GetEnvironmentVariable("PI_REMOTE_TOKEN");
    }

    public int Port { get; }
    public string AgentDir { get; }
    public string LaunchersDir { get; }

    private string? Token
    {
        get
        {
            if (!string.IsNullOrWhiteSpace(_explicitToken)) return _explicitToken;
            try
            {
                var token = File.ReadAllText(Path.Combine(AgentDir, "pi-remote-token")).Trim();
                return token.Length > 0 ? token : null;
            }
            catch
            {
                return null;
            }
        }
    }

    /// <summary>Loopback base URL of the bridge, without the token query.</summary>
    public string BridgeBaseUrl => $"http://127.0.0.1:{Port}/";

    /// <summary>The bridge token, for callers outside this class (remote control).</summary>
    public string? TokenValue => Token;

    public string BridgeUrl
    {
        get
        {
            var token = Token;
            return token is null
                ? $"http://127.0.0.1:{Port}/"
                : $"http://127.0.0.1:{Port}/?token={Uri.EscapeDataString(token)}";
        }
    }

    public async Task<bool> IsBridgeUpAsync()
    {
        var token = Token;
        if (string.IsNullOrWhiteSpace(token)) return false;
        try
        {
            using var res = await _http.GetAsync(
                $"http://127.0.0.1:{Port}/version?token={Uri.EscapeDataString(token)}");
            return res.IsSuccessStatusCode;
        }
        catch
        {
            return false;
        }
    }

    public async Task<bool> IsBridgeCompatibleAsync()
    {
        var token = Token;
        if (string.IsNullOrWhiteSpace(token)) return false;
        try
        {
            using var res = await _http.GetAsync(
                $"http://127.0.0.1:{Port}/version?token={Uri.EscapeDataString(token)}");
            if (res.IsSuccessStatusCode)
            {
                var text = await res.Content.ReadAsStringAsync();
                using var doc = JsonDocument.Parse(text);
                if (doc.RootElement.TryGetProperty("features", out var features) &&
                    features.ValueKind == JsonValueKind.Array)
                {
                    foreach (var feature in features.EnumerateArray())
                    {
                        if (feature.ValueKind == JsonValueKind.String &&
                            feature.GetString() == "terminal") return true;
                    }
                }
            }
        }
        catch
        {
            // Fall back to probing the terminal asset below.
        }
        try
        {
            // 1.4.0 bridges lack the feature list but already serve the
            // terminal asset route; only pre-1.4 bridges return 404 here.
            using var probe = new HttpClient { Timeout = TimeSpan.FromSeconds(8) };
            using var res = await probe.GetAsync(
                $"http://127.0.0.1:{Port}/vendor/xterm.js?token={Uri.EscapeDataString(token)}",
                HttpCompletionOption.ResponseHeadersRead);
            return res.IsSuccessStatusCode;
        }
        catch
        {
            return false;
        }
    }

    public async Task<bool> StopBridgeProcessAsync()
    {
        var pid = FindListeningPid(Port);
        if (pid <= 0) return false;
        try
        {
            using var proc = Process.GetProcessById(pid);
            if (!proc.ProcessName.StartsWith("node", StringComparison.OrdinalIgnoreCase)) return false;
            proc.Kill();
            for (var i = 0; i < 50 && !proc.HasExited; i++) await Task.Delay(100);
        }
        catch
        {
            return false;
        }
        for (var i = 0; i < 50; i++)
        {
            if (!await IsBridgeUpAsync()) return true;
            await Task.Delay(200);
        }
        return false;
    }

    private static int FindListeningPid(int port)
    {
        try
        {
            var psi = new ProcessStartInfo("netstat.exe", "-ano -p tcp")
            {
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true,
            };
            using var proc = Process.Start(psi);
            if (proc is null) return 0;
            var output = proc.StandardOutput.ReadToEnd();
            proc.WaitForExit(5000);
            foreach (var raw in output.Split('\n'))
            {
                var parts = raw.Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length < 5 || !parts[0].Equals("TCP", StringComparison.OrdinalIgnoreCase)) continue;
                if (!parts[1].EndsWith(":" + port, StringComparison.Ordinal)) continue;
                if (int.TryParse(parts[^1], out var pid) && pid > 0) return pid;
            }
        }
        catch
        {
            // Fall through to the caller's retry message.
        }
        return 0;
    }

    public string? LoadLastFolder()
    {
        try
        {
            var file = LastFolderFile;
            if (!File.Exists(file)) return null;
            var folder = File.ReadAllText(file).Trim();
            return Directory.Exists(folder) ? folder : null;
        }
        catch
        {
            return null;
        }
    }

    public void SaveLastFolder(string folder)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(LastFolderFile)!);
            File.WriteAllText(LastFolderFile, folder);
        }
        catch
        {
            // A missing last-folder file only costs the next prompt its default.
        }
    }

    private static string LastFolderFile =>
        Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "AppelloHarness",
            "last-folder.txt");

    public void StartPi(string folder)
    {
        // Run pi inside a pseudo-console owned by the host-terminal helper.
        // The pi TUI is streamed into the harness workspace (same connected
        // session as the left chat), with no external console window.
        var helper = Path.Combine(AgentDir, "terminal", "host-pty.mjs");
        var nodePty = Path.Combine(AgentDir, "terminal", "node_modules", "node-pty");
        if (File.Exists(helper) && Directory.Exists(nodePty))
        {
            try
            {
                var helperPsi = new ProcessStartInfo
                {
                    FileName = "node",
                    Arguments = "\"" + helper + "\"",
                    WorkingDirectory = folder,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden,
                };
                helperPsi.Environment["APPELLO_HOST_TERMINAL_PORT"] = (Port + 1).ToString();
                Process.Start(helperPsi);
                return;
            }
            catch
            {
                // Fall through to the plain hidden launch when node or the
                // helper is unavailable.
            }
        }
        var psi = new ProcessStartInfo
        {
            FileName = "cmd.exe",
            Arguments = "/c title Appello Harness Agent && pi",
            WorkingDirectory = folder,
            UseShellExecute = true,
            WindowStyle = ProcessWindowStyle.Hidden,
        };
        Process.Start(psi);
    }

    public static bool PiCommandLooksAvailable()
    {
        var path = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (var part in path.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
        {
            var dir = part.Trim().Trim('"');
            if (dir.Length == 0) continue;
            foreach (var name in new[] { "pi.cmd", "pi.exe", "pi.bat" })
            {
                try
                {
                    if (File.Exists(Path.Combine(dir, name))) return true;
                }
                catch
                {
                    // Ignore malformed PATH entries.
                }
            }
        }

        var known = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            ".pi", "agent", "bin", "pi.cmd");
        return File.Exists(known);
    }
}
