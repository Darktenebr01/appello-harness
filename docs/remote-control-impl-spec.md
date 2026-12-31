# Remote Control — implementation contract (v1)

Approved decisions: confirm cards for dangerous actions; 60 actions / 5 min idle per arm;
primary monitor default (all monitors selectable); global hotkey Ctrl+Alt+Q; bridge binds
127.0.0.1 by default; audit 30 days; v1 tools = screenshot + mouse + keyboard + clipboard;
vision models OK. Nothing may be persisted for the armed state.

File ownership (one lane per file set, no overlap):
- **Lane A** `product/extensions/pi-remote.ts`
- **Lane B** `desktop/*.cs` (incl. `BridgeConfig.cs`, `MainForm.cs`, new `RemoteControl*.cs`)
- **Lane C** `web/index.html`

## 1. Page ↔ Shell messages (WebView2 `chrome.webview`)

Page → shell (via existing `wsPostHost`):
- `{type:"rc:arm", sessionFile:string|null}`
- `{type:"rc:disarm"}`
- `{type:"rc:stop"}` (same as disarm, shell-first)

Shell → page (via existing `PostToWeb`):
- `{type:"rc:state", armed:boolean, sessionFile:string|null, reason?:string}` — sent after every
  state change, and once right after the `host:capabilities` reply (page load).
- `host:capabilities` gains `remoteControl: true`.

Page rules: monitor button enabled only when `hostCaps.desktop && hostCaps.remoteControl`;
armed UI follows `rc:state` only (never a local flag); `rc:arm` on click when off; `rc:disarm` on
click when on; `rc:stop` from the STOP bar; sends `rc:disarm` on `session_switched` while armed;
an SSE event `rc_state {armed:false}` (worker auto-disarm) also sends `rc:disarm`.

## 2. Bridge HTTP routes (token auth is the existing global check)

Shared state (on `SHARED` from the extension's globalThis store):
`SHARED.rc = { arm: null | {nonce, sessionFile, at, last, steps}, queue: [], inflight: Map<id,port>,
waiters: Map<id,{resolve,reject}>, approvals: Map<id,(allow)=>void> }`

Constants: `RC_IDLE_MS = 5*60*1000`, `RC_MAX_STEPS = 60`, `RC_TIMEOUT_MS = 30000`,
`RC_APPROVAL_TIMEOUT_MS = 180000`.

`rcActiveArm()`: returns arm if `now - arm.last <= RC_IDLE_MS` (and `now - arm.at` idle check when steps has not advanced? use last, updated at arm time and per tool), else clears it (reason "idle") and returns null.

Routes (add in `handleRequest`, next to `/web_activity`):
- `POST /rc_arm` body `{nonce, sessionFile}` → require non-empty nonce (string ≤128);
  set arm `{nonce, sessionFile: sessionFile||activeSessionFile(), at, last, steps:0}`; clear queue & inflight.
  If `!MULTI_SESSION_CHILD`: `const w = sessionWorkerForFile(arm.sessionFile); if (w?.ready) postWorkerCmd(w, {type:"rc_arm", nonce, sessionFile: arm.sessionFile});`
  → 204.
- `POST /rc_disarm` → capture the arm's sessionFile, `rcClear("user")`; if `!MULTI_SESSION_CHILD` and a
  worker matches that sessionFile → `postWorkerCmd(w, {type:"rc_disarm"})`; → 204.
- `POST /rc_request` body `{id, tool, args, port}` → if no active arm → 409 JSON;
  else `queue.push({id, tool, args, port, at})` (cap 50, drop oldest), `inflight.set(id, port)` → 204.
- `GET /rc_poll` header `x-rc-nonce` → if no active arm or header ≠ arm.nonce → 403 JSON
  `{ok:false,error:"not_armed"}`; if queue non-empty → shift it, `arm.last = Date.now()`,
  `arm.steps = arm.steps`(no change here) → 200 JSON `{ok:true,id,tool,args}`; else 204.
- `POST /rc_result` body `{id, ok, data, error}` → `port = inflight.get(id)`, delete; deliver via
  `handleCmd({type:"rc_result", id, ok, data, error})` when `port === PORT`, else `workerRequest(worker, "/cmd", "POST", JSON.stringify(...), 5000)`
  for the worker with that port → 204.

`rcClear(reason)`: if `arm` was set → arm=null, queue=[], inflight.clear(), reject all waiters with
`Remote control was turned off`, `broadcast({type:"rc_state", armed:false, reason})`.

`handleCmd` switch cases (near `set_session_memory_autocarry`):
- `rc_arm` → set arm from rec (nonce, sessionFile, at/last now, steps 0) — the worker side.
- `rc_disarm` → rcClear("user") (no broadcast loop needed; keep it simple).
- `rc_result` → waiter = SHARED.rc.waiters.get(rec.id); delete; ok ? resolve(rec.data) : reject(Error(rec.error)).
- `rc_approval` → `const a = SHARED.rc.approvals.get(String(rec.id)); if (a) a(!!rec.allow);`

Worker spawn env (`spawn(... args, env ...)` around the `PI_REMOTE_PORT` block ~line 3277): add
`APPELLO_PARENT_PORT: String(PORT)`.

## 3. Agent tools (registered in the existing `anyPi.registerTool` block)

All executed through one helper `rcCallTool(tool, params)`:
1. `rcActiveArm()` — throw `"Remote control is OFF. The user must turn on the monitor button in the chat bar first."` if null.
2. session check: `const cur = ctxRef?.sessionManager?.getSessionFile?.() ?? null;` if `arm.sessionFile && cur && !samePath(arm.sessionFile, cur)` → throw "armed for a different chat".
3. steps: if `arm.steps >= RC_MAX_STEPS` → `rcClear("budget")`, throw "Remote control step limit reached (60 actions per arm). Ask the user to turn the monitor button back on."; else `arm.steps++`, `arm.last = Date.now()`.
4. approval: `rcApprovalReason(tool, params)` → if a string reason: `id="apr_"+randomBytes(6).hex`, `broadcast({type:"rc_approval_request", id, tool, args:params, reason})`, await `SHARED.rc.approvals` promise with 180 s timeout (timeout or false → throw "The user denied this action: <reason>"). Approval map cleaned up after.
5. `id = "rc_" + randomBytes(8).hex`; register `SHARED.rc.waiters.set(id, {resolve,reject})`; `hubPort = Number(process.env.APPELLO_PARENT_PORT || PORT)`; `fetch("http://127.0.0.1:"+hubPort+"/rc_request?token="+encodeURIComponent(TOKEN), {method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({id, tool, args: params||{}, port: PORT}), signal: AbortSignal.timeout(3000)})`; non-2xx → reject with status message; 30 s waiter timeout → delete + reject "Remote control command timed out (is the desktop app armed and running?)."
6. result `data`:
   - `rc_screen_capture`: `{content:[{type:"image", data:data.image, mimeType:data.mimeType||"image/jpeg"}, {type:"text", text:"Captured monitor "+data.monitor+" ("+data.width+"x"+data.height+", screen "+data.screenWidth+"x"+data.screenHeight+"). Cursor at ("+data.cursor.x+","+data.cursor.y+")."}], details: data-without-image}`
   - others: `{content:[{type:"text", text: JSON.stringify(data ?? {ok:true})}], details: data ?? {}}`.

`rcApprovalReason(tool, params)`:
- `rc_clipboard_get` → "Read the clipboard text".
- `rc_keyboard_key`: combo lowercased split by `+` → if includes `enter`/`return` → "Press <combo> (can submit or confirm)"; if combo is `alt+f4`/`ctrl+w`/`ctrl+q`/`win+r` → "Press <combo> (closes or opens system UI)".

Tool names + JSON schemas (additionalProperties:false where natural, required listed):
- `rc_screen_capture` `{monitor?:number, format?:"jpeg"|"png", quality?:number, downscale?:number}` — no required fields.
- `rc_mouse_move` `{x:number, y:number, duration_ms?:number}` required [x,y].
- `rc_mouse_click` `{x?:number, y?:number, button?:"left"|"right"|"middle", count?:number}`.
- `rc_mouse_drag` `{from:{x:number,y:number}, to:{x:number,y:number}, button?:"left"|"right"|"middle", steps?:number}` required [from,to].
- `rc_mouse_scroll` `{x?:number, y?:number, delta_lines:number, horizontal?:boolean}` required [delta_lines].
- `rc_keyboard_type` `{text:string, interval_ms?:number}` required [text].
- `rc_keyboard_key` `{combo:string}` required [combo].
- `rc_clipboard_get` `{}`.
- `rc_clipboard_set` `{text:string}` required [text].
Descriptions should tell the model: coordinates are native physical pixels of the captured monitor (as returned by rc_screen_capture); call rc_screen_capture first, then act; only when the user armed remote control.

## 4. Gate (unconditional, BEFORE the `permissionMode === "full"` early-return in `pi.on("tool_call")`)

```
const toolName = String(event.toolName || "");
if (toolName.startsWith("rc_")) {
  const arm = rcActiveArm();
  if (!arm) return { block: true, reason: "Remote control is OFF. The user must click the monitor button in the chat bar to arm it." };
  const cur = ctxRef?.sessionManager?.getSessionFile?.() ?? null;
  if (arm.sessionFile && cur && !samePath(arm.sessionFile, cur)) return { block: true, reason: "Remote control was armed for a different chat. Ask the user to turn it on again." };
  if (permissionMode === "read-only") return { block: true, reason: "Read Only mode blocks remote-control tools. Switch to Full access to use them." };
  return;
}
if (permissionMode === "full") return;
...
```

Auto-disarm: in `pi.on("agent_settled", ...)` (there are two — add to the first or a new
`pi.on("agent_settled", () => { if (SHARED.rc?.arm) rcClear("agent_end"); })` before them),
`pi.on("session_shutdown", ...)` → rcClear, plus a 30 s `setInterval` (`.unref?.()`) that clears
expired arms.

## 5. P0 security changes in the bridge

- `const HOST = process.env.PI_REMOTE_HOST || "127.0.0.1";` (line 30).
- `/cmd` POST only: reject with 403 JSON `{ok:false,error:"forbidden origin"}` when
  `sec-fetch-site` is present and !== `same-origin`, or when `origin` is present and is not
  in `{http://127.0.0.1:PORT, http://localhost:PORT}` (incl. `origin: null`). No headers (curl) allowed.
- `/version` `features` array: add `"remote-control"`.

## 6. Shell (C#) requirements

New files `desktop/RcWin32.cs` (P/Invoke), `desktop/RcInput.cs`, `desktop/RcCapture.cs`,
`desktop/RemoteControl.cs` (RcManager); edits `MainForm.cs`, `BridgeConfig.cs`.

RcManager owns: `armed`, `nonce` (32 random bytes hex), `sessionFile`, `armedAt`, `lastActivity`,
`executed`. All in memory only, never persisted.
- `Arm(sessionFile)`: build nonce; POST `http://127.0.0.1:<Port>/rc_arm?token=<tok>` `{nonce, sessionFile}`;
  on 2xx set state, send `rc:state {armed:true}`, tray balloon, start poll loop; on failure send armed:false + reason.
- `Disarm(reason, notify=true)`: stop poll loop, clear state first, POST `/rc_disarm`, send `rc:state {armed:false, reason}`.
- Poll loop (background Task, while armed): `GET /rc_poll?token=..` header `X-RC-Nonce: <nonce>`; 200 → parse `{id, tool, args}` →
  execute → POST `/rc_result?token=..` `{id, ok, data, error}`; 403 → local disarm "disarmed"; 204 → delay 150 ms.
- `Execute(tool, args)`: denylist check on foreground process/title → error `blocked_window`; elevated foreground → error `elevated_window_blocked`;
  dispatch: `rc_screen_capture` → RcCapture; `rc_mouse_*` → RcInput; `rc_keyboard_*` → RcInput; `rc_clipboard_*` → invoke on UI thread (STA) Clipboard.
  `executed++`; if executed > 60 → Disarm("budget"). Audit: append JSON line to
  `%USERPROFILE%\.pi\agent\remote-control-yyyy-MM-dd.jsonl` `{ts, sessionFile, tool, argsHash (sha256 hex), ok}` — write-only, swallow errors.
- `KillSwitch`: `Ctrl+Alt+Q` via `RegisterHotKey(Handle, 0xB001, MOD_ALT|MOD_CONTROL, 0x51)`; MainForm overrides `WndProc` for
  `WM_HOTKEY (0x0312)` → Disarm("hotkey"). Esc twice within 1 s: 50 ms timer calling `GetAsyncKeyState(0x1B) & 0x8000`
  edge detection → Disarm("esc"). Lock/session switch: `Microsoft.Win32.SystemEvents.SessionSwitch` → Disarm("lock").
- MainForm: `OnWebMessage` first validates `e.Source` starts with `http://127.0.0.1:<Port>` (else ignore);
  handle `rc:arm` → `_rc.Arm(json sessionFile)`, `rc:disarm` → `_rc.Disarm("user")`, `rc:stop` → `_rc.Stop()` (= Disarm("stop"));
  `host:capabilities` reply gains `"remoteControl":true` and then send current `rc:state`; main WebView `NavigationStarting` → Disarm;
  FormClosing → Disarm. `BridgeConfig` expose the token (e.g. `public string? TokenValue => Token;`).
- Capture: per-monitor-v2 DPI awareness (`SetProcessDpiAwarenessContext(new IntPtr(-4))` in Program.Main — try/catch ignore).
  Monitors: `Screen.AllScreens` ordered primary first then by Bounds.X. `Bitmap(w,h)` + `Graphics.CopyFromScreen` → save JPEG (quality 85)
  or PNG; downscale (2 → half via high-quality bitmap draw); base64 in `data.image`; `data` fields: `image, mimeType, width, height,
  screenWidth, screenHeight, scale:1, monitor, monitors:[{index,x,y,width,height,primary}], cursor:{x,y}` (GetCursorPos).
  Foreground denylist (capture too) → error `blocked_window`.
- Input: `SendInput` (mouse abs/relative, wheel, unicode typing), `SetCursorPos` for moves, drag interpolation, key combos parsed from
  `ctrl+shift+s` style (modifiers ctrl/alt/shift/win; keys via `System.Windows.Forms.Keys` enum lookup or explicit map:
  enter, tab, esc/escape, space, backspace, delete, insert, home, end, pageup, pagedown, up/down/left/right, f1-f12, letters, digits).
  Type text: `KEYEVENTF_UNICODE` per UTF-16 unit. Scroll: `MOUSEEVENTF_WHEEL|MOUSEEVENTF_HWHEEL`, 120 per line.
- Denylist processes (lower, no .exe): `1password,bitwarden,keepass,keepassxc,lastpass,dashlane,roboform,consent,logonui,lockapp,taskmgr,regedit,credentialui,securityhealthhost`;
  title contains `windows security` or `user account control` → blocked.
- Elevated foreground: `GetWindowThreadProcessId` → `OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)` (fail → elevated);
  `OpenProcessToken` + `GetTokenInformation(TokenElevation=20)` true → `elevated_window_blocked` (before sending input).

## 7. Web UI (Lane C)

- P0: three `sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-modals"` occurrences (line ~2151, ~9095, ~9213)
  → `sandbox="allow-scripts allow-forms allow-popups allow-modals"` (drop `allow-same-origin`).
- Composer: add `<button id="rcBtn" ...>` monitor SVG at the end of `.formside` (after `#tabbtn`), disabled by default;
  reuse the icon-button CSS group (add `#rcBtn` to the selector at 796-808) + a `.on` look.
  Stop bar `<span id="rcBar" class="rcbar" hidden>...AI can control your PC...<button id="rcStop">STOP</button></span>` as a sibling
  next to the memory pill in `.formbar` (see `.carrypill` styles for layout); hidden by default.
- `hostCaps.remoteControl = false` initially; set from `host:capabilities`; `rcRender()` toggles disabled/`.on`/bar.
- Message handler (chrome.webview, 8386-8417): add `rc:state` handling → `rcArmed = !!msg.armed; rcRender();`.
- Button handlers: click → if armed `wsPostHost({type:"rc:disarm"})` else `wsPostHost({type:"rc:arm", sessionFile: curSessionFile || null})`;
  STOP → `wsPostHost({type:"rc:stop"})`.
- SSE: add `"rc_state"`, `"rc_approval_request"` to SESSION_SCOPED_EVENTS; `handleEvent` cases:
  `rc_state`: if `ev.armed === false && rcArmed` → `wsPostHost({type:"rc:disarm"})`;
  `rc_approval_request`: `confirmDialog("Allow the agent to " + (ev.reason || ev.tool) + "?", (yes) => cmd({type:"rc_approval", id: ev.id, allow: !!yes}));`
- `session_switched` case: if rcArmed → `wsPostHost({type:"rc:disarm"})`.
