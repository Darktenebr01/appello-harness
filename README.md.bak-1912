# Appello Harness

[![Release](https://img.shields.io/github/v/release/Darktenebr01/appello-harness?label=download&color=6f8ef7)](https://github.com/Darktenebr01/appello-harness/releases/latest)
[![Version](https://img.shields.io/badge/version-1.9.11-6f8ef7)](CHANGELOG.md)
[![License](https://img.shields.io/github/license/Darktenebr01/appello-harness?color=6f8ef7)](LICENSE)
[![Tests](https://img.shields.io/badge/tests-16%20passing-2ea043)](tools/test_local_models.mjs)

**Appello Harness** is a Windows app for running the [pi](https://pi.dev) coding agent with local models — usable from the desktop app, a browser or your phone.

**Early beta.** Features and shortcuts can change between releases. Your settings, sessions and bridge token survive updates; the Windows installer and the portable zip are the supported install paths.

![Appello Harness desktop UI showing the logo-mark wordmark, workspace sessions, a coding chat with background jobs, an ongoing goal bar and the local Ollama model selector](docs/ui-overview.png)

## Install on Windows

Requirements: Windows 10/11; Node.js >= 22.19 (the only external runtime — the installer offers `winget install OpenJS.NodeJS.LTS` when it is missing); the WebView2 runtime that ships with Windows 10/11 (the desktop shell bundles its loader). Python 3 is only needed for the portable-zip restore path.

1. Run `AppelloHarness-Setup-1.9.11.exe` from the [latest release](https://github.com/Darktenebr01/appello-harness/releases/latest). It verifies every payload file against `manifest.json` (SHA-256), copies the pi runtime, settings and extensions into `%USERPROFILE%\.pi\agent`, skills into `%USERPROFILE%\.agents\skills` and the web project into `%USERPROFILE%\pi-remote`. Your `auth.json`, token, sessions and settings are kept.
2. It adds `%USERPROFILE%\.pi\agent\bin` to your user PATH, creates Desktop and Start Menu shortcuts and registers the uninstaller.
3. Launch **Appello Harness**, sign in with `/login` if your provider needs a key, then open the URL the bridge prints in any browser. The bridge creates `%USERPROFILE%\.pi\agent\pi-remote-token` on first run.
4. Uninstall: run `installer\uninstall.ps1`; your data in `.pi\agent` and your skills stay unless you pass `-Purge`.

Portable zip: unzip `appello-harness.zip`, then `python restore_harness.py --remote-dir C:\Users\me\pi-remote` ([details](docs/guides/build-and-release.md)). Plain pi instead of the Windows app: `pi install npm:appello-harness` — not on top of the installer.

## Features

- **Local models first:** dynamic Ollama discovery (no hardcoded model ids) and a ready-made Swift-Qwen4-35B-A3B setup serving on port 8080.
- **Windows desktop app:** self-contained WebView2 shell with embedded terminal, split workspace, native browser tabs and in-app updates that verify SHA-256 and restart automatically.
- **Web UI and phone client:** multiple live chats (headless workers), background jobs that survive reloads, scheduled Automations, To-dos and a goal loop.
- **Agent teamwork switch:** pi-crew + pi-dev-team on/off from the model menu, with a live read-only run view.
- **Long-session safety:** per-chat session memory, context guard and per-model compaction thresholds keep local models in range ([guide](https://darktenebr01.github.io/appello-harness/guides/session-memory.html)).
- **Workspaces and permissions:** named workspaces, Read Only / Workspace Write / Full access modes and clickable path chips.

Full list, screenshots and FAQ: [docs/guides/features.md](docs/guides/features.md).

## Local Qwen4 setup

[`examples/qwen4-local`](examples/qwen4-local) downloads two GGUF files (~30.4 GB, resumable) and the latest Windows llama.cpp build, then installs a router-mode launcher serving **Swift-Qwen4-35B-A3B-256K-MTP-Vision** on **port 8080** with 262,144-token context:

```powershell
powershell -ExecutionPolicy Bypass -File examples\qwen4-local\setup-qwen4.ps1
```

Options and manual commands: [examples/qwen4-local/README.md](examples/qwen4-local/README.md) and the [Qwen4 guide](https://darktenebr01.github.io/appello-harness/guides/qwen4-local-coding-agent-windows.html). On macOS: `examples/qwen4-local/setup-qwen4-macos.sh`.

## Security

- The default access mode is **Full access**; Read Only and Workspace Write are opt-in per session.
- The bridge listens on **0.0.0.0 over plain HTTP** by default (the desktop app starts its own bridge on loopback only). To bind loopback only, set `PI_REMOTE_HOST=127.0.0.1` before starting pi.
- Keep the token in `%USERPROFILE%\.pi\agent\pi-remote-token` private and expose the bridge only on trusted networks.

## Links

- **Live demo:** <https://darktenebr01.github.io/appello-harness/demo.html>
- **Guides:** <https://darktenebr01.github.io/appello-harness/guides/>
- **Changelog:** [CHANGELOG.md](CHANGELOG.md) · **Versioning:** [VERSIONING.md](VERSIONING.md)
- **License:** MIT — see [LICENSE](LICENSE)

Moved detail: [features, screens and FAQ](docs/guides/features.md) · [build, release and packaging](docs/guides/build-and-release.md) · [session memory and context guard](https://darktenebr01.github.io/appello-harness/guides/session-memory.html)
