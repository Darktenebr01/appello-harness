# Changelog

## 1.9.18

**Fix: the thinking bubble disappeared the moment the answer started streaming.**

- **Bug:** during a turn that thinks first and then answers, the live `text_delta` handler rebuilt the assistant element from the answer text alone, dropping the thinking block that `thinking_delta` had just rendered. The bubble flashed and vanished as soon as the first answer token arrived.
- **Fix:** `text_delta` now keeps the thinking block in front of the answer text, exactly like the `thinking_delta` branch, so a thinking-then-answer turn shows both live.
- **Verified:** a new regression test (`tools/test_thinking.mjs`, wired into CI) covers the thinking-level API, history rendering, click-to-expand, syntax-colored code inside thinking, live streaming of thinking and text, and survival across a page reload. The DOM-level checks run when puppeteer-core and Chrome are present and skip cleanly otherwise. All existing suites still pass.

## 1.9.17

**Thinking blocks now read like the pi console: markdown with syntax-colored code.**

- **Colored thinking bubble:** the collapsible `thinking` block now goes through the same markdown + syntax highlighter as an answer, so fenced code blocks, inline code, bold, headings and lists inside thinking are formatted instead of plain gray text. Inline code shows purple, strings green, keywords purple, calls yellow; the prose stays italic gray.
- **Streaming and history match:** live `thinking_delta` streaming and the `message_end` / history renders share the same `thinkingHtml()` renderer.
- **Console palette for code blocks:** fenced code in answers and thinking uses the pi console colors — purple keywords, green strings, yellow function calls, cyan types, orange numbers, gray italic comments.
- Code blocks inside thinking get a compact variant (smaller header, neutral background) so they read as part of the bubble.

## 1.9.16

**Fix: the final answer could vanish from the chat after a page reload landed mid-turn.**

- **No SSE replay for the UI:** the page now opens `/events?replay=0` and rebuilds the transcript from `get_messages` + `get_state`, which it already requests on every connect. The old replay re-sent the last 5000 SSE lines as live events; streaming `message_update` deltas dominated that buffer, so a reload during a turn replayed a truncated fragment of it (including a `message_start` for the message still streaming) and the fresh history got ignored or appended below the fragment. The final `message_end` then wrote the answer into the replayed element above the history block, leaving the visible chat stuck on the previous tool card.
- **Authoritative history render:** `renderHistory()` clears the rendered transcript before it paints, and `resetChat()` drops the in-flight assistant element, so live events and history can never end up in the wrong order.
- **History replies match their request:** `get_messages` echoes the caller's `rid` and the page applies only the reply to its own pending request (older bridges without `rid` still work once).
- **Replay buffer keeps meaningful events:** `message_update` lines are no longer stored in the 5000-line replay buffer (they were 4900+ of the lines and ~60 MB); legacy clients still get the rest.
- **Worker relay no longer re-broadcasts old events:** the hub attaches to a chat worker with `replay=0`, so a relay reconnect cannot duplicate events in the UI.
- **Test:** `node --experimental-strip-types tools/test_chat_reload.mjs` (7 checks).

## 1.9.15

**Remote control: a monitor button in the chat bar lets an agent see your screen and drive mouse and keyboard.**

- **Monitor button:** next to "New chats inherit memory" in the composer bar. Enabled only in the desktop app; arms remote control for the current chat. While armed the pill turns into a red "AI can control your PC" bar with a STOP button.
- **Kill switch:** STOP, Esc twice within one second, or the global Ctrl+Alt+Q disarm instantly. The arm also ends on agent turn end, abort, 5 minutes idle, Windows lock, page reload and app exit. It is kept in memory only and is never saved.
- **Tools:** `rc_screen_capture`, `rc_mouse_move`, `rc_mouse_click`, `rc_mouse_drag`, `rc_mouse_scroll`, `rc_keyboard_type`, `rc_keyboard_key`, `rc_clipboard_get`, `rc_clipboard_set`. Coordinates are the captured monitor's physical pixels; the primary monitor is the default.
- **Safety:** the arm gate is unconditional (independent of the permission mode); pressing Enter, Alt+F4, Ctrl+W, Win+R or reading the clipboard asks on an approval card; a foreground-window denylist (password managers, UAC, regedit, Task Manager) and an elevated-window guard refuse instead of acting; 60 actions per arm; audit log in `~/.pi/agent/remote-control-<date>.jsonl`.
- **Bridge hardening:** binds 127.0.0.1 by default, `/cmd` rejects cross-origin and opaque-origin requests, and the in-app browser iframe no longer shares the bridge origin.
- **Shell:** `desktop/RemoteControl.cs`, `RcInput.cs`, `RcCapture.cs`, `RcWin32.cs` (Win32 SendInput/capture via P/Invoke, no new packages).
- **Smoke test:** `node --experimental-strip-types tools/rc-smoke.mjs`; docs in `docs/remote-control.md`.

## 1.9.14

**Web activity peek now also works from the tools panel's Quick actions home.**

- **Tools panel home counts as Quick actions open:** when the workspace has no tabs yet and the tools panel shows the Quick actions cards, a web tool opens the peek browser tab in a new workspace pane and closes it when the tool ends. The panel home comes back by itself.
- **Replayed events no longer open stale tabs:** the UI ignores `web_activity` events replayed by the SSE connection on page load or reconnect; it arms only after the `get_state` response.
- **Gates:** nothing happens when the tools panel is hidden (`right-hidden`) or when the narrow layout hides it (`display:none`).

## 1.9.13

**Web activity peek: the workspace browser tab shows the page an agent's web tool is reading.**

- **Web activity peek:** while an agent runs a web tool — DonSeTch `web_search`, `web_fetch`, `web_crawl` or `web_screenshot`, or the keyless fallbacks `web_search_bing` and `web_fetch_research` — and the Quick actions overlay is open, the harness opens one auto browser tab in that workspace pane and points it at the page the tool is reading. Searches open the DuckDuckGo results URL (`https://html.duckduckgo.com/html/?q=` + the encoded query); fetches, crawls and screenshots open the fetched URL. When the tool ends the tab closes and the Quick actions overlay that was open comes back. If Quick actions is not open, nothing happens.
- **One shared tab:** concurrent web tools reuse the same auto tab instead of stacking tabs, and it only closes once the last of them ends.
- **No external browser:** the peek renders in the existing workspace browser pane — the WebView2 pane in the desktop app, the `/web` proxy iframe in a browser client — so nothing new is installed and no external Chrome is launched.
- **Direct chats and pi-crew subagents:** the bridge broadcasts the activity for direct chat tool calls, and pi-crew subagents (which have no bridge of their own) POST theirs to the parent bridge's token-protected `POST /web_activity` route, so worker web tools get the same tab.
- **Fix:** `tool_execution_end` carries no `args`, so `webActivityFor()` returned null on the end phase and the peek tab never closed. The start-phase activity is now cached per `toolCallId` in `WEB_PEEK_ACTIVE` and replayed when the end phase arrives; a known web tool name alone still emits an end so the tab closes even if its start was never observed.

## 1.9.12

**DonSeTch takes over web research; pi-web-search is retired.**

- **DonSeTch is the primary web backend:** `product/config/settings.json` now ships `npm:donsetch@5.9.3`. Its pi extension starts `donsetch mcp --supervised` and registers `web_search`, `web_fetch`, `web_crawl` and `web_screenshot`. It is a local Rust binary with no required API keys or accounts; optional search-provider keys, a self-hosted SearXNG endpoint or a proxy pool are configured in `donsetch settings` (BYOK), and the keyless defaults are what ship.
- **Bot walls and browser-only pages:** `web_fetch` returns pages and PDFs as Markdown and falls back to its bundled browser when a site blocks the plain HTTP reader or serves an empty shell, so pages behind Cloudflare AI-bot checks still return content. Login gates and incomplete sources stay explicit outcomes.
- **pi-web-search retired:** `npm:pi-web-search@1.7.0` is gone from the shipped `settings.json` packages, and `tools/ci-bootstrap-pi.ps1` pins `npm:donsetch@5.9.3` in the same position instead.
- **`web_fetch` ownership:** `donsetch` sits before `pi-dev-team` in the packages array so DonSeTch's `web_fetch` is the one that loads (pi keeps the first registration per tool name).
- **Fallbacks kept:** `product/extensions/web-tools.ts` still registers the keyless `web_search_bing` and `web_fetch_research` tools; its description and prompt guidelines now present them as fallbacks for when a DonSeTch tool is missing, rate-limited or fails, and no longer present provider-native `web_search` as the tool to use.
- **Researcher and automation guidance:** the automation prompt in `product/extensions/pi-remote.ts` and `product/agents/researcher.md` send web work to DonSeTch first; the researcher whitelist gains `web_fetch`, `web_crawl` and `web_screenshot`, and `SAFE_TOOLS` allows them while dropping the dead `url_context`.
- **Skill and docs:** the harness skill and website pages describe DonSeTch as the primary web backend; provider-native `web_search` is noted as retired because it still 404s on llama.cpp (`/api/web_search`).

## 1.9.11

- **Qwen4 regression test fixed for 8.3 short-path TEMP:** GitHub runners expose `$env:TEMP` in 8.3 form (`C:\Users\RUNNER~1\...`); `setup-qwen4.ps1` expands it with `[IO.Path]::GetFullPath` when writing the installed launcher, so the test's raw expectation mismatched on CI. The test now normalizes its expected paths the same way; verified under normal and short TEMP on PS 5.1, pwsh 7.4.6 and 7.5.4.

## 1.9.10

- **Qwen4 router port fixed:** the 256K MTP Vision launcher serves on http://127.0.0.1:8080 again; 1.9.9 briefly moved it to 35598. `installer/install.ps1` upgrades Appello-managed launchers pinned to 35598 with a `.bak` backup, leaves custom ports alone, and never re-downloads the model or llama.cpp during migration. After updating, set the llama.cpp URL to `http://127.0.0.1:8080` and restart Appello Harness.
- **CI hardening:** the Qwen4 regression test runs `setup-qwen4.ps1` in-process with `&`, so space-containing paths survive every shell handoff and a failing dry run fails the test; a temp-folder scenario proves a managed 35598 launcher migrates to 8080 with a `.bak`.

## 1.9.9

**Named workspaces, strict Workspace Write approvals, clickable paths, and the Swift-Qwen4 256K launcher.**

- **Workspace management:** **Add workspace** in the sidebar opens a named workspace dialog with the native Windows folder picker instead of a typed path (`pick_folder`), creates a chat rooted there, and shows the workspace immediately even before it has chats. Each chat appears under every saved workspace whose folder contains it, and deleting a workspace keeps its chats. New bridge commands: `pick_folder`, `add_workspace`, `remove_workspace`, `get_workspaces`.
- **Workspace Write is strict:** file tools run silently only when every path resolves inside the selected workspace; any path that resolves outside (including `..` escapes, `~`, `~user`, Windows drives, UNC shares, POSIX/Git-Bash `/c/` paths and environment variables) prompts for approval. Command tools (`bash`, `background_job`, and other command tools) are scanned the same way; they run silently only when nothing resolves outside the workspace. URLs are ignored, and the approval always shows the raw command plus a deduplicated `Touches:` list of the outside paths.
- **"What this does" approval summaries:** command approvals now carry an offline plain-language breakdown of the command's steps (verbs such as read, write, delete, copy, download, open; `&&`/`;` shown as THEN, `||` as OR) on the permission card in the web/desktop UI and in the TUI confirmation. The raw command and `Touches:` stay visible underneath.
- **Clickable path chips:** absolute-looking paths in chat messages render as accent-colored inline chips. Clicking one opens a menu with **Open** (default app) and **Open folder** (File Explorer with the item selected); ordinary code spans stay plain. The `open_path` command is handled on the desktop host process.
- **Teamwork config and demo fixes:** `product/config/pi-crew.json` now ships the local defaults (`hermeticWorkers: false`, `defaultSubagentModel: llama.cpp/Swift-Qwen4-35B-A3B-256K-MTP-Vision`, `maxAutoFallbacks: 0`, notifications off). Existing installs keep their own `pi-crew.json`, and `team-templates.json` is preserved on reinstall. The live demo mock implements `get_team_templates`/`create_team_template`/`update_team_template`/`delete_team_template` with seeded templates, adds `open_path`, and strips the current teamwork nudge from titles.
- **Swift-Qwen4-35B-A3B LiberShift 256K MTP Vision:** `examples/qwen4-local` now downloads two GGUF files from `akumaburn/Swift-Qwen4-35B-A3B-LiberShift-MACaQ-GGUF` (`Swift-Qwen4-35B-A3B-LiberShift-MACaQ-R-Q3_K_M.gguf`, 29,472,646,432 bytes, and `mmproj-Swift-Qwen4-35B-A3B-LiberShift-F16.gguf`, 899,283,584 bytes; about 30.4 GB total). MTP drafting is built into the model, so the separate MTP file is gone. The new `start-llamacpp-qwen4-256k-mtp.cmd` launcher runs `llama-server.exe` in router mode with `qwen4-256k-mtp.ini` (alias `Swift-Qwen4-35B-A3B-256K-MTP-Vision`, context 262144, `ngl=99`, flash attention on, q8_0 K/V cache, `spec-type=draft-mtp`, `spec-draft-n-max=2`, q8_0 draft K/V, `mmproj-offload=false`, `load-on-startup=true`) on port **8080** in a window titled **Qwen4 256K MTP Vision** kept alive with `/wait`.
- **CUDA-first llama.cpp setup:** `-LlamaCppBackend` now defaults to `cuda-13.5` (the latest `ggml-org/llama.cpp` Windows release with CUDA 13.5 assets). `auto` still picks CUDA 13.5 for RTX 50-series/Blackwell and CUDA 12.4 for other NVIDIA cards, Vulkan for AMD/Intel and CPU otherwise. When a CUDA backend is selected, an existing non-CUDA (Vulkan/CPU) llama.cpp folder is replaced with the CUDA build and `ggml-cuda.dll` + `cudart` DLLs are verified. The legacy adaptive `start-llamacpp-qwen4-tuned.cmd` setup stays available, and Appello-managed old launchers are migrated to the new launcher on update.
- **pi 1.11.0 and docs:** the release workflow and CI bootstrap pin pi 1.11.0 (1.9.8 shipped 1.8.0). README, portable README, site pages, demo, Qwen4 guide, new workspace-permissions guide and release post are updated.

## 1.9.8

**Teamwork that survives a busy chat, and team templates ship.**

- **Team templates committed:** the More → Team templates page, its bridge commands (`get_team_templates`, `create_team_template`, `update_team_template`, `delete_team_template`) and the skill docs describing them existed only in the installed working copy; they are now part of the repo and this release.
- **Teamwork reload no longer drops:** flipping Agent teamwork while a chat was streaming retried for 30 seconds and then gave up, leaving the packages in `settings.json` without their tools loaded. It now queues `/remote-reload` at the next turn boundary, so the reload always lands.
- **Agent calls forced synchronous:** interactive `Agent`/`crew_agent` calls with `run_in_background=true` are rewritten to synchronous, because async agents vanish in this setup; the teamwork nudge now says one synchronous Agent call per role.

## 1.9.7

**Attached images and prompt text now reach the agent in one turn.**

- **Single multimodal message:** `deliverItem()` in the web UI sent each attached image as its own `prompt_image` command with empty text and the typed text as a separate `prompt`, so an image + text send became two user messages and the agent answered the picture first and the text second. It now sends one `prompt_image` carrying `images[]` plus the text; the bridge's `prompt_image` accepts that array (a legacy single `data`/`mimeType` pair still works) and sends the text and every image as one `sendUserMessage` content array, so both arrive together in one turn. Queued and steered sends take the same path.

## 1.9.6

**Qwen4 reasoning and tool thinking levels are recognized again.**

- **Qwen4 reasoning capability:** the local-models extension only treated `qwen3`, `r1`, `qwq`, `reasoner`, `deepseek-r` and `thinking` model names as reasoning-capable, so a Qwen4 model such as `qwen4-35b-a3b-uncensored` was registered with `reasoning: false` even though `models.json` and the launcher's `--reasoning-format auto` said otherwise. The detector now recognizes `qwen4`, and also trusts an Ollama `thinking` or `reasoning` capability from `/api/show`.
- **Qwen shim metadata:** the Qwen4 Ollama shim now advertises `capabilities: ["completion", "vision", "thinking"]` in `/api/show`; text and image input were already advertised. The pi Thinking Level menu now offers the model's levels instead of only "No reasoning".
- **Regression coverage:** `tools/test_local_models.mjs` now uses the real Qwen4 architecture (not simulated Qwen3) and adds a capability-detection case.

## 1.9.5

**The Agent teamwork indicator is back, with a live window into team runs.**

- **Crew runs found again across pi-crew's state roots:** pi-crew now writes user-level and background runs under `~/.pi/agent/extensions/pi-crew/state/runs`, while project runs stay under `.pi/teams`/`.crew`. The bridge now scans the project root and its ancestors, the user-level pi-crew root, and `PI_CREW_HOME` / `PI_TEAMS_HOME` overrides. Active Agent runs that had vanished from the crew badge are detected again.
- **Indicator stays visible when Agent teamwork is on:** between runs the session-bar chip stays visible as **teamwork on** instead of disappearing; it switches to the active or latest crew run when one exists and hides when the switch is off. Clicking the idle chip opens the crew panel's empty state.
- **Hub-owned crew commands:** `crew_list` and `crew_clear` are handled by the hub using the active session's workspace, so they keep working even when the selected worker is busy. No stale worker has to answer the panel.
- **Watch live / View log for team runs:** each crew entry has a read-only **Watch live** (active) or **View log** (finished) button. The dialog polls `GET /crew/live?runId=...` every two seconds and shows the goal, team agents with status/model/tool count/recent tools and output, team activity from `events.jsonl`, and the finished run summary. Agents keep running in the background.
- **Session-bar layout fixed:** the jobs and teamwork chips no longer wrap their labels into narrow columns when both are visible; the header switches to shorter labels when the chat panel narrows. The live demo's Clear finished now removes the seeded runs and the empty-teamwork chip stays visible.

## 1.9.4

**Per-model compaction thresholds, background jobs from every chat, and reliable chat switching.**

- **Per-model auto-compaction thresholds:** The model menu now has a **Compact threshold** row with presets and a custom whole-number range of 15–98. Overrides are stored per `provider/model` in `~/.pi/agent/pi-auto-compact.json` (`modelThresholds`) with the normal global threshold as the fallback, so a 1M-context model can compact at 15% while a 64K local model keeps its default. A `15%` floor is allowed for large windows. The bridge exposes `get_compact_thresholds` and `set_compact_threshold`, broadcasts changes, and applies the current model's threshold from the next prompt. The shipped `pi-auto-compact` package is patched for per-model thresholds and a 15% floor; the installer, portable restore, and CI bootstrap reapply that patch after npm installs the pinned package.
- **Background jobs from every chat:** Each live chat runs in its own worker process, so job tables are per process. The hub now merges its own jobs with every live worker's jobs for `job_list` and `get_launchers`, forwards `job_kill`, `job_clear`, and `launcher_stop` to the owning workers, and supports clearing finished history across all chats. The Environment card and session-bar job chip show jobs from every chat with a chat label; inline job blocks stay scoped to the current chat. `job_list` responses carry a request nonce so replayed SSE responses cannot overwrite the client job table.
- **Fixed "that background chat is not running yet" after using the pi console:** Promoting an empty chat to the pi console can make pi resolve the same session id to a new timestamped JSONL file. The hub now adopts the worker's canonical file everywhere (active session, console state, worker map, busy state, queued commands), follows the worker's own events when the file changes, and rechecks `/debug` after spawning. Command dispatch also falls back to matching a live worker by session id, so a stale path self-heals instead of failing.
- **Raw extension copy fix:** When `pi-remote.ts` is placed directly in `~/.pi/agent/extensions` without the installer's placeholder rewrite, it now finds the web UI in the standard `~/pi-remote/web` folder instead of resolving the `{{REMOTE_FWD}}/web` placeholder against the session workspace.
- **Docs, demo and site refreshed:** The live demo and release pages cover the new threshold editor, the all-chat job card, and the chat-switch fix. The release workflow now also checks that the patched `pi-auto-compact` extension ships.

## 1.9.3

**In-client updates without blocking, and a correctly versioned desktop shell.**

- **Background updates:** After accepting an update, Appello Harness downloads and SHA-256 verifies the Windows installer off the UI thread while the app remains usable. The Settings → General update card shows download/verify/install progress and tray notifications mark the start and completion. When the installer is ready, the shell installs it and restarts automatically.
- **Desktop shell version fixed:** the 1.9.1 and 1.9.2 releases still embedded the older 1.7.0 desktop executable, so Settings showed 1.7.0 even after the web UI and bridge had updated. The release workflow now builds `desktop\AppelloHarness.Desktop.csproj` from source for every tagged release before building the installer.
- **Non-standard copies can update too:** if the running shell is not inside the standard install layout, the in-client updater installs the verified release to `%USERPROFILE%\pi-remote` and launches that copy. Standard installs update in place. Saved settings, sessions, credentials and the bridge token are preserved.
- **Update copy refreshed:** the Settings note, website FAQ, JSON-LD answer, desktop README and developer docs now describe the background download and restart behavior.

## 1.9.2

**Reliable unattended web research, live run visibility, and compaction recovery.**

- **Live web research for automations:** added `product/extensions/web-tools.ts` with the keyless `web_search_bing` and `web_fetch_research` tools, plus the read-only `researcher` pi-crew agent. Automation children now load ambient extensions so research workers get the web tools; stock/market prompts are routed to `researcher`, and agents are forced synchronous.
- **Automation guardrails:** the automation prompt and tool guards block `team`, result/steer lookups, whole-disk `find /` commands, and polling stale team runs. The watchdog defaults to 90 minutes, with a planning deadline 15 minutes before the process is stopped. Researcher calls are instructed to stay within about 20 web fetches and 1,500 words, and same-day complete reports/research files are verified and reused instead of redoing the work.
- **Read-only live monitoring:** Automation cards add **Watch live** while running and **View log** afterward, backed by `GET /automation/live?id=<task-id>`. The dialog refreshes every two seconds with run status, elapsed time, manager tool activity, and team-agent progress/tool counts, without creating a second writer. The interactive automation chat is closed during a run and opens fresh after it finishes.
- **Compaction recovery fixed:** `auto-continue.ts` now sends its post-compaction continuation with `deliverAs: "followUp"`. Pi previously rejected the message while compaction was still finishing ("Agent is already processing"), which could end a long run with an empty final answer even after the report was written.
- **Failed sessions no longer poison the next run:** a reused automation session is archived before the next run after a failure/timeout or when it exceeds 2 MB; if Windows keeps the JSONL locked, the task switches to a fresh session id. The prompt also tells the manager to ignore team-state files from earlier processes.
- **Broader regression checks:** the release workflow tests remain in place, and the installer/portable payload now ships the `researcher` agent and `web-tools` extension.

## 1.9.1

**Automation scheduling, automation session opening, and Local Launchers fixes.**
- **Automation times that run at the configured local time:** the timezone conversion used by the automation scheduler overshot by twice the UTC offset (for America/Chicago, a 07:20 task was scheduled for 19:20). `computeNextRun` now computes the correct instant, and future repeating tasks already stored with the wrong time self-heal on the next scheduler tick. The existing task's next run was corrected to the next 07:20 local occurrence.
- **Opening automation chats:** session ids were derived from the text after the last underscore, so `automation-auto_<id>` was opened as `<id>` and created an empty session. Session ids are now read from the session file header (with a first-underscore filename fallback). The worker map is also rekeyed to the worker's resolved session file, so the active chat always finds its worker instead of failing with "that background chat is not running yet".
- **Local Launchers dialog:** `get_launchers` is now handled by the hub instead of the active chat worker, so the launcher folder and list still load if a worker is starting or unavailable.

## 1.9

**Multiple live chats (headless by default), an on-demand pi console, per-chat memory isolation, a running indicator, and a New chats inherit memory toggle.**

- **Multiple live chats (headless by default, pi console on demand):** the bridge keeps every opened chat alive in its own loopback-only **headless** pi RPC worker process, so generation, background jobs, automations, session memory and model/thinking state keep going while you use a different chat without paying for a TUI per chat. The **pi (connected session)** console is no longer auto-opened: clicking it promotes just the selected chat to an interactive TUI worker and routes the pi tab/input to it. If the selected chat is still generating or has running background jobs, the console waits for it to settle (showing a message) instead of aborting; when the console closes or you switch away, that chat returns to headless once idle. Finished background-job history is carried across the handoff. The original interactive pi session remains the hub; new chats and saved sessions open as headless workers. Worker output is tagged with its session path so background events do not overwrite the visible chat. A spinner next to a chat title shows while its agent is generating. Delete a chat to stop its worker; closing the bridge/app stops all workers.
- **Chat isolation:** session memory is per-chat by default, so starting or running two conversations in the same workspace no longer copies one chat's facts, summary or archive references into the other. Existing chats that inherited memory under the old default are cleaned automatically from their own transcript on the next request. Cross-chat carry is now a per-workspace **New chats inherit memory** pill in the composer footer (`/session-memory carry on|off`; `APPELLO_SESSION_MEMORY_AUTOCARRY` only provides the unset default). The ongoing-goal state is also stored per chat instead of in one bridge-global file, so goals and continuation loops cannot leak between live chats.
- **Docs, website and demo refreshed:** the site documents the multi-chat model and on-demand pi console, the live demo includes the memory bar, the New chats inherit memory pill and the updated composer, and the version metadata, Android client and release notes are aligned with 1.9.

## 1.8

- **Session memory / token trimming:** added `product/extensions/session-memory.ts`. Long chats keep the current turn plus the newest complete turns verbatim, inject a compact hybrid memory card (deterministic facts + optional background model summary), and archive older turns without deleting pi's original session transcript. A new chat in the same workspace automatically carries the previous session's memory and shows a visible **Session memory** bar with an on/off toggle in the web UI; `/session-memory` supports `status`/`on`/`off`/`refresh`. Memory files live under `~/.pi/agent/session-memory/<workspace-hash>/` and the card points at the memory file + full transcript so models use the existing `read`/`grep` tools instead of adding new tool schemas. `pi-vcc`'s default compaction override now ships off so there are not two competing summary systems.
- **Memory dialog:** the composer's Active memory icon now shows the current session memory archive first (with its live content and path), then AGENTS.md/CLAUDE.md. The Session memory bar also explains its behavior in its hover tooltip and no longer overlaps the usage strip.
- **Composer folder row:** added session-level Copy and Branch actions and a live local clock next to the workspace folder; removed the unused Good/Bad response buttons.
- **Release highlights:** automatic workspace memory for new chats, a compact hybrid memory card, the context guard for dense tool output, the Session memory bar and archive dialog, and a cleaner composer with conversation actions and a live clock.
- **Context guard for dense local-model output:** added `product/extensions/context-guard.ts`. It caps oversized tool results before saving (8,000 chars for shell/search output, 24,000 for file reads), trims oversized tool results already present in an active session on every request, uses an emergency cap when previous usage is still over the model's input budget, and restores a sane output-token budget when stale high-water usage would otherwise clamp the next request to one token. `/context-guard` reports the active limits and usage. This prevents sessions from reaching ~97% context because a single command dump tokenized at nearly one token per character, which previously left compaction with "Nothing to compact".
- **Regression coverage:** `tools/test_context_guard.mjs` is now part of the release workflow.
- **Session memory regression:** `tools/test_session_memory.mjs` is part of the release workflow.
- **Qwen4 guidance:** keep `maxTokens` at 16,384 on a 65,536-token local context; local-models already defaults to 16,384.

## 1.7.0

- **New Automation tasks feature:** a full-page Automation tasks view in the sidebar for scheduling recurring pi agent work. It includes Enabled / Paused / Ended / All tabs, search, eight recommended templates (Daily brief, Weekly review, Issue scan, Plugin compatibility check, Topic and paper tracking, Branch and worktree cleanup, Weather and travel, Weekly workout plan), and a + New menu with Create manually and Create in a session.
- **Manual scheduling form:** task name, instruction, Run in (reuse one dedicated session or create a new session each run), linked workspace, repeat (Once, Daily, Weekdays, Weekly), date or weekday, time and an IANA time zone.
- **Task management:** cards show status, schedule, next/last run, workspace, session mode and instruction, with Pause/Resume, Run now, Edit and Delete. Tasks persist in `~/.pi/agent/automations.json`.
- **Scheduler and headless execution:** pi-remote checks due tasks every 15 seconds and starts a headless child pi process in the linked workspace using a stable `--session-id` to reuse one session per task (or a fresh one for new-session tasks). One-time tasks move to Ended after running, repeating tasks reschedule, and overdue tasks run when Appello/pi starts. The interactive chat session is not switched or interrupted.
- **Agent tool and chat creation:** the `automation_create` tool lets the agent create scheduled tasks from a conversation. Create in a session opens a new chat with a prepared prompt, and recommended templates prefill the composer.
- **Demo, docs and site:** the live demo mock supports automation commands and seeded tasks; the website adds an automation feature section, three new screenshots, updated SEO metadata, JSON-LD feature/screenshot/FAQ entries and llms.txt; all README files document the feature.

## 1.6.3

- **macOS local Qwen4 support:** added `examples/qwen4-local/setup-qwen4-macos.sh` and `examples/qwen4-local/start-llamacpp-qwen4-macos.command`. The setup script downloads the same three GGUF files with resumable `curl`, finds or downloads a macOS `llama.cpp` build (`--brew` supported), and installs the launcher, `shim.js` and `qwen4-macos.env` into `~/.pi/agent/launchers`. The launcher detects Apple Silicon and unified memory, uses Metal (`GPULAYERS=99`) with RAM-based context/batch defaults, loads the mmproj projector for vision, starts the Ollama shim on `11434`, and falls back to CPU layers on Intel Macs. MTP speculative decoding stays off by default on macOS. The Windows installer and desktop shell remain Windows-only; macOS uses pi + pi-remote manually with these scripts.
- **Message rendering, follow-scroll, session-scoped background jobs, tray/single-instance desktop shell and local-model vision detection** from 1.6.2 remain included.

## 1.6.2

- **Fixed chat and code rendering:** streaming, final and restored messages now use the same markdown renderer, so fenced code blocks always get the proper code block (header, copy/collapse, syntax colors). Tool results and user prompts are no longer rendered twice as plain assistant messages, ANSI escape garbage in code blocks is gone, and fenced blocks now accept language tags like `c++`, CRLF and unclosed fences.
- **Fixed follow-scroll and Jump to latest:** the button now snaps to the newest message and re-arms auto-follow. Only deliberate user scrolling (mouse wheel up, scrollbar drag, touch drag toward older messages, scroll keys) pauses following; reaching the bottom or pressing the button resumes it. Streaming keeps following the latest message.
- **Session-scoped background jobs:** job cards, the session bar count, the jobs popover and the Environment card only show background jobs started in the current chat. New Session starts clean; old jobs keep running and reappear when switching back to their chat. Clear finished only clears finished jobs for the current session.
- **Cleaner empty chat:** the floating usage pill is hidden on the welcome screen so it no longer covers the "What are we building?" heading.
- **Local model vision detection:** the local-models extension now reads Ollama `/api/show` `capabilities` (e.g. `vision`), so Qwen4 with the mmproj projector is advertised with image input on fresh installs instead of being reported as text-only.
- **Desktop shell tray behavior:** closing the window with X now hides the app to the system tray so generation keeps running; the tray menu has Open Appello Harness and Quit Appello Harness. Quit (and the updater) still exits fully.
- **Single-instance desktop app:** launching Appello Harness again activates/restores the existing window (including from the tray) instead of opening a second window.

## 1.6.1

- **Fixed the automatic Qwen4 launcher migration for custom paths:** older installed launchers store `LLAMACPP`/`MODELDIR` as direct `set "NAME=..."` lines instead of `if not defined NAME set ...`. The migration now reads both forms so a card pointing at e.g. `F:\llm\llamacpp` and `F:\llm\models\qwen4-35b-a3b` keeps those paths when it is upgraded to the adaptive launcher. The installer copy regression test now covers both launcher formats.
- Kept the 1.6 adaptive GPU/VRAM profiles, GPU-aware backend selection and the in-app update flow.

## 1.6

- **Adaptive Qwen4 launcher:** `start-llamacpp-qwen4-tuned.cmd` now calls `qwen4-profile.ps1` on every start. It detects the GPU, VRAM, RAM and installed llama.cpp backend files, then emits `CTX`, `NCMOE`, `GPULAYERS`, `KV`, `DRAFTS`, `SPEC`, `VISION`, `BATCH` and `UBATCH` only for variables not already overridden by the user. A 24 GB card keeps the tuned profile (NCMOE=8, 64K context, q8_0 KV, MTP, vision); a 12 GB 5070 uses about NCMOE=30 and 16K context; an 11 GB 1080 Ti uses about NCMOE=32 and 8K without MTP/vision; 8 GB cards step down further; under 6 GB or no usable GPU falls back to CPU (`GPULAYERS=0`).
- **GPU-aware setup:** `qwen4-hardware.ps1` detects NVIDIA GPUs with `nvidia-smi` (name, VRAM, compute capability, driver) and falls back to registry/WMI for AMD/Intel. Auto setup picks CUDA 13.5 for RTX 50-series (Blackwell), CUDA 12.4 for other NVIDIA cards (including Pascal), Vulkan for AMD/Intel and CPU otherwise.
- **Existing launcher migration:** normal app updates and re-running setup replace Appello's old TUNED launcher with the adaptive one and keep a `.bak` backup; the launcher filename stays `start-llamacpp-qwen4-tuned.cmd`, so existing Local Launchers cards keep working. The profile helper scripts are copied beside it. `start-llamacpp-qwen4-tuned.cmd profile` prints the chosen profile, and the latest values are written to `%LOCALAPPDATA%\AppelloHarness\qwen4-profile.json`.
- **Installer optional downloads:** the llama.cpp option now describes adaptive backend selection and the launcher option installs the adaptive launcher and profile helpers.
- Kept all 1.5 in-app update and 1.4.1 reinstall fixes.

## 1.5

- **In-app updates:** when a new release is available, Appello Harness can now download the Windows installer, show download progress, verify the installer against the release's SHA-256 checksum, run it silently, and reopen itself when the update finishes. No manual GitHub download is needed. The app and its pi bridge are restarted so the updated files are not locked; saved sessions and settings are kept. The download is staged in `%LOCALAPPDATA%\AppelloHarness\updates` and a failed/unavailable installer falls back to the release page.
- **Installer update helpers:** the setup exe accepts `--wait-pid <pid>` and `--launch-app` for the updater. Silent setup waits for the desktop process to exit (so the single-file EXE is not locked), installs, then relaunches it. Failures show a message box and reopen the current app.
- **Settings update note:** Settings -> General now explains that updates are downloaded, checksum-verified and installed by the client.
- Kept the 1.4.1 reinstall fixes: app runtime files refresh on every install while user settings, credentials, token and sessions are preserved, and incompatible pre-1.4 running bridges are restarted automatically.

## 1.4.1

- **Fixed reinstalls keeping stale runtime files:** `install.ps1` now refreshes app-owned files on every install instead of keeping existing copies. A fresh 1.4 install over an older installation kept the old `pi-remote.ts` extension, which served the new web index without the new `/vendor` and `/terminal` routes and caused `Terminal unavailable: Could not load /vendor/xterm.js`. Runtime files (extensions, terminal helper/node-pty, `bin`, `install`, `npm`, remote web/desktop and the bundled skill) now update in place while user configs (`settings.json`, `models.json`, `keybindings.json`, `pi-crew.json`, `pi-auto-compact.json`, `pi-vcc-config.json`, `web-search.json`), credentials and the bridge token are preserved.
- **Older running bridges restarted automatically:** the desktop app now probes the running bridge for the terminal asset route before attaching. If an older pre-1.4 pi bridge is still running after an update, it is stopped and a fresh host-terminal bridge is started so the workspace terminal works instead of 404ing.
- The bridge `/version` response now advertises its terminal/host-terminal/native-browser features for future compatibility checks.

## 1.4

- **Embedded terminal and split workspace:** the right-side workspace now hosts cmd.exe, PowerShell, pi terminals, browser tabs and image tabs. Terminals use xterm.js with a vendored node-pty runtime; tabs can be dragged between side-by-side panes, the divider resizes, panes can be split left or right, and closing all tabs returns to the workspace Start panel. The **+** button opens Quick Actions (Workspace files, New terminal, Browser, Images, More tools); images can be opened or dropped as tabs, and Browser has a draggable floating-window mode.
- **Native browser tabs in the desktop app:** browser tabs render through real child WebView2 views instead of the server-side proxied iframe, so Google, YouTube and other modern sites load properly. Address/title sync, Back/Forward, reload, open-on-PC and floating browser are supported; the web/phone UI keeps the proxy fallback.
- **Connected pi starts inside the harness:** the desktop shell launches the connected pi inside a hidden pseudo-console through `product/terminal/host-pty.mjs`, with no separate console window. The workspace automatically opens a **pi** tab showing that same connected TUI, so the left chat and terminal share one session; the terminal’s pi option reuses that tab. The window now opens maximized, and the workspace keeps a narrow default width so the chat stays wide.
- **Desktop updates and polish:** the top Application menu was removed; GitHub update checking now lives in **Settings → General** with a startup checkbox and “Check for updates now”. The update card was cleaned up, the floating usage/status pill is centered with a deliberate 1-second hold-to-move gesture (double-click recenters), and the uninstaller now gets Start Menu and folder shortcuts plus the Appello icon.
- **Provider cleanup:** deleting a provider now removes its config/key and hides it from the model menus while preserving unrelated `models.json` fields.
- Kept the 1.3.5 Windows setup wizard, optional Qwen4/llama.cpp downloads, download percentages and the sanitized portable archive.

## 1.3.5

- Fixed the installer crash that showed `Split-Path : Cannot bind argument to parameter 'Path' because it is null` and exited with code 1 before copying any files. The stale `$MyInvocation.MyCommand.Path` call was removed from `installer\install.ps1`.
- Added a live download percentage beside the installer progress bar. Optional Qwen4/llama.cpp downloads now stream percentage updates and show `0%` / progress / `100%` while they run; the setup script uses `-ReportProgress` for a direct HTTP downloader with resume support.
- Added `-SkipSystemChanges` to `install.ps1` for safe temporary-directory testing without touching PATH, shortcuts or the Windows uninstall entry.
- Kept the 1.3.4 Windows setup wizard, logo, optional-download picker and fixed `install.ps1` behavior.

## 1.3.4

- Replaced the console bootstrap with a native Windows setup wizard (WinForms, no console window). It has the Appello logo and icon, Welcome -> Options -> Optional downloads -> Progress -> Finish pages, Next/Back/Cancel buttons, a live install log, and a Launch Appello Harness checkbox.
- The optional downloads page offers tick boxes for the Qwen4-35B-A3B GGUF files (about 38 GB), the llama.cpp Windows x64 runtime, and the tuned launcher plus Ollama shim. The chosen items run through `examples\qwen4-local\setup-qwen4.ps1` after the core install, and a failure leaves the core installation intact and shows the log.
- Installer options include a custom pi-remote folder and an automatic Node.js install check. The setup manifest requests `asInvoker` and uses the bundled Appello icon/logo; the compiler stamps the file/product version.
- `setup-qwen4.ps1` accepts `-NoProgress` so installer-driven downloads keep the log readable.

## 1.3.3

- The Qwen4 setup script now acquires `llama.cpp` automatically when `llama-server.exe` is missing. It selects a Windows x64 build from `ggml-org/llama.cpp` releases: CUDA 12.4 when an NVIDIA GPU is detected, Vulkan for other GPUs and CPU otherwise, extracting the matching CUDA runtime DLL archive for CUDA builds.
- Added `-LlamaCppBackend` (`auto`, `cuda12`, `cuda13`, `vulkan`, `cpu`), `-LlamaCppTag` (pin a release such as `b13360`), `-SkipLlamaCpp` and `-ForceLlamaCpp` options. Existing `llama-server.exe` builds are reused by default.
- Updated the main README, example README, portable README and website Local models card with the automatic llama.cpp setup and its options.

## 1.3.2

- Fixed the Qwen4 example packaging: `start-llamacpp-qwen4-tuned.cmd` was covered by the repository's `start-*.cmd` ignore rule, so it was missing from the v1.3.1 tag and portable archive. The launcher is now unignored for `examples/qwen4-local` and is included in the repo, npm package and portable archive.

## 1.3.1

- Added [`examples/qwen4-local`](examples/qwen4-local): a ready-made local setup for `OpenUncensored/Qwen4-35B-A3B-Uncensored-GGUF` with a resumable downloader for `Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf`, `mmproj-Qwen4-35B-A3B-Uncensored-BF16.gguf` and `mtp-Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf`, the tuned `start-llamacpp-qwen4-tuned.cmd` launcher (NCMOE=8, q8_0 KV, 64K context, MTP drafts and vision) and the `shim.js` Ollama API bridge. `setup-qwen4.ps1` (or `setup-qwen4.cmd`) checks disk space, downloads with `hf` when available or resumable `curl.exe`, verifies the file sizes and installs the launcher and shim into `%USERPROFILE%\.pi\agent\launchers` for **More → Local Launchers**.
- The portable archive now includes `remote/examples/qwen4-local`; README, the portable README and the website's Local models card point to the example.

## 1.3

- Native **Appello Harness desktop app**: a self-contained WebView2 window that opens the pi-remote UI directly, or asks for a working folder, starts pi and waits for the bridge when it is not running. It reads the normal bridge token and sends external links to the default browser.
- The Windows installer and portable archive now embed `desktop/AppelloHarness.exe`; Desktop and Start Menu shortcuts launch the desktop app, and the installer reports an error if the app is missing from the payload. The prebuilt single-file EXE is committed to the repository in compressed form.
- **pi themes across the UI**: More → Theme applies any installed pi theme (system, light, dark and the crew palettes) to the whole desktop and web UI, while also switching the pi TUI theme and persisting the choice.
- **Access modes and approval prompts**: the composer chip switches between **Read Only**, **Workspace Write** and **Full access**, with Allow/Deny prompts for commands and actions outside the current mode; the mode is saved with the session.
- **To-dos panel** above the composer with collapse and close controls, plus collapsible sidebar workspace folders with persisted state.
- **Local Launchers** for running custom `.cmd` and `.bat` files as background jobs.
- The **Appello logo mark now forms the A** in the Appello wordmark in the sidebar and tools panel header.
- Layout and polish: roomier, centered chat and tool output with aligned composer, queue, goal and To-dos bars; removed the Scoped models and Session tree entries from the More menu and slash commands; the Changelog dialog now loads the Appello Harness `CHANGELOG.md` from GitHub with a local fallback.
- Website and docs refreshed: new screenshots for the desktop UI, updated logo and favicon, rebuilt Open Graph card, new feature sections, sanitized demo crew runs and updated README images.
- Android WebView client attached as `AppelloHarness-1.3.apk` (debug-signed, Android 8.0+).

## 1.2

- Settings dialog with **Account**, **General**, **Models** and **Agent presets** tabs. The Models tab lists configured providers, supports API keys and model management, and opens the local config files.
- Add model provider wizard: third-party providers from the pi catalog, or a **Custom model API** with provider ID, display name, OpenAI Chat Completions / OpenAI Responses / Anthropic Messages / Gemini API protocol, base URL, API key, and model definitions (context window, max output tokens, Text/Image inputs, reasoning levels).
- Model-provider actions: add/edit providers, set or clear API keys, fetch available models from the endpoint, and delete custom providers. Provider changes refresh the live model registry without restarting pi, and `models.json`/`auth.json` preserve unrelated fields and handle UTF-8 BOMs.
- Redesigned background jobs as the **Environment** card: workspace name/path, collapsible Background jobs count, single status-sorted list with running/success/failed icons, relative ages, and expandable command/output panels with Copy and Stop. The right tools panel and the jobs popover share the same card, and the card stays in sync with the current workspace.
- New **`background_job`** tool so the agent can start long-running shell commands that appear in the Environment card and keep running after the turn. Agent-started jobs run with pi's configured Bash shell (including Git Bash on Windows); the UI's New background command remains available.
- Added a `get_tools` bridge diagnostic command for active/registered tool names.
- The Android WebView client is now attached to the v1.2 release as `AppelloHarness-1.2.apk` (debug-signed, Android 8.0+), with a SHA-256 sidecar.

## 1.1

- Long sessions stay responsive: the newest 60 messages render initially with a **Load earlier messages** button, repeated history broadcasts from other tabs are ignored, history rendering is batched, and embedded images lazy-load. The 4.3 MB test session dropped from 38,370 DOM nodes with a 9 s stall to about 1,100 nodes with a max 80 ms long task.
- Conversation timeline: small ticks down the left edge of the chat mark user turns. Hovering or focusing a tick shows a preview card with the prompt and assistant reply excerpt; clicking jumps to that turn, and the active tick is highlighted.
- Queue panel upgrades: multiple queued messages now live in one collapsible **N queued messages** panel with image thumbnails, inline edit (Enter saves, Esc cancels), delete and steer/send actions. Auto-send continues through the queue in order, and the usage pill sits above the queue instead of overlapping it.

## 1.0

- Web composer queue: replies sent while a turn is running are queued above the composer; steer one (↑), steer all (Ctrl/Cmd+Enter), delete one, or let them run automatically after the current turn. Resizing panels is also throttled to animation frames and GPU-heavy blur/shadow/gradient effects were removed. The usage pill now always shows the full set of counters, using zeros until a session records usage, so its layout no longer collapses in fresh sessions.
- Rebranded to Appello Harness: new Appello logo mark, refreshed wordmark and badge, redesigned quick-tools panel, Appello Android launcher icon and APK label. Tagline is now "Remote Harness for Pi Coding Agent"; the brain emoji was removed from thinking blocks.
- Dynamic local model discovery: `product/extensions/local-models.ts` registers
  the Ollama provider with `refreshModels`; `models.json` ships empty and the
  bridge refreshes catalogs before listing models in the web UI.
- Sanitized portable export (`portable/export_harness.py`) with secret scanning,
  path/username placeholders, manifest + SHA-256 sidecar, optional AES-256 zip.
- Windows installer: PowerShell installer/uninstaller + single-file
  `AppelloHarness-Setup-<version>.exe` with embedded payload.
- Git repository layout (README, LICENSE, VERSION, `.gitignore`, release workflow).
- Release workflow bootstraps a pinned pi runtime (1.8.0) and the pinned
  extension packages (`tools/ci-bootstrap-pi.ps1`), so tags build the installer
  on GitHub Actions. Sanitized config templates (settings, pi-crew, compactor)
  live in `product/config/`.
- GitHub Pages landing page in `docs/` (SEO meta tags, Open Graph card,
  SoftwareApplication + FAQPage JSON-LD, robots.txt, sitemap.xml, llms.txt)
  and sanitized product screenshots rendered from a demo bridge with sample data.
- Earlier work included in 1.0: pi-remote bridge with SSE, background jobs
  that survive reloads, crew panel with clear, Agent teamwork on/off switch,
  auto-continue extension, 9:16 Android WebView client.

## 0.1.0

- Initial pi-remote bridge, web UI and Android client.
