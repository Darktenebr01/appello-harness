using System.Net.Http;
using System.Reflection;
using System.Text.Json;

namespace AppelloHarness.Desktop;

internal static class AppInfo
{
    private static string? _version;

    public static string Version
    {
        get
        {
            if (_version is not null) return _version;
            try
            {
                using var stream = Assembly.GetExecutingAssembly()
                    .GetManifestResourceStream("AppelloHarness.VERSION");
                if (stream is not null)
                {
                    using var reader = new StreamReader(stream);
                    var version = reader.ReadToEnd().Trim();
                    if (version.Length > 0) return _version = version;
                }
            }
            catch
            {
                // Fall back to the assembly version if the embedded file is unavailable.
            }
            return _version = Assembly.GetExecutingAssembly().GetName().Version?.ToString(3) ?? "0.0.0";
        }
    }
}

internal sealed class DesktopSettings
{
    public bool CheckUpdatesOnStartup { get; set; } = true;

    private static string FilePath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "AppelloHarness",
        "settings.json");

    public static DesktopSettings Load()
    {
        try
        {
            if (!File.Exists(FilePath)) return new DesktopSettings();
            using var doc = JsonDocument.Parse(File.ReadAllText(FilePath));
            if (doc.RootElement.TryGetProperty("checkUpdatesOnStartup", out var prop) &&
                (prop.ValueKind == JsonValueKind.True || prop.ValueKind == JsonValueKind.False))
            {
                return new DesktopSettings { CheckUpdatesOnStartup = prop.GetBoolean() };
            }
        }
        catch
        {
            // Bad or missing settings fall back to the defaults.
        }
        return new DesktopSettings();
    }

    public void Save()
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(FilePath)!);
            var json = JsonSerializer.Serialize(
                new { checkUpdatesOnStartup = CheckUpdatesOnStartup },
                new JsonSerializerOptions { WriteIndented = true });
            File.WriteAllText(FilePath, json + Environment.NewLine);
        }
        catch
        {
            // A failed preference save should not interrupt the app.
        }
    }
}

internal sealed class UpdateCheckResult
{
    public required string LatestVersion { get; init; }
    public required string ReleaseUrl { get; init; }
    public bool IsNewer { get; init; }
}

internal sealed class UpdateChecker
{
    public const string ReleasesUrl = "https://github.com/Darktenebr01/appello-harness/releases/latest";
    private static readonly HttpClient Http = CreateClient();

    private static HttpClient CreateClient()
    {
        var http = new HttpClient { Timeout = TimeSpan.FromSeconds(8) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("AppelloHarness/" + AppInfo.Version);
        http.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
        return http;
    }

    public static async Task<UpdateCheckResult?> CheckAsync(CancellationToken cancellationToken = default)
    {
        try
        {
            using var response = await Http.GetAsync(
                "https://api.github.com/repos/Darktenebr01/appello-harness/releases/latest",
                cancellationToken);
            if (!response.IsSuccessStatusCode) return null;
            using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
            using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken);
            var root = doc.RootElement;
            if (!root.TryGetProperty("tag_name", out var tagElement) || tagElement.ValueKind != JsonValueKind.String)
            {
                return null;
            }
            var tag = tagElement.GetString() ?? "";
            var latest = ParseVersion(tag);
            var current = ParseVersion(AppInfo.Version);
            if (latest is null || current is null) return null;
            var releaseUrl = root.TryGetProperty("html_url", out var urlElement) &&
                             urlElement.ValueKind == JsonValueKind.String &&
                             !string.IsNullOrWhiteSpace(urlElement.GetString())
                ? urlElement.GetString()!
                : ReleasesUrl;
            return new UpdateCheckResult
            {
                LatestVersion = tag.Trim().TrimStart('v', 'V'),
                ReleaseUrl = releaseUrl,
                IsNewer = latest > current,
            };
        }
        catch
        {
            return null;
        }
    }

    private static Version? ParseVersion(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var text = value.Trim().TrimStart('v', 'V');
        var cut = text.IndexOfAny(new[] { '-', '+' });
        if (cut >= 0) text = text[..cut];
        var parts = text.Split('.');
        if (parts.Length < 2 || parts.Length > 4) return null;
        var numbers = new int[4];
        for (var i = 0; i < parts.Length; i++)
        {
            if (!int.TryParse(parts[i], out numbers[i]) || numbers[i] < 0) return null;
        }
        return new Version(numbers[0], numbers[1], numbers[2], numbers[3]);
    }
}
