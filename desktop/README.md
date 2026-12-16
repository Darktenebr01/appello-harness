# Appello Harness desktop shell

A small native WinForms window that hosts the existing `pi-remote` UI with
Microsoft Edge WebView2, instead of opening a browser tab.

## Behavior

- If the bridge is already running at `127.0.0.1:8420`, it opens the UI directly.
- Otherwise it asks for a working folder, starts `pi` in a minimized console
  window from that folder, waits for the bridge, then opens the UI.
- It reads the normal bridge token from `%USERPROFILE%\.pi\agent\pi-remote-token`.
- Closing the window does not stop a pi process that is already running. A pi
  started by this app stays in the minimized "Appello Harness Agent" console.
- Only top-level links that open a new window are sent to the default browser.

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
