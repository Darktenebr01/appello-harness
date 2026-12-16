using System.Diagnostics;
using System.Net.Http;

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
        var psi = new ProcessStartInfo
        {
            FileName = "cmd.exe",
            Arguments = "/k title Appello Harness Agent && pi",
            WorkingDirectory = folder,
            UseShellExecute = true,
            WindowStyle = ProcessWindowStyle.Minimized,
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
