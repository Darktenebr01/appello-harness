using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace AppelloHarness.Desktop;

/// <summary>
/// Synthesises mouse and keyboard input for the remote-control tools. Every call
/// is blocking for at most a few hundred milliseconds and must run off the UI
/// thread (the poll loop calls it from a background task).
/// </summary>
internal static class RcInput
{
    private const int WheelDeltaPerLine = 120;

    private static readonly Dictionary<string, int> NamedKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        ["enter"] = 0x0D, ["return"] = 0x0D,
        ["tab"] = 0x09,
        ["esc"] = 0x1B, ["escape"] = 0x1B,
        ["space"] = 0x20, ["spacebar"] = 0x20,
        ["backspace"] = 0x08, ["back"] = 0x08,
        ["delete"] = 0x2E, ["del"] = 0x2E,
        ["insert"] = 0x2D, ["ins"] = 0x2D,
        ["home"] = 0x24, ["end"] = 0x23,
        ["pageup"] = 0x21, ["pgup"] = 0x21, ["prior"] = 0x21,
        ["pagedown"] = 0x22, ["pgdn"] = 0x22, ["next"] = 0x22,
        ["up"] = 0x26, ["arrowup"] = 0x26,
        ["down"] = 0x28, ["arrowdown"] = 0x28,
        ["left"] = 0x25, ["arrowleft"] = 0x25,
        ["right"] = 0x27, ["arrowright"] = 0x27,
        ["printscreen"] = 0x2C, ["prtsc"] = 0x2C, ["snapshot"] = 0x2C,
        ["capslock"] = 0x14, ["numlock"] = 0x90, ["scrolllock"] = 0x91,
        ["pause"] = 0x13, ["apps"] = 0x5D, ["menu"] = 0x5D, ["contextmenu"] = 0x5D,
        ["ctrl"] = 0xA2, ["control"] = 0xA2,
        ["shift"] = 0xA0,
        ["alt"] = 0xA4,
        ["win"] = 0x5B, ["windows"] = 0x5B, ["meta"] = 0x5B, ["super"] = 0x5B,
        ["volumeup"] = 0xAF, ["volumedown"] = 0xAE, ["volumemute"] = 0xAD,
        ["nexttrack"] = 0xB0, ["prevtrack"] = 0xB1, ["playpause"] = 0xB3, ["stopmedia"] = 0xB2,
        ["plus"] = 0xBB, ["minus"] = 0xBD,
        ["comma"] = 0xBC, ["period"] = 0xBE, ["slash"] = 0xBF, ["backslash"] = 0xDC,
        ["semicolon"] = 0xBA, ["quote"] = 0xDE, ["backtick"] = 0xC0, ["grave"] = 0xC0,
        ["lbracket"] = 0xDB, ["rbracket"] = 0xDD,
        ["numpad0"] = 0x60, ["numpad1"] = 0x61, ["numpad2"] = 0x62, ["numpad3"] = 0x63,
        ["numpad4"] = 0x64, ["numpad5"] = 0x65, ["numpad6"] = 0x66, ["numpad7"] = 0x67,
        ["numpad8"] = 0x68, ["numpad9"] = 0x69,
        ["multiply"] = 0x6A, ["add"] = 0x6B, ["subtract"] = 0x6D, ["decimal"] = 0x6E, ["divide"] = 0x6F,
    };

    /// <summary>
    /// Virtual keys that need KEYEVENTF_EXTENDEDKEY to reach the right physical key
    /// (arrows, navigation cluster, numlock, printscreen, media keys).
    /// </summary>
    private static readonly HashSet<int> ExtendedKeys = new()
    {
        0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28,
        0x2C, 0x2D, 0x2E, 0x5B, 0x5C, 0x5D, 0x6F, 0x90,
        0xA3, 0xA5, 0xAD, 0xAE, 0xAF, 0xB0, 0xB1, 0xB2, 0xB3,
    };

    /// <summary>Moves the pointer to absolute virtual-screen coordinates.</summary>
    public static void MoveTo(int x, int y, int durationMs = 0)
    {
        if (durationMs <= 0)
        {
            RcWin32.SetCursorPos(x, y);
            return;
        }
        if (!RcWin32.GetCursorPos(out var start))
        {
            RcWin32.SetCursorPos(x, y);
            return;
        }
        var clamped = Math.Clamp(durationMs, 10, 5000);
        var steps = Math.Clamp(clamped / 12, 1, 150);
        var perStep = Math.Max(1, clamped / steps);
        for (var i = 1; i <= steps; i++)
        {
            var t = i / (double)steps;
            RcWin32.SetCursorPos(
                (int)Math.Round(start.X + (x - start.X) * t),
                (int)Math.Round(start.Y + (y - start.Y) * t));
            Thread.Sleep(perStep);
        }
        RcWin32.SetCursorPos(x, y);
    }

    /// <summary>Clicks a button at the current pointer position (or at x/y when given).</summary>
    public static void Click(string button, int count, int? x = null, int? y = null)
    {
        if (x.HasValue && y.HasValue) MoveTo(x.Value, y.Value);
        var (down, up) = ButtonFlags(button);
        var clicks = Math.Clamp(count, 1, 10);
        for (var i = 0; i < clicks; i++)
        {
            SendMouse(down);
            Thread.Sleep(20);
            SendMouse(up);
            if (i < clicks - 1) Thread.Sleep(60);
        }
    }

    /// <summary>Presses a button at <paramref name="from"/>, interpolates to <paramref name="to"/>, releases.</summary>
    public static void Drag(Point from, Point to, string button, int steps)
    {
        MoveTo(from.X, from.Y);
        Thread.Sleep(60);
        var (down, up) = ButtonFlags(button);
        SendMouse(down);
        Thread.Sleep(80);
        var total = Math.Clamp(steps <= 0 ? 12 : steps, 2, 150);
        for (var i = 1; i <= total; i++)
        {
            var t = i / (double)total;
            RcWin32.SetCursorPos(
                (int)Math.Round(from.X + (to.X - from.X) * t),
                (int)Math.Round(from.Y + (to.Y - from.Y) * t));
            Thread.Sleep(12);
        }
        SendMouse(up);
    }

    /// <summary>Scrolls the wheel (120 units per line) at the current or given position.</summary>
    public static void Scroll(int deltaLines, bool horizontal, int? x = null, int? y = null)
    {
        if (x.HasValue && y.HasValue) MoveTo(x.Value, y.Value);
        var flags = horizontal ? RcWin32.MOUSEEVENTF_HWHEEL : RcWin32.MOUSEEVENTF_WHEEL;
        var remaining = deltaLines * WheelDeltaPerLine;
        while (remaining != 0)
        {
            var chunk = Math.Sign(remaining) * Math.Min(Math.Abs(remaining), WheelDeltaPerLine * 3);
            SendMouse(flags, unchecked((uint)chunk));
            remaining -= chunk;
            Thread.Sleep(20);
        }
    }

    /// <summary>Types text as UTF-16 code units (KEYEVENTF_UNICODE), never as a key map.</summary>
    public static void TypeText(string text, int intervalMs = 12)
    {
        if (string.IsNullOrEmpty(text)) return;
        var delay = Math.Clamp(intervalMs, 0, 500);
        foreach (var unit in text)
        {
            if (unit == '\n' || unit == '\r') SendKey(0x0D, extended: false);
            else if (unit == '\t') SendKey(0x09, extended: false);
            else SendUnicode(unit);
            if (delay > 0) Thread.Sleep(delay);
        }
    }

    /// <summary>
    /// Presses a key combination written like "ctrl+shift+s", "enter", "alt+f4",
    /// "win+r", "ctrl+plus" or "f5".
    /// </summary>
    public static void PressCombo(string combo)
    {
        if (string.IsNullOrWhiteSpace(combo)) throw new ArgumentException("combo is empty");
        var raw = combo.Trim();
        var parts = raw
            .Split('+', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .ToList();
        // "ctrl++" splits into ["ctrl"]; the trailing '+' is the key itself.
        if (raw.EndsWith("+", StringComparison.Ordinal) && (parts.Count == 0 || parts[^1].Length != 1))
        {
            parts.Add("+");
        }
        if (parts.Count == 0) throw new ArgumentException("combo has no key: " + combo);

        var keyName = parts[^1];
        var modifiers = parts.Take(parts.Count - 1).ToList();

        var inputs = new List<RcWin32.INPUT>();
        var modifierKeys = new List<int>();
        foreach (var modifier in modifiers) modifierKeys.Add(ResolveModifier(modifier));
        var vk = ResolveVirtualKey(keyName);

        foreach (var modifierVk in modifierKeys) inputs.Add(KeyInput(modifierVk, up: false));
        inputs.Add(KeyInput(vk, up: false));
        inputs.Add(KeyInput(vk, up: true));
        for (var i = modifierKeys.Count - 1; i >= 0; i--) inputs.Add(KeyInput(modifierKeys[i], up: true));

        RcWin32.SendInput((uint)inputs.Count, inputs.ToArray(), Marshal.SizeOf<RcWin32.INPUT>());
    }

    // --- internals ------------------------------------------------------------

    private static int ResolveModifier(string name) =>
        name.Trim().ToLowerInvariant() switch
        {
            "ctrl" or "control" or "ctl" => 0xA2,
            "alt" => 0xA4,
            "shift" => 0xA0,
            "win" or "windows" or "meta" or "super" or "cmd" or "command" => 0x5B,
            _ => ResolveVirtualKey(name),
        };

    private static int ResolveVirtualKey(string name)
    {
        var key = name.Trim();
        if (key.Length == 1)
        {
            var upper = char.ToUpperInvariant(key[0]);
            if (upper >= 'A' && upper <= 'Z') return upper;
            if (upper >= '0' && upper <= '9') return upper;
        }
        if (NamedKeys.TryGetValue(key, out var named)) return named;
        if (Enum.TryParse<Keys>(key, ignoreCase: true, out var parsed) && parsed != Keys.None) return (int)parsed;
        throw new ArgumentException("unsupported key: " + name);
    }

    private static (uint Down, uint Up) ButtonFlags(string? button) =>
        (button ?? "left").Trim().ToLowerInvariant() switch
        {
            "right" => (RcWin32.MOUSEEVENTF_RIGHTDOWN, RcWin32.MOUSEEVENTF_RIGHTUP),
            "middle" => (RcWin32.MOUSEEVENTF_MIDDLEDOWN, RcWin32.MOUSEEVENTF_MIDDLEUP),
            _ => (RcWin32.MOUSEEVENTF_LEFTDOWN, RcWin32.MOUSEEVENTF_LEFTUP),
        };

    private static void SendMouse(uint flags, uint mouseData = 0)
    {
        var input = new RcWin32.INPUT
        {
            type = RcWin32.INPUT_MOUSE,
            u = new RcWin32.INPUTUNION
            {
                mi = new RcWin32.MOUSEINPUT
                {
                    dx = 0,
                    dy = 0,
                    mouseData = mouseData,
                    dwFlags = flags,
                    time = 0,
                    dwExtraInfo = 0,
                },
            },
        };
        RcWin32.SendInput(1, new[] { input }, Marshal.SizeOf<RcWin32.INPUT>());
    }

    private static RcWin32.INPUT KeyInput(int vk, bool up)
    {
        var flags = 0u;
        if (up) flags |= RcWin32.KEYEVENTF_KEYUP;
        if (ExtendedKeys.Contains(vk)) flags |= RcWin32.KEYEVENTF_EXTENDEDKEY;
        return new RcWin32.INPUT
        {
            type = RcWin32.INPUT_KEYBOARD,
            u = new RcWin32.INPUTUNION
            {
                ki = new RcWin32.KEYBDINPUT
                {
                    wVk = (ushort)vk,
                    wScan = 0,
                    dwFlags = flags,
                    time = 0,
                    dwExtraInfo = 0,
                },
            },
        };
    }

    private static void SendKey(int vk, bool extended)
    {
        var input = KeyInput(vk, up: false);
        if (extended) input.u.ki.dwFlags |= RcWin32.KEYEVENTF_EXTENDEDKEY;
        RcWin32.SendInput(1, new[] { input }, Marshal.SizeOf<RcWin32.INPUT>());
        var release = KeyInput(vk, up: true);
        if (extended) release.u.ki.dwFlags |= RcWin32.KEYEVENTF_EXTENDEDKEY;
        RcWin32.SendInput(1, new[] { release }, Marshal.SizeOf<RcWin32.INPUT>());
    }

    private static void SendUnicode(char unit)
    {
        var inputs = new[]
        {
            new RcWin32.INPUT
            {
                type = RcWin32.INPUT_KEYBOARD,
                u = new RcWin32.INPUTUNION
                {
                    ki = new RcWin32.KEYBDINPUT
                    {
                        wVk = 0,
                        wScan = unit,
                        dwFlags = RcWin32.KEYEVENTF_UNICODE,
                        time = 0,
                        dwExtraInfo = 0,
                    },
                },
            },
            new RcWin32.INPUT
            {
                type = RcWin32.INPUT_KEYBOARD,
                u = new RcWin32.INPUTUNION
                {
                    ki = new RcWin32.KEYBDINPUT
                    {
                        wVk = 0,
                        wScan = unit,
                        dwFlags = RcWin32.KEYEVENTF_UNICODE | RcWin32.KEYEVENTF_KEYUP,
                        time = 0,
                        dwExtraInfo = 0,
                    },
                },
            },
        };
        RcWin32.SendInput(2, inputs, Marshal.SizeOf<RcWin32.INPUT>());
    }
}
