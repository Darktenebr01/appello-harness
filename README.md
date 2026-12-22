# Appello Harness — Pi Remote web UI, scheduled automation tasks, local Ollama models and agent teamwork for the pi coding agent

[![Release](https://img.shields.io/github/v/release/Darktenebr01/appello-harness?label=download&color=6f8ef7)](https://github.com/Darktenebr01/appello-harness/releases/latest)
[![Version](https://img.shields.io/badge/version-1.9.11-6f8ef7)](CHANGELOG.md)
[![License](https://img.shields.io/github/license/Darktenebr01/appello-harness?color=6f8ef7)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-2a2a2e)](#install-on-windows)
[![Runtime](https://img.shields.io/badge/pi-1.11.0%20bundled-2a2a2e)](#how-it-works)
[![Tests](https://img.shields.io/badge/tests-16%20passing-2ea043)](tools/test_local_models.mjs)

Versioning: [VERSIONING.md](VERSIONING.md) — `1.9.11` now, `1.9.x` for small fixes, `1.10` and above for major features.

**Appello Harness** is a portable Windows distribution of the [pi](https://pi.dev) coding agent with
**pi-remote**, a self-hosted desktop, web and phone UI for your pi sessions. It bundles the pi runtime,
API and model-provider settings, local model discovery, pi themes, access modes, multi-agent teamwork,
background jobs that survive reloads, scheduled automation tasks, an embedded terminal and split workspace,
native browser tabs, To-dos, a goal loop that keeps the agent working, auto-continue after context
compaction, context guard, automatic session memory/token trimming and multiple live chats with an
on-demand pi console, plus a one-file Windows installer.

**Website:** [darktenebr01.github.io/appello-harness](https://darktenebr01.github.io/appello-harness/) ·
**Live demo:** [Try the UI in your browser](https://darktenebr01.github.io/appello-harness/demo.html) ·
**Guides:** [Setup and long-session guides](https://darktenebr01.github.io/appello-harness/guides/) ·
**Blog:** [Appello Harness 1.9.9 release post](https://darktenebr01.github.io/appello-harness/blog/appello-harness-1.9.9.html) ·
**Download:** [latest release](https://github.com/Darktenebr01/appello-harness/releases/latest) ·
**Changelog:** [CHANGELOG.md](CHANGELOG.md)

![Appello Harness desktop UI showing the logo-mark wordmark, workspace sessions, a coding chat with background jobs, an ongoing goal bar and the local Ollama model selector](docs/ui-overview.png)

## Why Appello Harness

- **Self-hosted desktop and web UI for the pi coding agent.** The pi-remote bridge extension serves a single-file
  themeable UI over SSE and `POST /cmd`, with streaming markdown, syntax-highlighted code blocks, tool
  blocks, thinking sections, token/context usage and a session drawer. When the **pi (connected session)**
  console is open, prompts typed in the browser appear in its TUI and tool calls stream back the other way. Replies sent while a turn is running
  can be queued above the composer and steered into the current run individually or all at once.
- **Multiple live chats, low overhead.** Switching chats no longer aborts the chat you left. Each open
  chat runs in its own background **headless** pi worker process, so generation, background jobs,
  scheduled automations, session memory and model/thinking settings keep going while you use a
  different chat, without a TUI process per chat. The **pi (connected session)** console is on demand:
  clicking it promotes only the selected chat to an interactive TUI (typing there drives that chat).
  If that chat is still generating or has running background jobs, Appello waits for it to settle
  instead of aborting. Closing the console or switching away returns that chat to a headless worker
  once idle. Clicking a previously opened chat reconnects to the same worker; closing the bridge/app
  stops the workers. A small spinner next to a chat's title shows while its agent is generating.
- **Native desktop app included.** The installer ships the self-contained WebView2 desktop shell
  (`desktop\AppelloHarness.exe`) and points the Desktop and Start Menu shortcuts at it. It opens
  maximized, starts the connected pi inside the harness in a hidden pseudo-console when the bridge is
  not running, and opens the selected chat in the **pi (connected session)** console on demand from the
  terminal menu. Browser tabs use
  native WebView2 views so external sites render normally.
- **In-app updates.** **Settings → General** can check GitHub for a new release, show download
  progress, verify the installer's SHA-256 checksum, install it silently and restart Appello
  Harness automatically. The app and its pi bridge restart; saved sessions and settings are kept.
  Updating from 1.4.1 or earlier still needs the 1.5 installer once; later updates use the in-app flow.
- **Scheduled automation tasks.** The **Automations** sidebar entry opens a full-page Automation tasks
  view with Enabled, Paused, Ended and All tabs, search, eight ready templates and a **+ New** menu.
  Create tasks manually with a name, instruction, linked workspace, repeat schedule, time, time zone
  and session mode, or use **Create in a session** to open a new chat with a prepared prompt for the
  agent's `automation_create` tool. Tasks persist in `~/.pi/agent/automations.json`; the bridge
  checks due work every 15 seconds and runs it in a headless child pi session in the linked
  workspace, reusing one dedicated session per task or creating a new one each run. One-time tasks
  move to Ended, repeating tasks reschedule, and your open chat is never switched or interrupted.
- **Session memory and context guard.** Older turns leave the live prompt and become a compact hybrid
  memory card (deterministic facts plus an optional background model summary) while the full
  transcript stays archived. Memory stays isolated per chat, so separate chats in the same workspace
  cannot leak unrelated tasks into each other; cross-chat carry is opt-in only. The Session memory
  bar has an on/off toggle, and the context guard caps dense tool output before it can fill a local
  model's window. See the dedicated sections below.
- **Embedded terminal and split workspace.** Add cmd, PowerShell or pi terminals, browser tabs and image
  tabs to the right-side workspace; split panes side by side, drag tabs between panes, resize the
  divider, and open a browser in a floating window. The on-demand **pi (connected session)** console
  shares the selected chat's session while background chats stay headless.
- **Named workspaces and access modes.** **Add workspace** in the sidebar opens a named workspace
  with the native folder picker; chats group under every saved workspace that contains them, and
  deleting a workspace keeps its chats. More → Theme applies any installed pi theme (light, dark and
  crew palettes) to the whole desktop and web UI. The composer chip switches between Read Only,
  Workspace Write and Full access. In Workspace Write, file tools run silently only for paths inside
  the selected workspace and command tools only when nothing they reference resolves outside it;
  anything else prompts with a **What this does** summary, the raw command and a deduplicated
  `Touches:` list (the TUI confirmation shows the same summary).
- **Clickable paths.** Absolute file and folder paths in chat messages render as accent-colored
  chips; clicking one offers **Open** (default app) or **Open folder** (File Explorer with the item
  selected).
- **To-dos and Local Launchers.** A collapsible To-dos panel tracks checklist items above the composer,
  workspace folders fold in the sidebar, and Local Launchers runs your own `.cmd`/`.bat` files as
  background jobs.
- **Phone-ready.** A responsive 9:16 layout plus an Android WebView client let you follow and steer a
  running session from your phone. The page reloads itself when the bridge restarts or the UI changes.
- **Dynamic Ollama model discovery.** No hardcoded model ids: the `local-models` extension queries the
  running Ollama server on every refresh and registers what it finds, including context size and
  reasoning/vision hints. `models.json` ships empty.
- **Settings and model providers in the browser.** A Settings dialog manages API keys, built-in
  providers, custom OpenAI/Anthropic/Gemini-compatible endpoints, fetched model lists and per-model
  context, token, image and reasoning settings. It can open the local configuration files directly.
- **Agent teamwork, on your terms.** One switch in the model menu loads or unloads `pi-crew` and
  `pi-dev-team`. Off returns the agent to single-model mode; the crew panel shows every explore,
  execute and verify step, and **Watch live** opens a read-only view of agent tool activity,
  progress and team events.
- **Background jobs that survive reloads.** The Environment card lists jobs from every live chat with
  live status, chat label, age, expandable command/output and Copy/Stop controls. The hub aggregates
  the per-chat worker job tables and forwards stop/clear to the owning worker. Detached commands
  stream over SSE and stay alive when the extension runtime reloads; the agent can start tracked jobs
  with the `background_job` tool or the UI can start one with New background command.
- **Goals that keep going.** Set an ongoing goal and the bridge keeps queueing follow-up turns until
  the agent marks it achieved, pauses with a blocker, or reaches the turn cap.
  Goals are stored per chat, so one chat's continuation loop cannot leak into another chat.
- **Per-model auto-compaction thresholds.** The model menu has a **Compact threshold** row with
  presets and a custom 15–98 range. Overrides are saved per `provider/model` in
  `~/.pi/agent/pi-auto-compact.json` with the global threshold as fallback, broadcast to the UI, and
  applied from the next prompt. Appello ships the patched `pi-auto-compact` extension that adds the
  per-model support and the 15% floor; the installer, portable restore and release bootstrap reapply it.
- **Auto-continue after compaction.** When automatic context compaction (including pi-crew's
  compaction guard) interrupts unfinished work, the task resumes where it stopped.
- **One-file Windows installer** with a sanitized portable payload, SHA-256 manifest verification,
  PATH and shortcut setup, an uninstaller, and a secret-scanning exporter.

## Screens

Screenshots use sample sessions generated for this site, so no real chats, paths or keys are shown.

| Agent teamwork | Background jobs |
| --- | --- |
| ![Crew panel showing a pi-crew fast-fix run with explore, execute and verify steps](docs/crew.png) | ![Background jobs popover and Environment card with a running dev server and a finished test run](docs/jobs.png) |

| Local Ollama models | Agent teamwork switch |
| --- | --- |
| ![Model picker listing configured providers and local Ollama models discovered from a running server](docs/models.png) | ![Agent teamwork toggle menu with Off and On options](docs/teamwork.png) |

| Scheduled automation tasks | Create manually or in a session |
| --- | --- |
| ![Automation tasks page with Enabled, Paused, Ended and All tabs, search and scheduled Daily brief and Weekly review cards](docs/automation.png) | ![Create manually panel with automation task name, instruction, linked workspace, repeat, time and time zone fields](docs/automation-create.png) |

<p align="center">
  <img src="docs/mobile.png" width="300" alt="Appello Harness phone layout with a chat, background jobs, goal bar and composer">
</p>

## Install on Windows

Download **`AppelloHarness-Setup-1.9.11.exe`** from the
[latest release](https://github.com/Darktenebr01/appello-harness/releases/latest), or download
`appello-harness.zip` and verify its `.sha256` sidecar. The setup is a native Windows wizard with
Next/Back pages, the Appello logo, a live progress log with download percentages and optional
Qwen4 model/llama.cpp downloads.
Then:

1. Run the setup exe. It embeds the sanitized payload, verifies every file against `manifest.json`
   (SHA-256), and copies:
   - the pi runtime, settings, extensions, npm packages and themes into `%USERPROFILE%\.pi\agent`,
   - skills into `%USERPROFILE%\.agents\skills`,
   - the remote project into `%USERPROFILE%\pi-remote`.
   - the desktop app (`desktop\AppelloHarness.exe`) into `%USERPROFILE%\pi-remote\desktop`.
   Reinstalling refreshes these app files so the extension, terminal helper, web UI and desktop
   app match the release. Your existing `settings.json`, `models.json`, `pi-crew.json`, other
   config files, `auth.json`, bridge token and sessions are kept.
2. The installer checks Node.js >= 22.19 and can offer `winget install OpenJS.NodeJS.LTS` if it is
   missing. Node is the only external runtime requirement.
3. It adds `%USERPROFILE%\.pi\agent\bin` to your user PATH, creates Desktop and Start Menu shortcuts
   for the desktop app, runs a pi runtime smoke test and registers `installer/uninstall.ps1`.
4. Launch **Appello Harness** from the Desktop or Start Menu shortcut (or run `pi` / `run.bat`
   inside your pi-remote folder). The desktop app opens maximized, starts the connected pi in a
   hidden pseudo-console when the bridge is not running, and opens that pi session in the workspace
   tab. Sign in with `/login` if your provider needs a key, then open the URL the bridge prints in
   any browser if you prefer. Use **Settings → Models** to add API keys or custom providers. The
   bridge creates a fresh token in
   `%USERPROFILE%\.pi\agent\pi-remote-token` on first run. Open **Automations** in the sidebar to
   schedule tasks; due runs execute in their own headless pi sessions while Appello/pi is running.

### Install from the portable archive

Unzip `appello-harness.zip` and run the restore script from the unzipped folder (the one containing
`manifest.json`):

```powershell
python restore_harness.py --remote-dir C:\Users\me\pi-remote
```

Options: `--agent-dir` (default `%USERPROFILE%\.pi\agent`), `--skills-dir`, `--force` (overwrites
files; `auth.json` and `pi-remote-token` are always kept), `--npm-install` (run when the bundle is
slim), `--dry-run`. Then add `%USERPROFILE%\.pi\agent\bin` to PATH and run `pi`.

### Uninstall

Run `installer\uninstall.ps1` (or the uninstaller registered by the setup exe). It removes shortcuts,
PATH entries and the payload. Your data in `.pi\agent` and your skills stay unless you pass `-Purge`.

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

## Local models: discovery instead of hardcoding

`product/extensions/local-models.ts` registers the `ollama` provider with a `refreshModels`
callback. It asks the running Ollama server (`OLLAMA_HOST`, default
`http://127.0.0.1:11434`) for its current model list (`/v1/models`, falling back to `/api/tags`),
reads `/api/show` for `num_ctx`, reasoning/vision capabilities and family hints, and returns pi
model definitions. Qwen4 names and Ollama `thinking` capabilities are recognized as
reasoning-capable, including the Qwen4-35B-A3B Ollama shim.
`product/config/models.json` ships with empty providers. The bridge refreshes provider catalogs
(4 s budget) before answering `get_available_models`, so the web UI's **Model** menu shows what is
actually running. Pull or delete a model in Ollama and reopen the menu.

Test: `node --experimental-strip-types tools/test_local_models.mjs` (offline, against a fake Ollama
server; 16 checks).

### Context safety for local / long sessions

`product/extensions/context-guard.ts` protects the model context from one pathological tool result
filling the whole window. Qwen4's tokenizer can turn dense Windows registry/path output into almost
**one token per character** (a 51 KB command dump was measured at 47,857 tokens), while compaction
estimates output at roughly four characters per token. When such a result lands in the recent tail,
compaction keeps it, the context reaches ~97%, the next response is truncated, and `/compact` reports
`Nothing to compact (session too small)`.

The guard:

- caps tool results before they are saved (default 8,000 chars for shell/search output, 24,000 for
  file reads, 12,000 for other tools);
- trims oversized tool results already in the active context on every request, so an affected chat
  recovers on the next message;
- if the previous recorded usage is still over the model's input budget, uses a tighter emergency
  cap for that request;
- restores the output budget when stale high-water usage would otherwise clamp the next request to
  one token (`max_tokens` is raised to a safe value after the prompt has been shrunk);
- adds the `/context-guard` command to show current limits and usage.

For a Qwen4 model on the 65,536-token context, keep `maxTokens` at **16,384** (the local-models
default) rather than 32,000; 32,000 leaves too little input room once tool output is dense. The
guard can be tuned with `APPELLO_CONTEXT_GUARD_TOOL_CHARS`, `APPELLO_CONTEXT_GUARD_EMERGENCY_CHARS`
and `APPELLO_CONTEXT_GUARD_SAFETY_TOKENS`, or disabled with `APPELLO_CONTEXT_GUARD=0`.

Test: `node --experimental-strip-types tools/test_context_guard.mjs` (offline).

### Session memory / token trimming

`product/extensions/session-memory.ts` keeps long chats cheap without needing a new chat:

- It keeps the current turn and the newest completed turns verbatim, injects a compact
  **memory card**, and lets older turns leave the live context. The original pi session JSONL is
  never deleted; it remains the full transcript archive.
- The card is **hybrid**: deterministic facts (goal, user requests, file edits, commands, errors,
  to-dos) plus an optional model-written summary refreshed in the background.
- Memory is **isolated per chat**: starting or running separate chats in the same workspace never
  copies another chat's facts, model summary or archive references into the live prompt. Existing
  chats that had inherited memory under the old default are cleaned from their own transcript on
  the next request. The **Session memory** bar has an on/off toggle, and the card is labelled
  background data, lists the memory file and transcript paths, and relies on the existing
  `read`/`grep` tools — no extra tool schema is added to every request.
- The composer footer has a **New chats inherit memory** pill. It is off by default; turning it on
  lets the next new chat in that workspace carry the most recently updated chat's memory. Existing
  chats keep their own memory either way.
- The on/off toggle disables trimming and memory injection for that workspace (`disabled` marker);
  memory files live under `~/.pi/agent/session-memory`. The `/session-memory` command supports
  `status`, `on`, `off`, and `refresh`.
- The composer's **Active memory** document icon now lists the **current session memory archive**
  first (with its live content), followed by the normal AGENTS.md / CLAUDE.md files.
- When session memory is enabled, `pi-vcc`'s `overrideDefaultCompaction` ships off so two summary
  systems do not compete. Pi's normal compaction remains as a fallback.

Env overrides: `APPELLO_SESSION_MEMORY=0`, `APPELLO_SESSION_MEMORY_DIR`,
`APPELLO_SESSION_MEMORY_CARD_TOKENS`, `APPELLO_SESSION_MEMORY_RECENT_SHARE`,
`APPELLO_SESSION_MEMORY_SUMMARY_TOKENS`. `APPELLO_SESSION_MEMORY_AUTOCARRY=1` sets the default for
workspaces that have no saved toggle choice; the per-workspace toggle overrides it.

Tests: `node --experimental-strip-types tools/test_session_memory.mjs` and
`node --experimental-strip-types tools/test_multi_chat_isolation.mjs` (offline).

### Ready-made Qwen4-35B-A3B local setup

[`examples/qwen4-local`](examples/qwen4-local) packages the Swift-Qwen4-35B-A3B LiberShift local
setup used with Appello Harness: a one-command resumable downloader for two GGUF files from
[akumaburn/Swift-Qwen4-35B-A3B-LiberShift-MACaQ-GGUF](https://huggingface.co/akumaburn/Swift-Qwen4-35B-A3B-LiberShift-MACaQ-GGUF)
(`Swift-Qwen4-35B-A3B-LiberShift-MACaQ-R-Q3_K_M.gguf` and
`mmproj-Swift-Qwen4-35B-A3B-LiberShift-F16.gguf`, about 30.4 GB total; MTP drafting is built into
the model, so there is no separate MTP file), plus the ready-made
`start-llamacpp-qwen4-256k-mtp.cmd` launcher and its `qwen4-256k-mtp.ini` llama.cpp router preset.
The preset serves the alias `Swift-Qwen4-35B-A3B-256K-MTP-Vision` on **port 8080** in router mode
with 262,144-token context, `ngl=99`, flash attention on, q8_0 K/V cache, `spec-type=draft-mtp`
with `spec-draft-n-max=2` and q8_0 draft cache, `mmproj-offload=false` and `load-on-startup=true`.
The launcher opens a **Qwen4 256K MTP Vision** window and waits on it with `/wait`.

On macOS, `examples/qwen4-local/setup-qwen4-macos.sh` downloads the same two GGUF files and
installs the Apple Silicon Metal / Intel CPU launcher (`start-llamacpp-qwen4-macos.command`) and
the `shim.js` Ollama API shim; the Windows installer and desktop app remain Windows-only.

```powershell
powershell -ExecutionPolicy Bypass -File examples\qwen4-local\setup-qwen4.ps1
```

The script downloads about 30.4 GB with `hf` or `curl.exe` (resumable), verifies the file sizes,
downloads the latest Windows x64 `llama.cpp` build into `%USERPROFILE%\llamacpp` when
`llama-server.exe` is missing (CUDA 13.5 by default; `-LlamaCppBackend auto` picks CUDA 13.5 for
RTX 50-series, CUDA 12.4 for other NVIDIA GPUs, Vulkan for AMD/Intel and CPU otherwise), replaces
a Vulkan/CPU folder when a CUDA backend is selected and verifies `ggml-cuda.dll` + `cudart`, then
copies the launcher, preset and `shim.js` into `%USERPROFILE%\.pi\agent\launchers` for
**More → Local Launchers**. The portable restore also includes this folder at
`<remote-dir>\examples\qwen4-local`. Override paths with `-LlamaCppDir`, `-ModelDir`, `LLAMACPP`
or `MODELDIR`. The legacy adaptive `start-llamacpp-qwen4-tuned.cmd` and its GPU/VRAM profile
helpers stay in the folder for older setups, and Appello-managed old launchers are migrated to the
new 256K launcher on update. See
[`examples/qwen4-local/README.md`](examples/qwen4-local/README.md) for options and manual commands.

## Scheduled automation tasks

**Automations** in the sidebar opens the scheduler as a full-page view over the chat. The right-side
tools panel is hidden while it is open, so the task list has the whole stage.

- **Find and filter:** Enabled, Paused, Ended and All tabs, free-text search, and cards that show the
  schedule, time zone, workspace, session mode, next/last run and instruction.
- **Create manually:** name, instruction, **Run in** (reuse one dedicated session or create a new
  session each run), linked workspace, Repeat (Once, Daily, Weekdays or Weekly), date or weekday,
  time and IANA time zone.
- **Create in a session:** opens a new chat with a prepared prompt. The agent uses the bundled
  `automation_create` tool to save the task; recommended templates such as Daily brief, Weekly review
  and Issue scan prefill the same prompt.
- **Manage:** Pause/Resume, Run now, Edit and Delete. One-time tasks move to Ended after running;
  repeating tasks compute their next run. Tasks persist in `~/.pi/agent/automations.json`.
- **Isolated runs:** each due task starts a headless child pi process in its linked workspace with a
  stable `--session-id` (`automation-<task-id>`), so the open TUI chat is not switched or interrupted.
  Overdue tasks run when Appello/pi next starts. Automation runs need Appello/pi running and a
  reachable model provider.

![Recommended automation templates including Daily brief, Weekly review, Issue scan, Plugin compatibility check, Topic and paper tracking, Branch and worktree cleanup, Weather and travel and Weekly workout plan](docs/automation-templates.png)

## Agent teamwork

The **Agent teamwork** row in the web UI model menu is the on/off switch for `pi-crew` +
`pi-dev-team`. Off removes the two packages from `settings.json` and reloads the extension runtime
(single-model mode); On puts them back with any version pins preserved. Background jobs and SSE
clients survive the reload (shared registry in `pi-remote.ts`). While a turn is streaming, the
reload is deferred until the agent is idle.

The crew panel reads finished and active runs from `.pi/teams/state/runs`, `.crew/state/runs` and
pi-crew's user-level `~/.pi/agent/extensions/pi-crew/state/runs` (plus
`PI_CREW_HOME`/`PI_TEAMS_HOME` overrides). It shows each step's model, duration and summary, keeps
the session-bar indicator visible as **teamwork on** between runs, and lets you clear finished runs.
**Watch live** / **View log** opens a read-only run dialog with agent progress, recent tools and
output, team activity and the summary; the `GET /crew/live?runId=...` endpoint is served by the hub.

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
[`.github/workflows/release.yml`](.github/workflows/release.yml): it runs the tests, bootstraps the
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

## FAQ

**What is Appello Harness?**
A Windows distribution of the pi coding agent with the pi-remote web and phone bridge, dynamic
Ollama model discovery, scheduled Automation tasks, pi-crew and pi-dev-team agent teamwork,
background jobs, a goal loop and a one-click installer.

**Is it free and open source?**
Yes. MIT licensed; the installer and portable zip are free downloads from the releases page.

**Does it work with local models and Ollama?**
Yes. The `local-models` extension registers the Ollama provider and queries `OLLAMA_HOST` every
refresh. No model ids are hardcoded. A ready-made Swift-Qwen4-35B-A3B LiberShift downloader and the
256K MTP Vision `llama.cpp` router launcher live in [`examples/qwen4-local`](examples/qwen4-local);
it serves the model on port 8080, and the legacy adaptive launcher stays available for smaller
GPUs with its 24 GB, 12 GB, 11 GB, 8 GB and CPU fallback profiles.

**Can I schedule tasks to run automatically?**
Yes. Open **Automations** in the sidebar, then use **+ New → Create manually** for a full schedule form
or **Create in a session** to have the agent create the task from chat. Tasks appear under Enabled,
Paused, Ended and All with search, and can be paused, resumed, run now, edited or deleted. Schedules
live in `~/.pi/agent/automations.json`; due runs execute in dedicated headless pi sessions while
Appello/pi is running with a reachable model provider.

**How do I turn Agent teamwork on or off?**
Model menu → Agent teamwork → Off or On. Off removes `npm:pi-crew` and `npm:pi-dev-team` from
`settings.json` and reloads the runtime; On puts them back.

**Do background jobs survive a reload?**
Yes. Jobs, clients and the replay buffer live in a process-wide registry adopted by the reloaded
extension. Only a real pi exit or session switch stops them.

**Can I use it from my phone?**
Yes. The bridge serves a responsive 9:16 layout at the same URL and the repo includes an Android
WebView client. Keep the token private and expose the bridge only on trusted networks.

## License and credits

MIT licensed. pi is the coding agent runtime by [pi.dev](https://pi.dev); this project is not
affiliated with or endorsed by its authors. Screenshots use sample sessions generated for the site.
