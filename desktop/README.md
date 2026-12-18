# Appello Harness desktop shell

A small native WinForms window that hosts the existing `pi-remote` UI with
Microsoft Edge WebView2, instead of opening a browser tab.

## Behavior

- If the bridge is already running at `127.0.0.1:8420`, it opens the UI directly.
- Otherwise it asks for a working folder, starts `pi` inside a pseudo-console
  owned by `host-pty.mjs` (no separate console window), waits for the bridge,
  then opens the UI. The workspace automatically opens a **pi** tab showing
  that same connected TUI, so the left chat and terminal share one session.
- It reads the normal bridge token from `%USERPROFILE%\.pi\agent\pi-remote-token`.
- Closing the window with X hides the app to the notification area instead of
  exiting, so generation keeps running in the background. Right-click the tray
  icon and choose **Open Appello Harness** to restore it or **Quit Appello
  Harness** to exit for real. Closing the shell itself does not stop a pi
  process that is already running; a pi started by this app keeps running in
  the background without a console window.
- Only one Appello Harness window runs per signed-in user. Launching the app
  again activates the existing window (also restoring it from the tray) instead
  of opening a second client.
- Browser tabs use native WebView2 views overlaid on the workspace, so external
  sites render normally; the browser/phone UI keeps a proxy fallback.
- **Settings → General** shows "Check for updates when Appello opens" (on by
  default) and "Check for updates now". The preference is stored in
  `%LOCALAPPDATA%\AppelloHarness\settings.json`. After you accept an update,
  it downloads and is SHA-256 verified in the background while the app remains
  usable. When ready, the installer runs silently and the app restarts. A copy
  outside the standard install folder installs the update to
  `%USERPROFILE%\pi-remote` and launches that copy; saved settings, credentials
  and sessions are kept.
- Only top-level links that open a new window are sent to the default browser.
- The hosted web UI includes the full **Automation tasks** page; schedules run inside the
  connected pi process and are visible from this window or any browser using the bridge.

Environment overrides match the bridge: `PI_CODING_AGENT_DIR`, `PI_REMOTE_PORT`,
`PI_REMOTE_TOKEN` and `PI_LAUNCHERS_DIR`. `--folder <path>` skips the folder
dialog when starting pi.

## Build

Requires the .NET SDK and the WebView2 Runtime (included with current Windows
10/11 Edge installs). From the repo root:

```powershell
dotnet publish desktop\AppelloHarness.Desktop.csproj -c Release -r win-x64 `
  --self-contained true -p:PublishSingleFile=true `
  -p:IncludeNativeLibrariesForSelfExtract=true -p:DebugType=None `
  -p:DebugSymbols=false -o dist\desktop
```

The single-file `dist\desktop\AppelloHarness.exe` is self-contained and does
not require a separate .NET install. It is committed to the repository and
embedded in the Windows installer, which also creates the Desktop and Start
Menu shortcuts pointing at it.
