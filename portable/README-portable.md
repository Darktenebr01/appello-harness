# Appello Harness - portable bundle

This zip is a complete, sanitized snapshot of Appello's pi harness, including the pi-remote web UI and its scheduled Automation tasks feature:

| Part | Where it lands after restore |
|---|---|
| pi runtime 1.8.0 (`bin/`, `install/releases/1.8.0`, `themes/`) | `%USERPROFILE%\.pi\agent\` |
| settings + extensions (`pi-remote.ts`, `auto-continue.ts`) + npm packages | `%USERPROFILE%\.pi\agent\` |
| `appello-harness` skill | `%USERPROFILE%\.agents\skills\appello-harness\` |
| pi-remote project (web UI, bridge scripts, android source) | the folder you pass to `--remote-dir` |
| Qwen4 local setup example (`examples\qwen4-local`) | `<remote-dir>\examples\qwen4-local\` |

## Requirements

- Windows 10/11 (x64) and **Node.js 22.19 or newer** on `PATH` (the pi runtime is bundled; Node is not).
- Python 3.10+ for the restore script.
- `--slim` bundles only: network access once, for `npm ci`.

## Restore

1. Verify the archive (optional): `certutil -hashfile appello-harness.zip SHA256` matches `appello-harness.zip.sha256`.
2. Unzip it anywhere, e.g. `C:\Temp\appello-harness`.
3. From the unzipped folder (the one that has `manifest.json`):

```powershell
python restore_harness.py --remote-dir C:\Users\me\pi-remote
```

Options: `--agent-dir` (default `%USERPROFILE%\.pi\agent`), `--force` (overwrite existing files;
`auth.json` and `pi-remote-token` are always kept), `--npm-install` (run `npm ci` when
`npm/node_modules` was not shipped), `--dry-run`.

4. Add `%USERPROFILE%\.pi\agent\bin` to `PATH`.
5. Run `pi` (or `run.bat` inside the restored pi-remote folder). Sign in with `/login` if the
   provider needs a key - the archive carries an empty `auth.json` on purpose.
6. Open the printed `pi-remote` URL. The bridge creates a fresh token in
   `%USERPROFILE%\.pi\agent\pi-remote-token` on first run.

## Optional Qwen4 local model

The restored remote folder includes `examples\qwen4-local`. Its `setup-qwen4.ps1` downloads
the three OpenUncensored Qwen4-35B-A3B GGUF files from Hugging Face (about 38 GB), verifies
their sizes, downloads a Windows x64 `llama.cpp` build into `%USERPROFILE%\llamacpp` when
`llama-server.exe` is missing, and installs the tuned `start-llamacpp-qwen4-tuned.cmd`
launcher plus `shim.js` into `%USERPROFILE%\.pi\agent\launchers`. The model and
`llama.cpp` downloads are resumable; use `-SkipLlamaCpp` to keep your own build. Start the
launcher from **More -> Local Launchers**. See the README in that example folder for
options and the tuned NCMOE/KV/MTP settings.

## Automation tasks

The restored bridge extension and web UI include the Automation tasks page. Open **Automations** in
the sidebar to create recurring tasks manually, from templates, or in a chat via the
`automation_create` tool. Schedules are stored in `%USERPROFILE%\.pi\agent\automations.json` and
checked while Appello/pi is running; due runs start a headless child pi session in the linked
workspace with a dedicated session id. A reachable model provider is required when a task runs.

## What was stripped (safe to hand out)

- `sessions/`, chat logs, `.crew/` run state, `backups/`, `bench/`, `tmp/`, logs, crash dumps.
- `auth.json` content (shipped as `{}`), `pi-remote-token`, credentials files, keys, keystores, `.env*`.
- Machine paths and the account name are replaced with placeholders and filled back in by
  `restore_harness.py`: `{{HOME_*}}`, `{{REMOTE_*}}`, `{{PI_ENV_*}}`, `{{USER}}`.
- Skills other than `appello-harness` are left out unless the exporter was run with `--all-skills`.
- The build performs a secret scan (private keys, `sk-*`, `ghp_*`, `AIza*`, `xox*`, `AKIA*`, JWTs,
  known token literals) and refuses to write the zip on any hit.

## Rebuilding the archive

The exporter travels inside the bundle at `remote/portable/export_harness.py`:

```powershell
python portable\export_harness.py              # full zip -> dist\appello-harness.zip
python portable\export_harness.py --slim       # no npm\node_modules
python portable\export_harness.py --encrypt    # AES-256 via 7-Zip (prompts for a passphrase)
python portable\export_harness.py --dry-run    # report only
```

`slim` zips need `python restore_harness.py --npm-install` (or `npm ci --omit=dev` in
`%USERPROFILE%\.pi\agent\npm`).
