using System.Diagnostics;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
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
    public string? InstallerName { get; init; }
    public string? InstallerUrl { get; init; }
    public string? InstallerSha256Url { get; init; }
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
            string? installerName = null;
            string? installerUrl = null;
            string? installerSha256Url = null;
            var latestText = tag.Trim().TrimStart('v', 'V');
            var expectedInstaller = "AppelloHarness-Setup-" + latestText + ".exe";
            if (root.TryGetProperty("assets", out var assetsElement) &&
                assetsElement.ValueKind == JsonValueKind.Array)
            {
                foreach (var asset in assetsElement.EnumerateArray())
                {
                    if (!asset.TryGetProperty("name", out var nameElement) ||
                        nameElement.ValueKind != JsonValueKind.String)
                    {
                        continue;
                    }
                    var name = nameElement.GetString() ?? "";
                    if (name != expectedInstaller && name != expectedInstaller + ".sha256") continue;
                    if (!asset.TryGetProperty("browser_download_url", out var downloadElement) ||
                        downloadElement.ValueKind != JsonValueKind.String)
                    {
                        continue;
                    }
                    var downloadUrl = downloadElement.GetString() ?? "";
                    if (name == expectedInstaller)
                    {
                        installerName = name;
                        installerUrl = downloadUrl;
                    }
                    else
                    {
                        installerSha256Url = downloadUrl;
                    }
                }
            }
            return new UpdateCheckResult
            {
                LatestVersion = tag.Trim().TrimStart('v', 'V'),
                ReleaseUrl = releaseUrl,
                IsNewer = latest > current,
                InstallerName = installerName,
                InstallerUrl = installerUrl,
                InstallerSha256Url = installerSha256Url,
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

internal sealed class UpdateProgress
{
    public required string Phase { get; init; }
    public long Bytes { get; init; }
    public long? Total { get; init; }
}

internal static class UpdateDownloader
{
    public static async Task<string> DownloadAndVerifyAsync(
        UpdateCheckResult result,
        IProgress<UpdateProgress>? progress,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(result.InstallerName) ||
            string.IsNullOrWhiteSpace(result.InstallerUrl) ||
            string.IsNullOrWhiteSpace(result.InstallerSha256Url))
        {
            throw new InvalidOperationException("The latest release does not include a Windows installer and checksum.");
        }

        var installerUri = ValidateReleaseUrl(result.InstallerUrl);
        var checksumUri = ValidateReleaseUrl(result.InstallerSha256Url);
        var safeName = Path.GetFileName(result.InstallerName);
        if (!SafelyNamedInstaller(result.InstallerName, safeName))
        {
            throw new InvalidOperationException("The release installer has an unexpected filename.");
        }

        var updatesDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "AppelloHarness",
            "updates");
        Directory.CreateDirectory(updatesDir);
        var targetPath = Path.Combine(updatesDir, safeName);
        var tempPath = targetPath + ".download";
        using var http = new HttpClient { Timeout = TimeSpan.FromMinutes(20) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("AppelloHarness/" + AppInfo.Version);

        var verified = false;
        try
        {
            using (var response = await http.GetAsync(installerUri, HttpCompletionOption.ResponseHeadersRead, cancellationToken))
            {
                response.EnsureSuccessStatusCode();
                var total = response.Content.Headers.ContentLength;
                await using var input = await response.Content.ReadAsStreamAsync(cancellationToken);
                await using var output = new FileStream(
                    tempPath,
                    FileMode.Create,
                    FileAccess.Write,
                    FileShare.None,
                    81920,
                    useAsync: true);
                var buffer = new byte[81920];
                long received = 0;
                int read;
                while ((read = await input.ReadAsync(buffer.AsMemory(0, buffer.Length), cancellationToken)) > 0)
                {
                    await output.WriteAsync(buffer.AsMemory(0, read), cancellationToken);
                    received += read;
                    progress?.Report(new UpdateProgress
                    {
                        Phase = "Downloading",
                        Bytes = received,
                        Total = total,
                    });
                }
            }

            progress?.Report(new UpdateProgress
            {
                Phase = "Verifying",
                Bytes = new FileInfo(tempPath).Length,
                Total = new FileInfo(tempPath).Length,
            });
            var expected = await ReadReleaseChecksumAsync(http, checksumUri, cancellationToken);
            string actual;
            await using (var file = new FileStream(
                tempPath,
                FileMode.Open,
                FileAccess.Read,
                FileShare.Read,
                81920,
                useAsync: true))
            {
                var hash = await SHA256.HashDataAsync(file, cancellationToken);
                actual = Convert.ToHexString(hash);
            }
            if (!string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidDataException("The downloaded installer did not match the GitHub release checksum.");
            }

            File.Move(tempPath, targetPath, overwrite: true);
            verified = true;
            progress?.Report(new UpdateProgress
            {
                Phase = "Ready",
                Bytes = new FileInfo(targetPath).Length,
                Total = new FileInfo(targetPath).Length,
            });
            return targetPath;
        }
        finally
        {
            if (!verified)
            {
                try { File.Delete(tempPath); } catch { /* best-effort cleanup */ }
            }
        }
    }

    private static Uri ValidateReleaseUrl(string value)
    {
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri) ||
            uri.Scheme != Uri.UriSchemeHttps ||
            !uri.Host.Equals("github.com", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException("The release download URL is not a GitHub HTTPS URL.");
        }
        return uri;
    }

    private static bool SafelyNamedInstaller(string original, string safe)
    {
        return !string.IsNullOrWhiteSpace(safe) &&
               string.Equals(original, safe, StringComparison.Ordinal) &&
               safe.StartsWith("AppelloHarness-Setup-", StringComparison.OrdinalIgnoreCase) &&
               safe.EndsWith(".exe", StringComparison.OrdinalIgnoreCase);
    }

    private static async Task<string> ReadReleaseChecksumAsync(
        HttpClient http,
        Uri checksumUri,
        CancellationToken cancellationToken)
    {
        using var response = await http.GetAsync(checksumUri, cancellationToken);
        response.EnsureSuccessStatusCode();
        var text = await response.Content.ReadAsStringAsync(cancellationToken);
        var token = text.Trim().Split(new[] { ' ', '\t', '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
        if (token is null || token.Length != 64 || token.Any(ch => !Uri.IsHexDigit(ch)))
        {
            throw new InvalidDataException("The release checksum file is malformed.");
        }
        return token;
    }
}

internal static class UpdateInstaller
{
    public static string DefaultInstallRoot => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
        "pi-remote");

    public static bool TryGetInstallRoot(out string installRoot)
    {
        installRoot = "";
        var exePath = Environment.ProcessPath;
        if (string.IsNullOrWhiteSpace(exePath)) return false;
        var exeDir = Path.GetDirectoryName(exePath);
        if (string.IsNullOrWhiteSpace(exeDir)) return false;
        var candidate = Directory.GetParent(Path.TrimEndingDirectorySeparator(exeDir))?.FullName;
        if (string.IsNullOrWhiteSpace(candidate)) return false;
        if (!File.Exists(Path.Combine(candidate, "desktop", "AppelloHarness.exe")) ||
            !File.Exists(Path.Combine(candidate, "installer", "uninstall.ps1")))
        {
            return false;
        }
        installRoot = candidate;
        return true;
    }

    public static bool LaunchInstaller(string installerPath, string? installRoot)
    {
        try
        {
            var arguments = "--silent --wait-pid " + Environment.ProcessId + " --launch-app";
            if (!string.IsNullOrWhiteSpace(installRoot))
            {
                arguments = "--silent --remote-dir " + Quote(installRoot) +
                            " --wait-pid " + Environment.ProcessId +
                            " --launch-app";
            }
            var psi = new ProcessStartInfo
            {
                FileName = installerPath,
                Arguments = arguments,
                UseShellExecute = false,
                CreateNoWindow = true,
                WorkingDirectory = Path.GetDirectoryName(installerPath) ?? Path.GetTempPath(),
            };
            return Process.Start(psi) is not null;
        }
        catch
        {
            return false;
        }
    }

    private static string Quote(string value)
    {
        return "\"" + value.Replace("\"", "\\\"") + "\"";
    }
}
