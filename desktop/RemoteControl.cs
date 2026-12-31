using System.Diagnostics;
using System.Drawing;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace AppelloHarness.Desktop;

/// <summary>
/// Owns the remote-control arm state of the desktop shell: the minted nonce, the
/// poll loop, the tool executor, the kill switches and the audit trail.
/// Everything lives in memory only — nothing about an arm is ever persisted, so
/// closing the app, a reload or a lock drops it for good.
/// </summary>
internal sealed class RcManager : IDisposable
{
    /// <summary>RegisterHotKey id for the Ctrl+Alt+Q kill switch (WM_HOTKEY wParam).</summary>
    public const int HotKeyId = 0xB001;

    private const int MaxExecuted = 60;
    private const int PollIntervalMs = 150;
    private const int PollTimeoutSeconds = 40;
    private const int ResultTimeoutSeconds = 10;
    private const int VkQ = 0x51;

    private static readonly HashSet<string> DeniedProcesses = new(StringComparer.OrdinalIgnoreCase)
    {
        "1password", "bitwarden", "keepass", "keepassxc", "lastpass", "dashlane", "roboform",
        "consent", "logonui", "lockapp", "taskmgr", "regedit", "credentialui", "securityhealthhost",
    };

    private static readonly string[] DeniedTitleParts =
    {
        "windows security", "user account control",
    };

    private readonly BridgeConfig _config;
    private readonly Action<object> _postToWeb;
    private readonly Control _ui;
    private readonly Action<string, string>? _notify;
    private readonly HttpClient _http = new() { Timeout = Timeout.InfiniteTimeSpan };
    private readonly object _gate = new();
    private readonly object _auditGate = new();
    private readonly System.Windows.Forms.Timer? _escTimer;

    private bool _armed;
    private bool _arming;
    private bool _disposed;
    private string? _nonce;
    private string? _sessionFile;
    private DateTime _armedAt;
    private DateTime _lastActivity;
    private int _executed;
    private int _generation;
    private CancellationTokenSource? _pollCts;
    private Task? _pollTask;
    private bool _escWasDown;
    private DateTime _lastEscAt = DateTime.MinValue;
    private nint _hotKeyHwnd;
    private bool _hotKeyRegistered;

    public RcManager(
        BridgeConfig config,
        Action<object> postToWeb,
        Control uiInvoker,
        Action<string, string>? notify = null)
    {
        _config = config;
        _postToWeb = postToWeb;
        _ui = uiInvoker;
        _notify = notify;
        try
        {
            _escTimer = new System.Windows.Forms.Timer { Interval = 50 };
            _escTimer.Tick += (_, _) => PollEscTick();
        }
        catch
        {
            _escTimer = null;
        }
        try
        {
            Microsoft.Win32.SystemEvents.SessionSwitch += OnSessionSwitch;
        }
        catch
        {
            // Session events are optional; the hot key and Esc still work.
        }
    }

    public bool IsArmed
    {
        get { lock (_gate) return _armed; }
    }

    public string? SessionFile
    {
        get { lock (_gate) return _sessionFile; }
    }

    public DateTime ArmedAtUtc => _armedAt;

    public DateTime LastActivityUtc => _lastActivity;

    /// <summary>True while the background poll task is still running.</summary>
    public bool Polling => _pollTask is { IsCompleted: false };

    // --- arm / disarm ---------------------------------------------------------

    /// <summary>Starts an arm on the bridge; state is only set once the bridge accepted the nonce.</summary>
    public void Arm(string? sessionFile)
    {
        _ = ArmAsync(sessionFile);
    }

    /// <summary>
    /// Turns remote control off. Local state (and the poll loop) is cleared before
    /// anything is reported, so a late result can never be executed after STOP.
    /// </summary>
    public void Disarm(string reason, bool notifyPage = true)
    {
        CancellationTokenSource? cts;
        bool wasArmed;
        lock (_gate)
        {
            _generation++;
            _arming = false;
            wasArmed = _armed;
            _armed = false;
            _nonce = null;
            _sessionFile = null;
            _executed = 0;
            cts = _pollCts;
            _pollCts = null;
        }
        try { cts?.Cancel(); } catch { /* already disposed */ }
        try { cts?.Dispose(); } catch { /* already disposed */ }
        StopEscWatch();
        if (wasArmed) _ = PostDisarmAsync();
        if (notifyPage) PostState(false, null, reason);
    }

    /// <summary>The page's STOP bar.</summary>
    public void Stop() => Disarm("stop");

    /// <summary>
    /// Re-asserts the current in-memory arm state to the page. Used as a watchdog
    /// when the page asks again (arm while already armed) or after a reconnect, so
    /// the UI always follows the shell and never a local flag.
    /// </summary>
    public void SetArmedFromWatchdog()
    {
        PostState(IsArmed, SessionFile, null);
    }

    /// <summary>Ctrl+Alt+Q (WM_HOTKEY).</summary>
    public void HandleHotkey()
    {
        if (IsArmed) Disarm("hotkey");
    }

    /// <summary>Edge-detects Esc twice inside one second while armed.</summary>
    public void PollEscTick()
    {
        if (!IsArmed)
        {
            _escWasDown = false;
            _lastEscAt = DateTime.MinValue;
            return;
        }
        var down = (RcWin32.GetAsyncKeyState(RcWin32.VK_ESCAPE) & 0x8000) != 0;
        if (down && !_escWasDown)
        {
            var now = DateTime.UtcNow;
            if (_lastEscAt != DateTime.MinValue && (now - _lastEscAt).TotalMilliseconds <= 1000)
            {
                _lastEscAt = DateTime.MinValue;
                _escWasDown = true;
                Disarm("esc");
                return;
            }
            _lastEscAt = now;
        }
        _escWasDown = down;
    }

    // --- hot key --------------------------------------------------------------

    /// <summary>Registers Ctrl+Alt+Q on the form window; call once the handle exists.</summary>
    public void InstallHotKey(nint hwnd)
    {
        try
        {
            if (hwnd == 0) return;
            if (_hotKeyRegistered && _hotKeyHwnd == hwnd) return;
            RemoveHotKey();
            _hotKeyHwnd = hwnd;
            _hotKeyRegistered = RcWin32.RegisterHotKey(
                hwnd,
                HotKeyId,
                RcWin32.MOD_CONTROL | RcWin32.MOD_ALT,
                VkQ);
        }
        catch
        {
            _hotKeyRegistered = false;
        }
    }

    /// <summary>Releases the global hot key (form close).</summary>
    public void RemoveHotKey()
    {
        try
        {
            if (_hotKeyRegistered && _hotKeyHwnd != 0) RcWin32.UnregisterHotKey(_hotKeyHwnd, HotKeyId);
        }
        catch
        {
            // The window may already be gone.
        }
        _hotKeyRegistered = false;
    }

    // --- arm internals --------------------------------------------------------

    private async Task ArmAsync(string? sessionFile)
    {
        int generation;
        string nonce;
        lock (_gate)
        {
            if (_disposed || _armed || _arming)
            {
                generation = -1;
                nonce = string.Empty;
            }
            else
            {
                _arming = true;
                nonce = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
                generation = ++_generation;
            }
        }
        if (generation < 0)
        {
            if (IsArmed) PostState(true, SessionFile, null);
            return;
        }

        var session = string.IsNullOrWhiteSpace(sessionFile) ? null : sessionFile!.Trim();
        var accepted = false;
        try
        {
            try { accepted = await PostArmAsync(nonce, session).ConfigureAwait(false); }
            catch { accepted = false; }

            if (!accepted)
            {
                lock (_gate) _arming = false;
                PostState(false, null, "bridge");
                return;
            }

            CancellationTokenSource? pollCts = null;
            var raced = false;
            lock (_gate)
            {
                _arming = false;
                raced = _disposed || _generation != generation;
                if (!raced)
                {
                    _armed = true;
                    _nonce = nonce;
                    _sessionFile = session;
                    _armedAt = DateTime.UtcNow;
                    _lastActivity = _armedAt;
                    _executed = 0;
                    _pollCts = new CancellationTokenSource();
                    pollCts = _pollCts;
                }
            }
            if (raced || pollCts is null)
            {
                // A disarm raced the arm; tear the bridge arm down again.
                _ = PostDisarmAsync();
                return;
            }

            PostState(true, session, null);
            Notify(
                "Remote control armed",
                "The AI can control this PC. Press Ctrl+Alt+Q or Esc twice, or click STOP, to take back control.");
            StartEscWatch();
            _pollTask = Task.Run(() => PollLoopAsync(pollCts.Token));
        }
        catch
        {
            lock (_gate) _arming = false;
        }
    }

    private async Task PollLoopAsync(CancellationToken token)
    {
        while (!token.IsCancellationRequested)
        {
            string? nonce;
            lock (_gate)
            {
                if (!_armed) return;
                nonce = _nonce;
            }
            if (string.IsNullOrEmpty(nonce)) return;

            int status;
            string body;
            try
            {
                (status, body) = await PollOnceAsync(nonce!, token).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch
            {
                if (!await PauseAsync(400, token).ConfigureAwait(false)) return;
                continue;
            }

            if (status == 204)
            {
                if (!await PauseAsync(PollIntervalMs, token).ConfigureAwait(false)) return;
                continue;
            }
            if (status == 401 || status == 403)
            {
                Disarm("disarmed");
                return;
            }
            if (status < 200 || status >= 300)
            {
                if (!await PauseAsync(400, token).ConfigureAwait(false)) return;
                continue;
            }

            string? id = null;
            string? tool = null;
            var args = default(JsonElement);
            try
            {
                using var document = JsonDocument.Parse(body);
                var root = document.RootElement;
                if (root.ValueKind == JsonValueKind.Object)
                {
                    id = JsonString(root, "id");
                    tool = JsonString(root, "tool");
                    if (root.TryGetProperty("args", out var rawArgs) && rawArgs.ValueKind == JsonValueKind.Object)
                    {
                        args = rawArgs.Clone();
                    }
                }
            }
            catch
            {
                continue;
            }
            if (string.IsNullOrEmpty(id) || string.IsNullOrEmpty(tool)) continue;

            var argsJson = args.ValueKind == JsonValueKind.Object ? args.GetRawText() : "{}";
            RcExecResult result;
            try
            {
                result = Execute(tool!, args, argsJson);
            }
            catch (Exception ex)
            {
                result = RcExecResult.Fail(ex.Message);
            }

            try { await PostResultAsync(id!, result, token).ConfigureAwait(false); }
            catch { /* the bridge drops the arm anyway */ }

            if (ExecutedCount > MaxExecuted)
            {
                Disarm("budget");
                return;
            }
        }
    }

    private async Task<(int Status, string Body)> PollOnceAsync(string nonce, CancellationToken token)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromSeconds(PollTimeoutSeconds));
        using var request = new HttpRequestMessage(HttpMethod.Get, BuildUrl("rc_poll"));
        request.Headers.TryAddWithoutValidation("X-RC-Nonce", nonce);
        using var response = await _http
            .SendAsync(request, HttpCompletionOption.ResponseContentRead, timeout.Token)
            .ConfigureAwait(false);
        var status = (int)response.StatusCode;
        var body = status == 204
            ? string.Empty
            : await response.Content.ReadAsStringAsync(timeout.Token).ConfigureAwait(false);
        return (status, body);
    }

    private static async Task<bool> PauseAsync(int milliseconds, CancellationToken token)
    {
        try
        {
            await Task.Delay(milliseconds, token).ConfigureAwait(false);
            return true;
        }
        catch
        {
            return false;
        }
    }

    // --- executor -------------------------------------------------------------

    private int ExecutedCount
    {
        get { lock (_gate) return _executed; }
    }

    private RcExecResult Execute(string tool, JsonElement args, string argsJson)
    {
        string? session;
        lock (_gate) session = _sessionFile;

        if (TryBlockedForeground(out var blocked))
        {
            Audit(session, tool, argsJson, false);
            return RcExecResult.Fail("blocked_window: " + blocked);
        }
        if (IsForegroundElevated())
        {
            Audit(session, tool, argsJson, false);
            return RcExecResult.Fail("elevated_window_blocked");
        }

        lock (_gate)
        {
            _executed++;
            _lastActivity = DateTime.UtcNow;
        }

        try
        {
            var data = Dispatch(tool, args);
            Audit(session, tool, argsJson, true);
            return RcExecResult.Success(data);
        }
        catch (Exception ex)
        {
            Audit(session, tool, argsJson, false);
            return RcExecResult.Fail(ex.Message);
        }
    }

    private object? Dispatch(string tool, JsonElement args)
    {
        switch (tool)
        {
            case "rc_screen_capture":
                return RcCapture.Capture(
                    JsonInt(args, "monitor", 0),
                    JsonString(args, "format"),
                    JsonInt(args, "quality", 85),
                    JsonInt(args, "downscale", 1));

            case "rc_mouse_move":
                {
                    var x = JsonIntRequired(args, "x");
                    var y = JsonIntRequired(args, "y");
                    var duration = Math.Clamp(JsonInt(args, "duration_ms", 0), 0, 5000);
                    RcInput.MoveTo(x, y, duration);
                    return Ack(("x", x), ("y", y));
                }

            case "rc_mouse_click":
                {
                    var button = (JsonString(args, "button") ?? "left").Trim().ToLowerInvariant();
                    var count = Math.Clamp(JsonInt(args, "count", 1), 1, 10);
                    RcInput.Click(button, count, JsonIntOptional(args, "x"), JsonIntOptional(args, "y"));
                    return Ack(("button", button), ("count", count));
                }

            case "rc_mouse_drag":
                {
                    var from = JsonPoint(args, "from") ?? throw new ArgumentException("rc_mouse_drag requires from");
                    var to = JsonPoint(args, "to") ?? throw new ArgumentException("rc_mouse_drag requires to");
                    var button = (JsonString(args, "button") ?? "left").Trim().ToLowerInvariant();
                    var steps = Math.Clamp(JsonInt(args, "steps", 12), 2, 150);
                    RcInput.Drag(from, to, button, steps);
                    return Ack(("button", button), ("steps", steps));
                }

            case "rc_mouse_scroll":
                {
                    var lines = JsonIntRequired(args, "delta_lines");
                    var horizontal = JsonBool(args, "horizontal");
                    RcInput.Scroll(lines, horizontal, JsonIntOptional(args, "x"), JsonIntOptional(args, "y"));
                    return Ack(("delta_lines", lines), ("horizontal", horizontal));
                }

            case "rc_keyboard_type":
                {
                    var text = JsonString(args, "text") ?? throw new ArgumentException("rc_keyboard_type requires text");
                    var interval = Math.Clamp(JsonInt(args, "interval_ms", 12), 0, 500);
                    RcInput.TypeText(text, interval);
                    return Ack(("length", text.Length));
                }

            case "rc_keyboard_key":
                {
                    var combo = JsonString(args, "combo") ?? throw new ArgumentException("rc_keyboard_key requires combo");
                    RcInput.PressCombo(combo);
                    return Ack(("combo", combo));
                }

            case "rc_clipboard_get":
                return Ack(("text", ReadClipboard()));

            case "rc_clipboard_set":
                {
                    var text = JsonString(args, "text") ?? throw new ArgumentException("rc_clipboard_set requires text");
                    WriteClipboard(text);
                    return Ack(("length", text.Length));
                }

            default:
                throw new ArgumentException("unknown_tool: " + tool);
        }
    }

    private static Dictionary<string, object?> Ack(params (string Key, object? Value)[] pairs)
    {
        var result = new Dictionary<string, object?> { ["ok"] = true };
        foreach (var (key, value) in pairs) result[key] = value;
        return result;
    }

    private string ReadClipboard() => OnUiThread(() =>
    {
        try
        {
            return System.Windows.Forms.Clipboard.ContainsText()
                ? System.Windows.Forms.Clipboard.GetText()
                : string.Empty;
        }
        catch
        {
            return string.Empty;
        }
    });

    private void WriteClipboard(string text) => OnUiThread(() =>
    {
        try { System.Windows.Forms.Clipboard.SetText(text); } catch { /* clipboard busy */ }
        return true;
    });

    private T OnUiThread<T>(Func<T> action)
    {
        if (_ui.IsDisposed) throw new InvalidOperationException("ui_unavailable");
        if (_ui.IsHandleCreated && _ui.InvokeRequired) return (T)_ui.Invoke(action)!;
        return action();
    }

    // --- guards ---------------------------------------------------------------

    private static bool TryBlockedForeground(out string name)
    {
        name = string.Empty;
        try
        {
            var hwnd = RcWin32.GetForegroundWindow();
            if (hwnd == 0) return false;
            RcWin32.GetWindowThreadProcessId(hwnd, out var pid);
            var processName = string.Empty;
            if (pid != 0)
            {
                try
                {
                    using var process = Process.GetProcessById((int)pid);
                    processName = (process.ProcessName ?? string.Empty).Trim().ToLowerInvariant();
                }
                catch
                {
                    // The process may have exited between the two calls.
                }
            }
            if (processName.Length > 0 && DeniedProcesses.Contains(processName))
            {
                name = processName;
                return true;
            }
            var title = RcWin32.GetWindowTitle(hwnd);
            if (title.Length > 0)
            {
                var lower = title.ToLowerInvariant();
                foreach (var part in DeniedTitleParts)
                {
                    if (lower.Contains(part, StringComparison.Ordinal))
                    {
                        name = title;
                        return true;
                    }
                }
            }
            return false;
        }
        catch
        {
            return false;
        }
    }

    private static bool IsForegroundElevated()
    {
        try
        {
            var hwnd = RcWin32.GetForegroundWindow();
            if (hwnd == 0) return false;
            RcWin32.GetWindowThreadProcessId(hwnd, out var pid);
            if (pid == 0) return true;
            var handle = RcWin32.OpenProcess(RcWin32.PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
            if (handle == 0) return true; // cannot inspect it, so assume the worst
            try
            {
                return RcWin32.IsProcessElevated(handle) ?? true;
            }
            finally
            {
                RcWin32.CloseHandle(handle);
            }
        }
        catch
        {
            return true;
        }
    }

    // --- audit ----------------------------------------------------------------

    private void Audit(string? sessionFile, string tool, string argsJson, bool ok)
    {
        try
        {
            var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(argsJson ?? "{}"))).ToLowerInvariant();
            var record = new Dictionary<string, object?>
            {
                ["ts"] = DateTime.UtcNow.ToString("o"),
                ["sessionFile"] = sessionFile,
                ["tool"] = tool,
                ["argsHash"] = hash,
                ["ok"] = ok,
            };
            var line = JsonSerializer.Serialize(record);
            var folder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                ".pi",
                "agent");
            Directory.CreateDirectory(folder);
            var file = Path.Combine(folder, "remote-control-" + DateTime.Now.ToString("yyyy-MM-dd") + ".jsonl");
            lock (_auditGate) File.AppendAllText(file, line + "\n", Encoding.UTF8);
        }
        catch
        {
            // Audit failures must never break a tool call.
        }
    }

    // --- http -----------------------------------------------------------------

    private string BuildUrl(string route)
    {
        var baseUrl = _config.BridgeBaseUrl;
        var token = _config.TokenValue;
        return string.IsNullOrWhiteSpace(token)
            ? baseUrl + route
            : baseUrl + route + "?token=" + Uri.EscapeDataString(token!);
    }

    private async Task<bool> PostArmAsync(string nonce, string? sessionFile)
    {
        var json = JsonSerializer.Serialize(new Dictionary<string, object?>
        {
            ["nonce"] = nonce,
            ["sessionFile"] = sessionFile,
        });
        using var content = new StringContent(json, Encoding.UTF8, "application/json");
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        using var response = await _http.PostAsync(BuildUrl("rc_arm"), content, timeout.Token).ConfigureAwait(false);
        return response.IsSuccessStatusCode;
    }

    private async Task PostDisarmAsync()
    {
        try
        {
            using var content = new StringContent("{}", Encoding.UTF8, "application/json");
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(6));
            using var response = await _http.PostAsync(BuildUrl("rc_disarm"), content, timeout.Token).ConfigureAwait(false);
        }
        catch
        {
            // The bridge clears its own arm on idle / shutdown anyway.
        }
    }

    private async Task PostResultAsync(string id, RcExecResult result, CancellationToken token)
    {
        var json = JsonSerializer.Serialize(new Dictionary<string, object?>
        {
            ["id"] = id,
            ["ok"] = result.Ok,
            ["data"] = result.Data,
            ["error"] = result.Error,
        });
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromSeconds(ResultTimeoutSeconds));
        using var content = new StringContent(json, Encoding.UTF8, "application/json");
        using var response = await _http.PostAsync(BuildUrl("rc_result"), content, timeout.Token).ConfigureAwait(false);
    }

    // --- state / notify -------------------------------------------------------

    private void PostState(bool armed, string? sessionFile, string? reason)
    {
        var message = new Dictionary<string, object?>
        {
            ["type"] = "rc:state",
            ["armed"] = armed,
            ["sessionFile"] = sessionFile,
        };
        if (!string.IsNullOrEmpty(reason)) message["reason"] = reason;
        PostWeb(message);
    }

    private void PostWeb(object payload)
    {
        try
        {
            if (_ui.IsDisposed) return;
            if (_ui.IsHandleCreated && _ui.InvokeRequired)
            {
                _ui.BeginInvoke((Action)(() => PostWebOnUi(payload)));
                return;
            }
            PostWebOnUi(payload);
        }
        catch
        {
            // The UI may be navigating or closing.
        }
    }

    private void PostWebOnUi(object payload)
    {
        try { _postToWeb(payload); } catch { /* ignore */ }
    }

    private void Notify(string title, string body)
    {
        if (_notify is null) return;
        try
        {
            if (_ui.IsDisposed) return;
            if (_ui.IsHandleCreated && _ui.InvokeRequired)
            {
                _ui.BeginInvoke((Action)(() => NotifyOnUi(title, body)));
                return;
            }
            NotifyOnUi(title, body);
        }
        catch
        {
            // Balloons are optional.
        }
    }

    private void NotifyOnUi(string title, string body)
    {
        try { _notify?.Invoke(title, body); } catch { /* ignore */ }
    }

    private void StartEscWatch()
    {
        try
        {
            _escWasDown = false;
            _lastEscAt = DateTime.MinValue;
            var timer = _escTimer;
            if (timer is null) return;
            if (_ui.IsHandleCreated && _ui.InvokeRequired) _ui.BeginInvoke((Action)(() => StartTimer(timer)));
            else StartTimer(timer);
        }
        catch
        {
            // Without the timer the hot key and STOP still disarm.
        }
    }

    private static void StartTimer(System.Windows.Forms.Timer timer)
    {
        try { timer.Start(); } catch { /* ignore */ }
    }

    private void StopEscWatch()
    {
        try
        {
            var timer = _escTimer;
            if (timer is null) return;
            if (_ui.IsHandleCreated && _ui.InvokeRequired) _ui.BeginInvoke((Action)(() => StopTimer(timer)));
            else StopTimer(timer);
        }
        catch
        {
            // ignore
        }
    }

    private static void StopTimer(System.Windows.Forms.Timer timer)
    {
        try { timer.Stop(); } catch { /* ignore */ }
    }

    private void OnSessionSwitch(object sender, Microsoft.Win32.SessionSwitchEventArgs e)
    {
        try
        {
            if (IsArmed) Disarm("lock");
        }
        catch
        {
            // ignore
        }
    }

    // --- json helpers ---------------------------------------------------------

    private static string? JsonString(JsonElement element, string name)
    {
        if (element.ValueKind != JsonValueKind.Object) return null;
        if (!element.TryGetProperty(name, out var value)) return null;
        return value.ValueKind == JsonValueKind.String ? value.GetString() : null;
    }

    private static bool JsonBool(JsonElement element, string name) =>
        element.ValueKind == JsonValueKind.Object &&
        element.TryGetProperty(name, out var value) &&
        value.ValueKind == JsonValueKind.True;

    private static int? JsonIntOptional(JsonElement element, string name)
    {
        if (element.ValueKind != JsonValueKind.Object) return null;
        if (!element.TryGetProperty(name, out var value)) return null;
        if (value.ValueKind == JsonValueKind.Number && value.TryGetDouble(out var number))
        {
            return (int)Math.Round(number);
        }
        return null;
    }

    private static int JsonInt(JsonElement element, string name, int fallback) =>
        JsonIntOptional(element, name) ?? fallback;

    private static int JsonIntRequired(JsonElement element, string name) =>
        JsonIntOptional(element, name) ?? throw new ArgumentException("missing argument: " + name);

    private static Point? JsonPoint(JsonElement element, string name)
    {
        if (element.ValueKind != JsonValueKind.Object) return null;
        if (!element.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.Object) return null;
        var x = JsonIntOptional(value, "x");
        var y = JsonIntOptional(value, "y");
        if (x is null || y is null) return null;
        return new Point(x.Value, y.Value);
    }

    // --- lifecycle ------------------------------------------------------------

    public void Dispose()
    {
        try { Disarm("exit", notifyPage: false); } catch { /* ignore */ }
        lock (_gate) _disposed = true;
        try { Microsoft.Win32.SystemEvents.SessionSwitch -= OnSessionSwitch; } catch { /* ignore */ }
        try
        {
            _escTimer?.Stop();
            _escTimer?.Dispose();
        }
        catch
        {
            // ignore
        }
        RemoveHotKey();
        try { _http.Dispose(); } catch { /* ignore */ }
    }

    private sealed class RcExecResult
    {
        public bool Ok { get; private init; }
        public object? Data { get; private init; }
        public string? Error { get; private init; }

        public static RcExecResult Success(object? data) => new() { Ok = true, Data = data };

        public static RcExecResult Fail(string error) => new() { Ok = false, Error = error };
    }
}
