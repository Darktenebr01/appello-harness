# Build, release and packaging

Detail moved out of the README so it can stay short. See [README.md](../../README.md) for install steps and the feature summary; [features.md](features.md) covers the feature list, screens and FAQ.

## Install from the portable archive

Unzip `appello-harness.zip` and run the restore script from the unzipped folder (the one containing
`manifest.json`):

```powershell
python restore_harness.py --remote-dir C:\Users\me\pi-remote
```

Options: `--agent-dir` (default `%USERPROFILE%\.pi\agent`), `--skills-dir`, `--force` (overwrites
files; `auth.json` and `pi-remote-token` are always kept), `--npm-install` (run when the bundle is
slim), `--dry-run`. Then add `%USERPROFILE%\.pi\agent\bin` to PATH and run `pi`.

## Install as a Pi package

If you use plain pi, the repository root is also a Pi package: `package.json` exposes the
`pi-remote`, `local-models`, `auto-continue`, `context-guard`, `session-memory` and `web-tools` extensions plus the `appello-harness` skill and the read-only `researcher` pi-crew agent, and
includes the web UI. Install it from npm (the npm package is currently 1.8.0; the 1.9.11 publish is pending):

```powershell
pi install npm:appello-harness
```

Or install directly from git with `pi install git:github.com/Darktenebr01/appello-harness`, or from
a checkout with `pi install .\path\to\appello-harness`. Package page:
<https://pi.dev/packages/appello-harness>. Use this route on a plain pi installation, not on top of
the Windows installer: both register the same extensions and bind the same bridge port.

## How it works

| What | Where in this repo |
| --- | --- |
| Bridge extension (web UI, SSE, `/cmd`, jobs, Automation tasks scheduler, crew panel, goal loop, teamwork switch) | `product/extensions/pi-remote.ts` |
| Auto-continue after automatic compaction | `product/extensions/auto-continue.ts` |
| Dynamic local model discovery (Ollama `refreshModels`) | `product/extensions/local-models.ts` |
| Web UI (single file, including the Automation tasks page) | `web/index.html`, fallback bridge `server.mjs`, launcher `run.bat` |
| Pi package manifest (extensions + skill + web UI) | `package.json` |
| Sanitized config shipped in the product | `product/config/` |
| Skill for agents working on this project | `product/skills/appello-harness/SKILL.md` |
| Sanitized portable zip builder and restore | `portable/export_harness.py`, `portable/restore_harness.py` |
| Windows installer (PowerShell + compiled setup exe) | `installer/install.ps1`, `installer/AppelloHarness.Installer.cs`, `installer/build-installer.ps1` |
| CI bootstrap (pinned pi runtime + extension packages) | `tools/ci-bootstrap-pi.ps1` |
| Tests | `tools/test_local_models.mjs` |

Appello Harness is a handful of extensions around the pi runtime:

- **`pi-remote.ts`** serves `GET /` (the UI), `GET /events` (SSE), `POST /cmd` (JSON commands),
  including automation commands (`get_automations`, `create_automation`, `update_automation`,
  `delete_automation`, `run_automation`) and the `automation_create` tool,
  `/sessions`, `/version`, `/files`, `/file`, `/upload-file` and more. It authenticates with one
  token (query string, bearer header or the `pi_remote` cookie) and keeps jobs, SSE clients and the
  replay buffer in a process-wide registry so reloading extensions adopts them instead of dropping
  them.
- **`local-models.ts`** adds the `ollama` provider at runtime and enriches each model with
  `num_ctx` → context window plus reasoning/vision hints.
- **`auto-continue.ts`** listens for `session_before_compact` / `session_compact` and resumes the
  interrupted task only when compaction interrupted work in progress; manual `/compact` and
  `willRetry` are skipped.
- **`web/index.html`** is the single-file UI: sessions drawer, resizable panels, tools panel
  (workspace files, terminal, browser), queued replies with steer controls, goal bar, crew panel,
  jobs panel, model menu and the Automation tasks page with recommended templates and a create panel.
- **`AppelloHarness-Setup.exe`** embeds the portable zip built by `export_harness.py`, which strips
  secrets, sessions, tokens and machine paths, replaces them with restore-time placeholders, scans
  the payload for secret patterns and writes a SHA-256 manifest.

## Build a release

Local builds need the pi managed runtime and the extension packages under
`%USERPROFILE%\.pi\agent`. To stage that runtime from scratch (it is what the exporter embeds), run:

```powershell
# requirements: Python 3, .NET Framework 4.x (csc.exe ships with Windows)
powershell -ExecutionPolicy Bypass -File tools\ci-bootstrap-pi.ps1 -PiVersion 1.11.0
powershell -ExecutionPolicy Bypass -File installer\build-installer.ps1
```

Outputs:

- `dist/appello-harness.zip` (+ `.sha256`): sanitized portable archive with `manifest.json`,
  `restore_harness.py`, `pi/agent`, `skills` and `remote`
- `dist/AppelloHarness-Setup-<version>.exe` (+ `.sha256`): single-file Windows installer with the
  archive and the desktop app embedded
- `dist/desktop/AppelloHarness.exe`: prebuilt single-file desktop shell, committed to the repo and
  included in the installer payload (Windows Desktop and WebView2)

On GitHub, pushing a `v*` tag (or running the workflow manually) runs
[`.github/workflows/release.yml`](../../.github/workflows/release.yml): it runs the tests, bootstraps the
pinned pi runtime and packages with `tools/ci-bootstrap-pi.ps1`, builds the zip and installer, and
attaches them to the release. Sanitized configs in `product/config/` are the source of truth for
the shipped settings.

`portable/export_harness.py` options: `--slim` (no npm `node_modules`), `--encrypt` (AES-256 via
7-Zip), `--all-skills`, `--teamwork on|off|keep`, `--dry-run`.

## Development checks

```bash
node --experimental-strip-types --check product/extensions/pi-remote.ts
node --experimental-strip-types --check product/extensions/local-models.ts
node --experimental-strip-types --check product/extensions/auto-continue.ts
node --experimental-strip-types tools/test_local_models.mjs
python -m py_compile portable/export_harness.py portable/restore_harness.py
```

## Website and live demo

`docs/` is the GitHub Pages site. `docs/demo.html` is generated from the real `web/index.html`
UI and the in-browser bridge shim in `tools/demo-mock.js`; rebuild it with:

```bash
python tools/build_demo.py
```

The demo intercepts `/events`, `/cmd`, `/sessions`, `/files` and `/version` in the browser,
so sessions, background jobs and provider changes stay in the page and no server is needed.

## Android client

`android/` holds the WebView client sources and build scripts (`setup-sdk.ps1`, `build.ps1`); the
SDK and APK outputs stay out of the repo. Release builds attach the debug-signed client as
`AppelloHarness-<version>.apk` with a `.sha256` sidecar.
