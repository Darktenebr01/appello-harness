# Features, screens and FAQ

Detail moved out of the README so it can stay short. See [README.md](../../README.md) for install steps and the feature summary.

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
  model's window. See the [session memory guide](session-memory.html).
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
| ![Crew panel showing a pi-crew fast-fix run with explore, execute and verify steps](../crew.png) | ![Background jobs popover and Environment card with a running dev server and a finished test run](../jobs.png) |

| Local Ollama models | Agent teamwork switch |
| --- | --- |
| ![Model picker listing configured providers and local Ollama models discovered from a running server](../models.png) | ![Agent teamwork toggle menu with Off and On options](../teamwork.png) |

| Scheduled automation tasks | Create manually or in a session |
| --- | --- |
| ![Automation tasks page with Enabled, Paused, Ended and All tabs, search and scheduled Daily brief and Weekly review cards](../automation.png) | ![Create manually panel with automation task name, instruction, linked workspace, repeat, time and time zone fields](../automation-create.png) |

<p align="center">
  <img src="../mobile.png" width="300" alt="Appello Harness phone layout with a chat, background jobs, goal bar and composer">
</p>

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

![Recommended automation templates including Daily brief, Weekly review, Issue scan, Plugin compatibility check, Topic and paper tracking, Branch and worktree cleanup, Weather and travel and Weekly workout plan](../automation-templates.png)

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
256K MTP Vision `llama.cpp` router launcher live in [`examples/qwen4-local`](../../examples/qwen4-local);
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
