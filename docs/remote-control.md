# Remote control (monitor button)

The monitor button in the chat composer bar — next to **New chats inherit memory** — arms
remote control for the current chat. While armed, the agent can look at your screen and
drive the mouse and keyboard on your behalf.

## Using it

- **Arm**: click the monitor button. The button turns red and the bar shows
  **AI can control your PC** with a **STOP** button. The desktop app must be running the
  updated shell; in a plain browser the button stays disabled.
- **Disarm** (any of these, instant):
  - click **STOP** in the chat bar,
  - press **Esc twice** within one second,
  - press the global hotkey **Ctrl+Alt+Q**,
  - the agent turn ends, you abort, 5 minutes pass with no remote-control call,
    Windows locks or you switch sessions, the page reloads, or the app exits.
- The armed state is **memory only** — it is never written to disk and is off after a restart.

## Tools the agent gets while armed

| Tool | Arguments |
|---|---|
| `rc_screen_capture` | `{monitor?, format?:"jpeg"\|"png", quality?, downscale?}` — returns the image + geometry + cursor |
| `rc_mouse_move` | `{x, y, duration_ms?}` |
| `rc_mouse_click` | `{x?, y?, button?:"left"\|"right"\|"middle", count?}` |
| `rc_mouse_drag` | `{from:{x,y}, to:{x,y}, button?, steps?}` |
| `rc_mouse_scroll` | `{x?, y?, delta_lines, horizontal?}` |
| `rc_keyboard_type` | `{text, interval_ms?}` |
| `rc_keyboard_key` | `{combo}` e.g. `ctrl+shift+s`, `enter`, `alt+f4` |
| `rc_clipboard_get` / `rc_clipboard_set` | `{}` / `{text}` |

Coordinates are **native physical pixels of the captured monitor** (the numbers
`rc_screen_capture` reports). `monitor` is 0 = primary (default), then monitors
left-to-right / top-to-bottom; `monitors` lists their bounds. Capture keeps the last 3
images; a capture returns one JPEG (q85) by default.

## Safety

- The arm gate is **unconditional** — it does not depend on the session permission mode
  (it still refuses in Read Only mode).
- **Approval cards**: pressing Enter/Return, Alt+F4, Ctrl+W, Ctrl+Q, Win+R, or reading the
  clipboard asks on a Yes/No card in the chat first.
- **Denylist**: password managers (1Password, Bitwarden, KeePass, …), UAC (`consent`),
  LogonUI/LockApp, Task Manager, regedit, Credential UI and "Windows Security" windows are
  refused (`blocked_window`); capture is refused while one is foreground.
- **Elevated windows** return `elevated_window_blocked` (UIPI would silently swallow input).
- **60 actions per arm** and 5 minutes idle → auto-disarm.
- **Audit**: one JSON line per executed action in `~/.pi/agent/remote-control-<date>.jsonl`
  (`ts, sessionFile, tool, argsHash, ok`) — write-only, never fed back to the model.
- The bridge binds **127.0.0.1** by default (`PI_REMOTE_HOST=0.0.0.0` to expose to the LAN),
  `/cmd` rejects cross-origin and opaque-origin requests, and the in-app browser iframe no
  longer shares the bridge origin (so a page you peek at cannot call `/cmd`).

## Not supported

- UAC / secure desktop prompts, the lock screen, elevated windows (see-only), and
  password fields inside normal apps are not detected (denylist processes cover them).
- Plain-browser UI (no desktop shell) cannot arm remote control.
- The agent needs a vision-capable model to read screenshots.

## Verifying

`node --experimental-strip-types tools/rc-smoke.mjs` — loads the extension with a mocked
`pi` in a temp env and checks the routes, tool gate, round trip, approvals, step budget and
auto-disarm over HTTP. It exits `0` with `RC SMOKE: 11 checks passed`.

The C# shell builds with `dotnet build desktop/AppelloHarness.Desktop.csproj -c Release --no-restore`.
