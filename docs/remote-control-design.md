# Remote Control (Monitor) — Design Proposal (for approval)

Status: **proposal only — no code written yet.**

## 1. What the feature is

A **monitor-icon toggle in the composer bar**, immediately before "New chats inherit memory".

- **OFF (default)** — nothing changes; the agent has no remote-control tools.
- **Click → ON (armed for this chat only)** — the pill turns into a red **"AI can control your PC"** indicator with a **STOP** button; the window border glows; tray balloon appears.
- While armed, the agent gets tools to **see the screen** (screenshot returned as an image to the model) and to **act**: move mouse, click, drag, scroll, type text, press key combos, clipboard.
- **Disarms instantly** on: STOP, Esc pressed twice within 1 s, global hotkey (Ctrl+Alt+Q), agent turn end (`agent_end`), abort, 5 minutes with no rc tool call, Windows lock/session switch, WebView reload, app exit.
- Armed state is **never written to disk** — re-arming always needs a fresh click.
- **Desktop app only.** In a plain browser the button is disabled ("remote control needs the desktop app").

## 2. Architecture — shell owns the state, bridge only relays

```
agent (pi) → rc_* tools in pi-remote bridge
                   │  queue + await result
                   ▼
   bridge HTTP:  POST /rc_arm        ← desktop shell (mints nonce, token auth)
                 GET  /rc_poll        ← shell long-poll, X-RC-Nonce header
                 POST /rc_result      ← shell returns result
                   ▲
   page → shell: chrome.webview.postMessage   rc:arm / rc:disarm / rc:stop
   shell → page: PostToWeb                    rc:state / rc:approval_request
```

- **The C# shell (`desktop/`) owns the armed state and does ALL Win32 work** (P/Invoke: `SendInput`, `SetCursorPos`, `BitBlt`/`PrintWindow`; no new NuGet).
- On arm the shell mints an in-memory 32-byte **nonce**; only requests carrying it are accepted by the bridge. The page never sees the nonce.
- The bridge (LLM-influenced) can only *ask*; the shell validates `e.Source`, message schema and the active arm before touching input.
- Capture returns JPEG/PNG + `{width, height, scale, monitor, cursor}`; coordinates are **native physical pixels of the captured monitor** (per-monitor DPI v2 aware).
- Kill-switch lives in the shell → works even if the bridge hangs.
- `/version` `features` gains `"remote-control"` while a shell arm is live.

### Agent tools (v1, prefix `rc_`)

| Tool | Args | Returns |
|---|---|---|
| `rc_screen_capture` | `{monitor?, format?, quality?, downscale?}` | image attachment + geometry (images pruned to last 3) |
| `rc_mouse_move` | `{x, y, duration_ms?}` | `{}` |
| `rc_mouse_click` | `{x?, y?, button, count?}` | `{}` |
| `rc_mouse_drag` | `{from:{x,y}, to:{x,y}, button?, steps?}` | `{}` |
| `rc_mouse_scroll` | `{x?, y?, delta_lines, horizontal?}` | `{}` |
| `rc_keyboard_type` | `{text, interval_ms?}` | `{}` (refuses password fields) |
| `rc_keyboard_key` | `{combo}` e.g. `ctrl+shift+s`, `enter` | `{}` |
| `rc_clipboard_get` / `rc_clipboard_set` | `{}` / `{text}` | text |

Later (v1.1): `rc_window_list`, `rc_ui_find` (UI Automation element lookup → click by name).

## 3. What Skydive is and what we take from it

**Skydive = OpenAI's computer-use feature in the ChatGPT desktop app** (announced 14 Dec 2026; Windows added 18 Dec 2026). It streams live video+audio of the desktop into the model, acts while you talk, draws click-target overlays, has on-screen Stop, **Esc twice**, pause-on-user-input, review gates, and bills by wall-clock (50–500 credits/min, Pro/Business Premium only).

**v1 takes the proven, cheaper loop** (Anthropic computer use / Windows-Skydive style): screenshot → model tool call → action → screenshot, coordinate space = screenshot pixels, image pruning. **Skydive's continuous video streaming is a later phase (P6)** — it is a much bigger build (frame transport, audio, billing).

From the open-source blueprint `github.com/DollarAkshay/Windows-Skydive` we copy: capture one monitor as JPEG q85 at native resolution with optional downscale; native physical-pixel coordinates with scale reporting; monitor ordering; focus-change guard (reject action if active window changed unexpectedly); Esc handling; 30-day logs.

## 4. Safety model

Cards on the table (from the security review):

- **The existing `tool_call` permission gate is skipped in the default `"full"` permission mode** (`pi-remote.ts:1013, 1593-1596, 1893`). The rc-arm check must be **unconditional**, placed before that early return. Never add rc tools to SAFE_TOOLS.
- **Existing hole that must be fixed first:** `/web` proxy serves remote pages from the bridge origin with cookie auth; the iframe sandbox has `allow-same-origin allow-scripts` (inert) → any page the agent peeks could `fetch('/cmd')`. With remote control that becomes physical input. Fix: re-origin/sandbox `/web` + `Origin`/`Sec-Fetch-Site` check on `/cmd`, and **default bind 127.0.0.1** (currently `0.0.0.0`). Shell `OnWebMessage` also lacks an `e.Source` check.
- **Prompt injection is the main risk**: a web page/README/tool output telling the agent "click Approve / type the token" now has physical effect. Controls below are the answer.

Controls (v1 defaults):
1. **Two-key gate**: arm (shell-owned, per-chat, in-memory, never persisted) **and** unconditional `tool_call` deny for `rc_*` without the arm.
2. **Per-chat ephemeral**: auto-off at `agent_end`, abort, 5 min idle, lock/session switch, WebView reload, shell exit; no settings persistence.
3. **Kill switch**: on-screen STOP, double-Esc, global hotkey Ctrl+Alt+Q — implemented in the shell (works if bridge is dead).
4. **Visible state**: red indicator + STOP in the composer, window border flash, tray balloon; the toggle reflects the shell's state, not a browser preference.
5. **Approval gates**: separate confirm card for dangerous targets — key combos paired with Enter after typing, clicks whose target text matches `pay|buy|order|send|submit|delete|remove|confirm|allow|install|sign out|password|bank|transfer`, or window titles matching; **password fields refuse typing**.
6. **Denylist (hard)**: Windows Security/UAC consent, LogonUI, password managers (1Password/Bitwarden/KeePass), banking, regedit, Task Manager; screenshots blank denylisted windows; actions on them return `blocked_window`.
7. **No elevation, ever**. UIPI silently blocks input to elevated windows (SendInput reports success) → shell detects and returns `elevated_window_blocked`.
8. **Step budget** (60 actions per arm) + **audit log** `~/.pi/agent/remote-control-<date>.jsonl` (ts, session, tool, args hash, ok; write-only, never fed to prompts).

**Hard limits, stated honestly:** UAC secure desktop cannot be automated; elevated windows are see-only (UIPI); lock screen/screensaver; password fields; DPI/multi-monitor mapping; focus theft; needs a **vision-capable model**.

## 5. Phases

| Phase | Scope | Files | Gate |
|---|---|---|---|
| **P0** security prereqs | `/web` same-origin fix, `/cmd` Origin check, loopback bind default, unconditional `rc_*` deny in `tool_call` before full-mode return | pi-remote.ts, web/index.html | proxied page fetch('/cmd') → 403; rc denied with permissionMode=full |
| **P1** shell rc core | `RemoteControl.cs` state+nonce+executor, `RcInput.cs` SendInput/SetCursorPos, `RcCapture.cs` screen capture, `/rc_arm` `/rc_poll` `/rc_result` protocol, `OnWebMessage` `rc:*` + `e.Source` validation, auto-off hooks | desktop/*.cs | click arrives at target; capture returns native-res JPEG; armed state gone on exit |
| **P2** UI | monitor button in `.formside` (styled like icon buttons 796-808/857-862), armed pill + STOP, `rc:state` sync, disabled in browser, `/version` feature flag | web/index.html | state round-trips; reload/switch disarms; STOP < 100 ms |
| **P3** tools | `rc_*` registered, queue to shell via bridge, schema validation, image result, approval round-trip | product/extensions/rc-tools.ts | "open Notepad and type hello" works while armed, `remote_control_off` when not |
| **P4** safety | denylist, approval cards, audit log, step budget, idle/lock auto-off, screenshot redaction, elevated detection | rc-tools.ts, desktop | each guard passes security checklist |
| **P5** tests+docs | `scripts/rc-smoke.mjs` end-to-end, state-machine/coordinate unit tests, `docs/remote-control.md` | scripts/, docs/ | smoke exits 0; docs complete |
| **P6** (optional) | Skydive-parity streaming, UIA tools (`rc_window_list`, `rc_ui_find`), pause-on-user-input | — | later |

Everything is inert until armed; reverting the UI kills the feature without migrations.

## 6. Decisions to lock before coding

1. **Approval UX**: per dangerous-action confirm card (recommended) vs fully autonomous while armed (denylist only)?
2. **Budget/timeout** per arm: default 60 actions / 5 min idle?
3. **Screenshot scope**: all monitors with `monitor` arg, primary default?
4. **Global hotkey**: Ctrl+Alt+Q?
5. **Loopback default**: bind 127.0.0.1 unless `PI_REMOTE_HOST` set (will stop phone/LAN access unless set) — OK?
6. **Audit retention**: 30 days in `~/.pi/agent/`?
7. **v1 scope**: screenshot+mouse+keyboard only (recommended) or include UIA/window tools now?
8. **Vision**: confirm the models you use accept image input for screenshots.
