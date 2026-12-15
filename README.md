# Olti Harness

A portable Windows distribution of the [pi](https://pi.dev) coding agent with the
**pi-remote** web/phone bridge, dynamic local-model discovery, multi-agent
support (pi-crew + pi-dev-team with the Agent teamwork switch) and a
self-contained installer.

| What | Where in this repo |
|---|---|
| Bridge extension (serves web UI, SSE, `/cmd`, jobs, crew panel, goal loop) | `product/extensions/pi-remote.ts` |
| Auto-continue after automatic compaction | `product/extensions/auto-continue.ts` |
| Dynamic local model discovery (no hardcoded model ids) | `product/extensions/local-models.ts` |
| Web UI (single file) | `web/index.html`, fallback bridge `server.mjs`, launcher `run.bat` |
| Skill for agents working on this project | `product/skills/olti-harness/SKILL.md` |
| Config shipped in the product (clean `models.json`) | `product/config/models.json` |
| Sanitized portable zip builder | `portable/export_harness.py` |
| Restore (Python) | `portable/restore_harness.py` |
| Windows installer (PowerShell + compiled setup exe) | `installer/install.ps1`, `installer/OltiHarness.Installer.cs`, `installer/build-installer.ps1` |
| CI bootstrap (pinned pi runtime + extension packages) | `tools/ci-bootstrap-pi.ps1` |
| Tests | `tools/test_local_models.mjs` |

## Install on Windows (end user)

Run `OltiHarness-Setup-<version>.exe` built from this repo, or unzip the
portable archive and run:

```powershell
powershell -ExecutionPolicy Bypass -File installer\install.ps1
```

The installer:

1. verifies every file against `manifest.json` (SHA-256),
2. copies the pi runtime, settings, extensions, npm packages and themes into
   `%USERPROFILE%\.pi\agent`, skills into `%USERPROFILE%\.agents\skills`, the
   remote project into `%USERPROFILE%\pi-remote`,
3. fills in path placeholders (nothing machine-specific ships in the archive),
4. checks Node.js >= 22.19 (offers `winget install OpenJS.NodeJS.LTS`),
5. adds `%USERPROFILE%\.pi\agent\bin` to the user PATH, creates Desktop and
   Start Menu shortcuts, registers an uninstaller (`installer/uninstall.ps1`).

Run `uninstall.ps1` to remove shortcuts/PATH/registry entries. Your data
(`.pi/agent`, skills) stays unless you pass `-Purge`.

## Local models: discovery instead of hardcoding

`product/extensions/local-models.ts` registers the `ollama` provider with a
`refreshModels` callback. It asks the running Ollama server
(`OLLAMA_HOST`, default `http://127.0.0.1:11434`) for its current model list
(`/v1/models`, falling back to `/api/tags`), reads `/api/show` for `num_ctx`
and family hints (reasoning/vision flags), and returns pi model definitions.
`models.json` ships empty. The bridge refreshes provider catalogs (4 s budget)
before answering `get_available_models`, so the web UI's **Model** menu always
shows what is actually running. Pull or delete a model in Ollama and reopen the
menu.

Test: `node --experimental-strip-types tools/test_local_models.mjs`
(offline, against a fake Ollama server).

## Agent teamwork

The **Agent teamwork** row in the web UI model menu is the on/off switch for
pi-crew + pi-dev-team: Off removes the two packages from `settings.json` and
reloads the extension runtime (single-model mode), On puts them back. Background
jobs and SSE clients survive the reload (shared registry in `pi-remote.ts`).

## Build a release

Local build needs the pi managed runtime and the extension packages under
`%USERPROFILE%\.pi\agent`. To create that staging runtime from scratch (it is
what `portable/export_harness.py` embeds), run:

```powershell
# requirements: python 3, .NET Framework 4.x (csc.exe ships with Windows)
powershell -ExecutionPolicy Bypass -File tools\ci-bootstrap-pi.ps1 -PiVersion 1.8.0
powershell -ExecutionPolicy Bypass -File installer\build-installer.ps1
```

Outputs:

- `dist/olti-harness.zip` (+ `.sha256`) - sanitized portable archive with
  `manifest.json`, `restore_harness.py`, `pi/agent`, `skills`, `remote`
- `dist/OltiHarness-Setup-<version>.exe` (+ `.sha256`) - single-file Windows
  installer with the archive embedded

On GitHub, pushing a `v*` tag (or running the workflow manually) executes
`.github/workflows/release.yml`: it runs the tests, bootstraps the pinned pi
runtime and packages with `tools/ci-bootstrap-pi.ps1`, builds the zip and
installer, and attaches them to the release. The sanitized configs in
`product/config/` are the source of truth for the shipped settings.

`portable/export_harness.py` strips secrets, sessions, tokens and machine paths
and refuses to write the zip when its secret scan hits anything. Options:
`--slim` (no npm node_modules), `--encrypt` (AES-256 via 7-Zip), `--all-skills`,
`--teamwork on|off|keep`, `--dry-run`.

## Development checks

```bash
node --experimental-strip-types --check product/extensions/pi-remote.ts
node --experimental-strip-types --check product/extensions/local-models.ts
node --experimental-strip-types tools/test_local_models.mjs
python -m py_compile portable/export_harness.py portable/restore_harness.py
```

## Android client

`android/` holds the WebView client sources and build scripts
(`setup-sdk.ps1`, `build.ps1`); the SDK and APK outputs stay out of the repo.
