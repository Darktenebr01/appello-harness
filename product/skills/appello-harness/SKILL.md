---
name: appello-harness
description: Orientation for Appello Harness — a Windows distribution of the pi coding agent with the pi-remote web and phone bridge, a live browser demo, dynamic Ollama discovery, named workspaces with strict Workspace Write approvals, clickable path chips, background jobs, scheduled Automation tasks, and the Agent teamwork switch. Use when editing `pi-remote.ts` or `web/index.html`, changing the docs site or live demo, debugging bridge/SSE/reload/jobs/settings/workspaces/approvals/teamwork, building a release or Android APK, or sharing the project through pi.dev/Pi packages.
---

# Appello Harness

Appello Harness packages pi for Windows: an installer and portable archive, a bridge
extension that serves a single-file web/phone UI, local Ollama model discovery, background
jobs, agent teamwork, and a GitHub Pages site with a static live browser demo.

Paths below are relative to a source checkout. The installed app puts extensions under
`~/.pi/agent/extensions`, the skill under `~/.agents/skills/appello-harness`, and the web UI
in the pi-remote install directory. If `LOCAL.md` sits beside this file, read it for this
machine's checkout, live bridge and publishing notes.

## Layout

| What | Where |
|---|---|
| Bridge extension | `product/extensions/pi-remote.ts` (installed: `~/.pi/agent/extensions/pi-remote.ts`) |
| Local models extension | `product/extensions/local-models.ts` |
| Auto-continue extension | `product/extensions/auto-continue.ts` |
| Context guard extension | `product/extensions/context-guard.ts` |
| Session memory / token trimming extension | `product/extensions/session-memory.ts` |
| Web research backend (primary) | `npm:donsetch@5.9.3` package — registers `web_search`, `web_fetch`, `web_crawl`, `web_screenshot` (local Rust binary, no API keys) |
| Web research fallback tools | `product/extensions/web-tools.ts` (installed: `~/.pi/agent/extensions/web-tools.ts`; keyless `web_search_bing`, `web_fetch_research`) |
| Researcher agent (pi-crew) | `product/agents/researcher.md` (installed: `~/.pi/agent/agents/researcher.md`) |
| Web UI (single file) | `web/index.html` (served by the bridge) |
| Settings dialog | `web/index.html`; commands handled in `pi-remote.ts` (see **Settings** below) |
| Skill source / installed copy | `product/skills/appello-harness/SKILL.md` / `~/.agents/skills/appello-harness/SKILL.md` |
| Website | `docs/`; <https://darktenebr01.github.io/appello-harness/> |
| Live demo | `docs/demo.html` (generated); <https://darktenebr01.github.io/appello-harness/demo.html> |
| Live demo sources | `web/index.html`, `tools/demo-mock.js`, `tools/build_demo.py` |
| Pi package | `package.json` (extensions + skill + web UI; for `pi install`) |
| Release inputs | `VERSION`, `VERSIONING.md`, `CHANGELOG.md`, `.github/workflows/release.yml` |
| Installer / archive builders | `installer/`, `portable/` |
| Android WebView client | `android/` |
| Repository | <https://github.com/Darktenebr01/appello-harness> |

Env: `PI_REMOTE_PORT` (8420), `PI_REMOTE_HOST` (0.0.0.0), `PI_REMOTE_WEB` (web dir),
`PI_REMOTE_TOKEN`.

## Releases, website and live demo

Read [references/maintainer.md](references/maintainer.md) before a version bump, release
asset, website edit or demo change. The non-negotiables:

- Keep `VERSION`, `VERSIONING.md`, `CHANGELOG.md`, README/docs version labels, the Android
  version and the `vX.Y` tag/title in sync. `VERSION` drives installer filenames.
- `.github/workflows/release.yml` builds and attaches the Windows zip/exe on a `v*` tag.
  It does not build the Android APK or the website: build the debug-signed APK locally and
  attach it manually; push `main` for GitHub Pages.
- `docs/demo.html` is generated from `web/index.html` and `tools/demo-mock.js`. Never edit
  it directly. Run `python tools/build_demo.py` after changing either and retest the demo.

## Bridge in 60 seconds

- `GET /` web UI (no-store), `GET /events` SSE (5000-line replay buffer, every agent event +
  `response`/`job_*`/`goal`/`pi_exit`), `POST /cmd` JSON commands, `GET /version` (instance
  start + index.html mtime — the UI polls it every 10 s and reloads itself), plus
  `/sessions`, `/files`, `/file`, `/web`, `/export`, `/upload`, `/upload-file`, `/history`,
  `/automation/live`, `/debug`.
- Auth: one token, accepted as `?token=`, bearer, or the `pi_remote` cookie the UI unlock
  page sets.
- Phone prompts go through `pi.sendUserMessage()` so they appear live in the TUI and vice
  versa.
- `handleCmd` switches on `rec.type`; every reply is `respond(command, data, success)` →
  SSE `{type:"response",command,...}`. Commands include `prompt`, `prompt_image`, `abort`,
  `compact`, `new_session`, `switch_session`, `fork`, `get_state`, `get_messages`,
  `get_available_models`, `set_model`, `set_thinking_level`, `set_teamwork`, `crew_list`,
  `crew_clear`, `job_start`, `job_list`, `job_kill`, `job_clear`,
  `get_goal`/`set_goal`/`pause_goal`/`clear_goal`, `get_automations`, `create_automation`,
  `update_automation`, `delete_automation`, `run_automation`, `get_team_templates`,
  `create_team_template`, `update_team_template`, `delete_team_template`, `get_skills`,
  `get_memory`, `get_tree`,
  `navigate_tree`, `rename_session`, `open_url`, `open_folder`, `open_path`,
  `pick_folder`, `add_workspace`, `remove_workspace`, `get_workspaces`, and the settings commands
  below.
- The HTTP server is per-instance, but `globalThis.__piRemoteServers` lets a reloaded
  instance take over the port; `tryListen()` closes the previous listening socket.

## Settings in the browser

The Settings dialog opens from the sidebar connection status or **More → Settings**. It has
Account, General, Models and Agent presets tabs. The Models tab reads
`get_settings_state` and uses `save_provider`, `set_api_key`, `delete_provider`,
`fetch_provider_models` and `open_config_file`.

- Provider credentials live in `~/.pi/agent/auth.json`; provider definitions and models in
  `~/.pi/agent/models.json`. The dialog can open both files through the bridge.
- Built-in providers come from pi's model catalog. `custom: true` providers define their
  own `baseUrl`, `api` protocol and model list. A `save_provider` payload carries
  `providerId`, `custom`, `apiKey`, and for custom providers `name`, `baseUrl`, `api` and
  `models`; each model has `id`, `name`, `reasoning`, `input`, `contextWindow` and
  `maxTokens`.
- A saved provider must appear in `get_available_models` and therefore in the Model menu.
  Keep the bridge's auth/model-registry logic and the settings UI payloads aligned when
  changing either side.

## Reload semantics (the main gotcha)

- `ctx.reload()` (or `/reload`) re-imports extensions in the same Node process and refuses
  while the agent is streaming or compacting ("Wait for the current response to finish
  before reloading"). When a reload is requested mid-turn, defer it to `agent_settled`.
- Reloaded instances must survive each other. `globalThis.__piRemoteShared` holds
  `{ replay, clients, jobs }`; the new instance adopts it. `session_shutdown` returns early
  when `event.reason === "reload"` so background jobs are not killed; child stdout listeners
  from the old instance mutate the same job objects and broadcast into the shared client
  set.
- After an edit to `pi-remote.ts`, the running bridge still has the old code until a reload.
  The UI's `/version` poll only reloads the page, not the extensions.
- SSE clients get the replay buffer first; when scripting a check, take the last matching
  `response` line (or filter by timestamp), not the first — old responses are replayed.

## Agent teamwork switch

The web UI's model menu has Agent teamwork On/Off. State is read from `settings.json`
`packages` (not localStorage):

- **Off**: `setTeamwork(false)` removes `npm:pi-crew` and `npm:pi-dev-team` (also matches
  `@version` pins) from `~/.pi/agent/settings.json` `packages`, then reloads. The packages
  unload, so their tools and prompt sections disappear — single model only.
- **On**: puts the exact entries back (pin preserved) and reloads.
- `get_state` reports `teamwork` from the file so the menu never lies. The UI prefixes
  outgoing prompts with the `TEAMWORK_NUDGE` policy only when it is on. For a team request it
  requires actual pi-crew `Agent` calls before work or announcements, forbids calling the request
  tiny, forbids substituting `dev_team_brief` for `Agent`, and says teammates are not online until
  Agent calls return. `/sessions` strips the nudge from the sidebar title. For ordinary single-agent
  tasks it still allows delegation where it helps.
- The switch is global (user-level packages), and the running turn defers the reload to
  `agent_settled`.

## Team templates

- **More → Team templates** opens a full-page view using the same shell/card/panel classes as
  Automation tasks. Each saved template has `id`, `name`, `description`, `workspace` and `prompt`.
- Templates persist in `~/.pi/agent/team-templates.json`; bridge commands are
  `get_team_templates`, `create_team_template`, `update_team_template`,
  `delete_team_template` (all parent-only) and a `team_templates_changed` broadcast.
- The form defaults a new template to the current workspace; the dropdown also has *Current
  workspace at start* (empty workspace stored). A concrete workspace must exist when saved.
- **Start team** requires `teamworkOn`. It hides the page, sends `new_session` with the template
  `cwd` (optional param on `hubNewSession`), waits for `session_switched`, then sends the prompt
  prefixed with `TEAMWORK_NUDGE` directly. The new session becomes active; other chats keep
  running. A 15s guard cancels a start that never switches.
- Sidebar/top-right More both expose the entry. Demo mock seeds two templates and supports all four
  commands; `new_session` in the demo ignores `cwd`.

## Workspaces, permissions and clickable paths (1.9.9)

- **Named workspaces:** `add_workspace {name, path}` adds a saved workspace to
  `~/.pi/agent/pi-remote-workspaces.json` (list of `{name, path}`), exposed by
  `get_workspaces`; `remove_workspace {name}` deletes it and keeps chats. The sidebar
  **Add workspace** dialog uses `pick_folder` (native OS folder dialog on the hub; returns
  `{path}`) then creates a chat rooted there. A chat is
  listed under every saved workspace whose folder contains its cwd (prefix match); a workspace
  with no chats is still shown. Workspaces are shared with the Automations and Team templates
  dialogs.
- **Access modes:** Read Only blocks writes/commands; Full access skips prompts; Workspace Write
  (1.9.9) only runs silently when everything a tool touches resolves inside the selected
  workspace.
  - File tools (`read`, `write`, `edit`, `grep`, etc.): every path argument is resolved; any
    path outside the workspace triggers approval.
  - Command tools (`bash`, `background_job`): the command is scanned for path-like tokens and
    environment expansions (Windows drives, UNC, `~`/`~user`, POSIX/Git-Bash `/c/`, `..`
    escapes, env vars). URLs are stripped first. Outside paths produce `Touches:` (deduped) and
    approval; commands that stay inside run silently.
  - The scanner helpers live in `pi-remote.ts` (`commandOutsidePaths`, `describeCommandSteps`,
    `formatApproval`/approval summary); raw command and `Touches:` are always shown.
- **"What this does" summary:** command approvals add an offline heuristic step list (verb +
  target; `&&`/`;` → THEN, `||` → OR). Shown on the web permission card and in the TUI confirm
  text when no client is attached.
- **Clickable path chips:** inline code spans in chat messages that look like absolute local
  paths render as `code.pathlink` chips; clicking opens a menu with **Open** and **Open folder**
  (`open_path {path, reveal}`, handled by the hub's desktop host: `reveal` opens Explorer with
  the item selected). In the demo mock `open_path` is a stub; ordinary relative paths and URLs
  stay plain code.

## Ready-made Qwen4 256K MTP Vision setup (1.9.9)

- `examples/qwen4-local` targets **Swift-Qwen4-35B-A3B LiberShift** from
  `akumaburn/Swift-Qwen4-35B-A3B-LiberShift-MACaQ-GGUF` (upstream `ukisai/Swift-Qwen4-35B-A3B`):
  two files, `Swift-Qwen4-35B-A3B-LiberShift-MACaQ-R-Q3_K_M.gguf` (29,472,646,432 bytes) and
  `mmproj-Swift-Qwen4-35B-A3B-LiberShift-F16.gguf` (899,283,584 bytes), about 30.4 GB total.
  MTP drafting is built into the model; there is no separate MTP file.
- `setup-qwen4.ps1` downloads with `hf` or resumable `curl.exe`, verifies sizes, installs the
  latest `ggml-org/llama.cpp` Windows x64 build when `llama-server.exe` is missing, and copies
  `start-llamacpp-qwen4-256k-mtp.cmd`, `qwen4-256k-mtp.ini` and `shim.js` into
  `%USERPROFILE%\.pi\agent\launchers`. `-LlamaCppBackend` defaults to `cuda-13.5`; in `auto`,
  RTX 50-series gets CUDA 13.5, other NVIDIA CUDA 12.4, AMD/Intel Vulkan, else CPU. A non-CUDA
  folder is replaced when CUDA is selected; verify `ggml-cuda.dll` + `cudart64_*.dll`.
- The launcher runs `llama-server.exe --models-preset qwen4-256k-mtp.ini --host 127.0.0.1
  --port 8080` in router mode (no `-m`; required for pi 1.11's built-in llama.cpp provider),
  in a window titled **Qwen4 256K MTP Vision** with `start ... /wait`. Preset alias
  `Swift-Qwen4-35B-A3B-256K-MTP-Vision`, `c=262144`, `np=1`, `ngl=99`, `fa=on`, q8_0 K/V,
  `spec-type=draft-mtp`, `spec-draft-n-max=2`, q8_0 draft K/V, `mmproj-offload=false`,
  `load-on-startup=true`. The legacy adaptive `start-llamacpp-qwen4-tuned.cmd` /
  `qwen4-profile.ps1` / `qwen4-hardware.ps1` stay in the folder for the old three-file model
  but setup no longer installs them; Appello-managed old launchers migrate on update.
- The release workflow and `tools/ci-bootstrap-pi.ps1` pin pi `1.11.0` (bundled runtime in
  1.9.9). `product/config/pi-crew.json` now ships the local defaults
  (`hermeticWorkers: false`, `defaultSubagentModel:
  llama.cpp/Swift-Qwen4-35B-A3B-256K-MTP-Vision`, `maxAutoFallbacks: 0`, notifications off);
  existing installs keep theirs and `install.ps1` preserves `team-templates.json`.

## Background jobs

- Started from the UI chip / `job_start` or by the agent through the `background_job` tool.
  Jobs run detached (`shell:true`) and stream over SSE (`job_started` / `job_output` /
  `job_exited` / `job_cleared`), cancel via `job_kill` (`taskkill /T /F` on Windows, process
  group on POSIX).
- The session-bar chip doubles as the turn status while streaming and is clickable; the
  empty Environment card offers "New background command". `get_tools` can diagnose which
  tools are active.
- Jobs survive reloads (shared registry above); `job_clear` drops finished ones. The
  Environment card sorts by start time, expands command output, and exposes Copy/Stop.
- Since v1.9 each live chat runs in its own worker process, so `SHARED.jobs` is per
  process. `job_list`, `job_kill`, `job_clear`, `launcher_stop` and `get_launchers` are
  hub-coordinated (`PARENT_ONLY_COMMANDS`): the hub merges its own jobs with every ready
  worker's `GET /jobs` and forwards kill/clear/launcher-stop to the owning worker. The
  Environment card and session-bar chip show all chats' jobs with a chat label; inline
  chat job blocks stay scoped to the current chat. `job_list` responses carry a request
  `nonce` so replayed SSE responses cannot overwrite the client job table.

## Automation tasks

- **Sidebar -> Automations** opens a full-page Automation tasks view over the chat (right tools panel
  hidden while open). It has Enabled/Paused/Ended/All tabs, search, recommended templates, and
  **+ New -> Create manually / Create in a session**.
- Manual form: name, instruction, Run in (`reuse` one dedicated session or `new` each run), linked
  workspace, repeat (`once`, `daily`, `weekdays`, `weekly`), date/weekday, HH:MM time, IANA time zone.
- Tasks persist in `~/.pi/agent/automations.json`. Bridge commands: `get_automations`,
  `create_automation`, `update_automation` (also status pause/resume), `delete_automation`,
  `run_automation`. Each response carries `automations`; changes also broadcast
  `automations_changed`. Cards expose Pause/Resume, Run now, Edit, Delete.
- `automation_create` tool lets the agent create a task from a session. Create in a session opens a
  new chat with a prepared prompt; recommended templates prefill the same prompt.
- The scheduler ticks every 15s. Due tasks run in a headless child pi process in the linked workspace
  with `--session-id automation-<task-id> --approve -p -- <instruction>`. `reuse` keeps that session
  id; `new` makes a fresh id per run. One-time tasks become `ended`; repeating tasks reschedule;
  overdue tasks catch up when the bridge starts. The open chat is not switched.
- The child gets `APPELLO_AUTOMATION_CHILD=1`; `piRemote` installs the headless automation guards
  (forces `crew_agent`/`Agent` `run_in_background=false` and `team.async=false`, and injects an
  `APPELLO AUTOMATION MODE` note) then returns so the child does not start a second bridge/server.
  Print mode is single-shot: background agents end the first turn, their results are never collected,
  and the detached runner can keep the child alive until the watchdog timeout. The child still loads
  local-models etc. `pi-crew` worker processes (`PI_CREW_DEPTH>0`) also never start a bridge.
- Automation children set `PI_CREW_HERMETIC_WORKERS=0`, so pi-crew workers load the normal extension
  stack including the DonSeTch package (`web_search`, `web_fetch`, `web_crawl`, `web_screenshot` — local
  Rust binary, no API keys) plus `web-tools.ts` keyless `web_search_bing` and `web_fetch_research`
  fallbacks. `npm:donsetch@5.9.3` is listed before `npm:pi-dev-team@0.6.0` in `settings.json`, so
  DonSeTch owns the shared `web_fetch` name (pi keeps the first registration per tool name). The
  automation prompt directs web research to `crew_agent` `subagent_type: "researcher"`
  (read-only; returns sourced findings; the main session writes files). An automation run closes any
  open interactive worker for its session and blocks opening that chat until it finishes, avoiding two
  writers and stale pi-crew notification turns competing with the headless run. The Automations card's
  read-only **Watch live** dialog polls `GET /automation/live?id=<task-id>` and shows status, elapsed
  time, manager entries (text/tool calls/results), and team-agent progress/tool counts without creating
  a worker. After the run, **View log** shows the last snapshot and the chat can be opened fresh. The
  old `agent_end` worker-refresh hook remains for already-idle workers. Provider-native `web_search` is
  retired: it still fails on llama.cpp (`/api/web_search` 404). Use DonSeTch's `web_search`/`web_fetch`
  first and the keyless `web_search_bing`/`web_fetch_research` as fallbacks.
  The automation watchdog defaults to 90 minutes and can be overridden with
  `APPELLO_AUTOMATION_TIMEOUT_MINUTES`.
- Task `lastStatus`/`lastError`/`lastDurationMs`/`runCount` record results. Runs need Appello/pi
  running and a reachable model provider. `automationRunning` + the interval timer live in
  `globalThis.__piRemoteShared` so reloads can clear the old interval and adopt in-flight runs.
- A `reuse` task archives its old automation transcript before the next run when the previous run
  failed/timed out or the session exceeds 2 MB. If a stopped worker still holds the JSONL on Windows
  and the archive cannot move it, the task switches to a fresh session id instead of reusing the
  poisoned history. Same-day complete reports/research files are verified and reused by the prompt.
- The shipped `researcher` agent has hard budgets (`maxTurns: 20`, `maxTokens: 4096`, at most 20 web
  calls, under 1,500 words) and returns findings in its final message because it is read-only. The
  automation prompt gives the manager a planning deadline 15 minutes before the watchdog, blocks
  whole-disk `find /` commands and stale team-state polling, and requires report + continuity-log files.
- Demo mock supports all automation commands plus seeded tasks (`tools/demo-mock.js`). `docs/demo.html`
  must be rebuilt after UI/mock changes.

## Crew panel (pi-crew runs)

- pi-crew writes project runs under `<cwd>/.pi/teams/state/runs` or `<cwd>/.crew/state/runs`
  and user-level/background runs under `~/.pi/agent/extensions/pi-crew/state/runs`
  (`userCrewRoot`; `PI_CREW_HOME` / `PI_TEAMS_HOME` can override the home). The bridge scans
  both the project root (including ancestors) and the user root, plus
  `artifacts/<runId>/summary.md`; `crew_list` returns at most 12 newest snapshots. Active
  statuses are `queued`, `planning`, `running`. `crew_list` / `crew_clear` are parent-only
  commands handled by the hub using the active session cwd.
- `crew_clear` (optional `runId`) deletes finished run folders and their artifacts — active
  runs are skipped, artifacts only deleted inside the owning crew root. The hub also skips
  active runs when the UI clears.
- Panel: with Agent teamwork on, the badge shows the active/latest run and otherwise stays
  visible as "teamwork on"; it hides when the switch is off. Per-run `×` and "Clear finished"
  remove runs locally at once and on disk. The per-run **Watch live** / **View log** button opens
  `/crew/live?runId=...` in a read-only dialog with agent progress, recent tools/output, and
  team activity. The live endpoint is handled by the hub so it works while a worker is busy.

## Local models (`product/extensions/local-models.ts`)

No model ids are hardcoded in `models.json`. The `local-models` extension registers the
`ollama` provider with a `refreshModels` callback that asks the running Ollama server
(`OLLAMA_HOST`, default `http://127.0.0.1:11434`) for its current list (`/v1/models`,
falling back to `/api/tags`), then enriches each model with `/api/show` hints (`num_ctx` →
contextWindow; `qwen3`/`qwen4`/`r1`/`qwq`/`reasoner` names and `thinking`/`reasoning`
capabilities → reasoning; `vision`/`image` capabilities and llava/vl names → image input).
`get_available_models` in the bridge refreshes provider catalogs (4 s budget) before listing,
so the web UI's Model menu shows what is actually running. The Qwen4 Ollama shim advertises
`capabilities: ["completion", "vision", "thinking"]`. Test with
`node tools/test_local_models.mjs` against a fake Ollama server (16 checks).

## Context guard (`product/extensions/context-guard.ts`)

- Guards against one giant tool result filling the context. Qwen4 tokenizes dense Windows
  registry/path output at nearly one token per character (51,323 chars = 47,857 tokens), while
  compaction estimates chars/4 and keeps that result as the recent tail; context reaches ~97%,
  the next response is truncated, and `/compact` says `Nothing to compact (session too small)`.
- `tool_result` hook caps text parts before saving: shell/search 8,000 chars, read 24,000,
  other tools 12,000. Image parts are preserved.
- `context` hook caps oversized tool results already in the session on every request. If
  `ctx.getContextUsage().tokens` exceeds `contextWindow - maxTokens - safety`, it applies
  emergency caps (shell 1,500, read 6,000, other 2,500) for that request.
- `before_provider_request` hook: pi-ai's `clampMaxTokensToContext` uses the last recorded
  usage, which can clamp the next request to 1 output token even after the guard shrank the
  prompt. If the payload has `max_tokens`/`max_completion_tokens`/`max_output_tokens` below
  1024, estimate payload input conservatively (tool text /1.5, other /3, images 1500 each) and
  restore a safe budget (at least 1024, capped by model maxTokens).
- Env: `APPELLO_CONTEXT_GUARD=0`, `APPELLO_CONTEXT_GUARD_TOOL_CHARS`,
  `APPELLO_CONTEXT_GUARD_EMERGENCY_CHARS`, `APPELLO_CONTEXT_GUARD_SAFETY_TOKENS`. `/context-guard`
  reports limits + usage. Test: `node --experimental-strip-types tools/test_context_guard.mjs`.
- For Qwen4 (65,536 context) keep `maxTokens` at 16,384, not 32,000. local-models already
  defaults to 16,384.

## Session memory / token trimming (`product/extensions/session-memory.ts`)

- Keeps the current user turn plus the newest complete turns raw. Older turns leave the live request
  and a compact hybrid card is injected as a system message: deterministic facts (goal, user
  requests, decisions, files touched, commands, errors, to-dos) plus an optional background model
  summary. pi's session JSONL is never edited; the card points at the memory file and full transcript
  for `read`/`grep`. No new tool schema is registered (it would cost context every request).
- Storage: `~/.pi/agent/session-memory/workspaces/<sha256(cwd).slice(0,16)>/sessions/<session-key>.json|md`
  plus `latest.json`. `disabled` in the workspace dir turns the feature off for that workspace.
  `APPELLO_SESSION_MEMORY_DIR` overrides the root; `APPELLO_SESSION_MEMORY=0` disables it;
  `APPELLO_SESSION_MEMORY_RECENT_SHARE` (default 0.55), `..._CARD_TOKENS` (3000),
  `..._SUMMARY_TOKENS` (512), `..._SUMMARY_EVERY` (8 messages), `..._AUTOCARRY`
  override behavior. Automation children do not publish/load cross-session memory by default.
- A new chat in the same workspace (`branchMessages <= 1`) loads the previous session's card
  (`loadedFromPrevious`, `sourceSessionFile`). Session start also writes state for the web banner.
  The memory card is injected only when trimming, loaded-from-previous, or an existing archived
  count; short chats normally add zero card tokens to the live prompt.
- Bridge (installed pi-remote): `get_session_memory` reads the current session state + workspace
  `disabled` marker; `set_session_memory {enabled}` writes/removes `disabled` and broadcasts
  `session_memory`. The web UI renders `#memoryBar` above the composer with an on/off toggle,
  shown when the session-memory root exists. `/session-memory status|on|off|refresh` is the TUI
  command.
- `product/config/pi-vcc-config.json` now ships `overrideDefaultCompaction: false`; session memory
  is the primary historical trimmer, pi's normal compaction remains as fallback, and VCC no longer
  produces a competing summary.
- Tests: `node --experimental-strip-types tools/test_session_memory.mjs`; real-model checks cover
  auto-carry of a new chat and trimming a copied session while the transcript stays intact.

## Auto-compaction thresholds

- The pinned `npm:pi-auto-compact@1.4.0` package only supports one global threshold (minimum 30).
  Appello ships a patched `auto-compact.ts` in `patches/pi-auto-compact/` that adds a
  `modelThresholds` map keyed by `provider/model` and lowers the floor to 15. The installer,
  portable restore and `tools/ci-bootstrap-pi.ps1` copy it over
  `~/.pi/agent/npm/node_modules/pi-auto-compact/extensions/auto-compact.ts` after npm installs,
  and the release workflow verifies the patch. Keep those three steps when changing packaging.
- Threshold values are whole numbers from 15 to 98. The bridge reads and writes
  `~/.pi/agent/pi-auto-compact.json` (`threshold` and `modelThresholds`) through
  `get_compact_thresholds` and `set_compact_threshold`, broadcasts `compact_thresholds`, and the
  web Model menu shows a **Compact threshold** editor. The extension exposes
  `/compact-threshold model [15-98|reset]` in addition to its global command.
- The patched extension applies the current model's override before prompts and after tool
  batches, same as the global threshold. The unchanged fallback is the global threshold; missing
  override means that default.

## auto-continue.ts

Pi's threshold compaction does not retry the interrupted turn, and pi-crew's compaction
guard calls `ctx.compact()` mid-turn (reason `manual` with "Prioritize keeping pi-crew run
state ..." instructions), which aborts the turn. `auto-continue.ts` listens on
`session_before_compact` / `session_compact` and, when the compaction interrupted unfinished
work (tool result, user turn, aborted/empty assistant, or the crew-guard signature), sends a
  `[auto-continue] ...` message so the task resumes. It sends that message with
  `deliverAs: "followUp"` because compaction fires while the agent is still processing; without
  the delivery mode pi rejects it with "Agent is already processing". It skips user `/compact`
  and `willRetry: true`.

## Sharing on pi.dev

Pi's package gallery is npm-driven: an npm package with `keywords: ["pi-package"]` is
eligible for <https://pi.dev/packages>. The official pi repository auto-closes new issues
and PRs and requires `lgtm` approval before PRs, so do not send it promotional issues or
PRs. The repo root carries a prepared package manifest (`package.json`) exposing the
extensions, skill and web UI; it is published to npm as `appello-harness` and listed at
<https://pi.dev/packages/appello-harness>. Read
[references/pi-dev-sharing.md](references/pi-dev-sharing.md) for the package shape,
test steps, publication notes and community channels.

## Verify before claiming done

```bash
node --experimental-strip-types --check product/extensions/pi-remote.ts
node --experimental-strip-types --check product/extensions/local-models.ts
node --experimental-strip-types --check product/extensions/auto-continue.ts
node tools/test_local_models.mjs
python tools/build_demo.py
```

```bash
# inline UI script syntax
python -c "import re;h=open('web/index.html',encoding='utf-8').read();open('_chk.js','w',encoding='utf-8').write(re.findall(r'<script[^>]*>(.*?)</script>',h,re.S)[0])"
node --check _chk.js && rm -f _chk.js
```

Drive the live bridge from bash (token from `~/.pi/agent/pi-remote-token`):

```bash
T=$(cat ~/.pi/agent/pi-remote-token)
curl -s -N -m 3 "http://127.0.0.1:8420/events?token=$T" > /tmp/sse.txt &   # collect
curl -s -X POST "http://127.0.0.1:8420/cmd?token=$T" -d '{"type":"get_state"}'
grep -o '"command":"get_state".*' /tmp/sse.txt | tail -1
```

For pure helpers, extract the block from `pi-remote.ts` into a temp module (like
`clearCrewRuns`, `setTeamwork`) and run it with a fixture dir — cheaper than reloading the
live session. Clean temp files; `rm -rf` is blocked by the destructive guard, use `rm -f` +
`rmdir` or `python shutil.rmtree`.

## Known traps

- pi-crew's `modelFallback.defaultSubagentModel` default resolves to a provider with no key
  (deepseek) for direct `Agent` runs → set it in `~/.pi/agent/pi-crew.json` (or
  `PI_CREW_MODEL`) to a model available on this machine; the shipped template uses a local
  Ollama model. Async (`async: true`) crew workers spawn a child pi and also hit CLI lookup
  issues; prefer sync runs in this setup.
- pi-crew `agents.overrides.*.thinking = "high"` is set for all built-in agents in
  `pi-crew.json`.
- pi-crew hermetic workers (`--no-extensions`, default ON) strip the custom model providers
  from crew workers, so a pinned llama.cpp/ollama subagent model fails with "Model not
  found". The bridge sets `PI_CREW_HERMETIC_WORKERS=0` at extension load and the shipped
  `product/config/pi-crew.json` now sets `runtime.hermeticWorkers: false`; existing installs
  keep their own `pi-crew.json`, so if a live worker still cannot resolve its model set
  `runtime.hermeticWorkers: false` there as well.
- `settings.json` is rewritten by `setTeamwork`: serialize with 2-space indent + trailing
  newline and keep every unknown key intact.
- Reloading extensions drops `cmdCtxRef` in the new instance; `reloadExtensions()` falls
  back to `pi.sendUserMessage("/remote-reload", {expandPromptTemplates:true})` when no
  command context exists yet.
- `openWorkspaceFiles()` in the UI calls both `open_folder` and the in-app file dialog;
  workspace picker is `readWorkspaces()`.
- `docs/demo.html` can go stale silently: rebuild it after UI or mock changes and test the
  generated page, not just the source. The demo must keep `/version` stable or the UI
  reloads every 10 seconds.
