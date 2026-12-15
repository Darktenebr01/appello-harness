---
name: appello-harness
description: Orientation for Appello's custom pi harness — the pi-remote bridge extension, its web UI, the background-jobs / crew / goal panels, and the Agent teamwork switch (pi-crew + pi-dev-team). Use when editing `pi-remote.ts`, `web/index.html`, `auto-continue.ts`, when debugging the bridge, SSE, reload, background jobs, or the crew panel, or when the multi-agent packages are on/off.
---

# Appello Harness

Everything here runs inside one pi TUI process: a bridge extension serves a web UI, and the browser drives that same session.

## Layout

| What | Where |
|---|---|
| Bridge extension | `~/.pi/agent/extensions/pi-remote.ts` (source: `product/extensions/pi-remote.ts`) |
| Auto-continue extension | `~/.pi/agent/extensions/auto-continue.ts` (source: `product/extensions/auto-continue.ts`) |
| Web UI (single file) | `web/index.html` (served by the bridge) |
| Repo (README, android, run.bat, server.mjs headless fallback) | this repository |
| Bridge token | `~/.pi/agent/pi-remote-token` (or `PI_REMOTE_TOKEN`) |
| Goal state | `~/.pi/agent/pi-remote-goal.json` |
| Workspaces | `~/.pi/agent/pi-remote-workspaces.json` |
| pi packages + compaction overrides | `~/.pi/agent/settings.json` |
| pi-crew user config | `~/.pi/agent/pi-crew.json` |

Env: `PI_REMOTE_PORT` (8420), `PI_REMOTE_HOST` (0.0.0.0), `PI_REMOTE_WEB` (web dir), `PI_REMOTE_TOKEN`.

## Bridge in 60 seconds

- `GET /` web UI (no-store), `GET /events` SSE (5000-line replay buffer, every agent event + `response`/`job_*`/`goal`/`pi_exit`), `POST /cmd` JSON commands, `GET /version` (instance start + index.html mtime — the UI polls it every 10 s and reloads itself), plus `/sessions`, `/files`, `/file`, `/web`, `/export`, `/upload`, `/upload-file`, `/history`, `/debug`.
- Auth: one token, accepted as `?token=`, bearer, or the `pi_remote` cookie the UI unlock page sets.
- Phone prompts go through `pi.sendUserMessage()` so they appear live in the TUI and vice versa.
- `handleCmd` switches on `rec.type`; every reply is `respond(command, data, success)` → SSE `{type:"response",command,...}`. Commands include `prompt`, `prompt_image`, `abort`, `compact`, `new_session`, `switch_session`, `fork`, `get_state`, `get_messages`, `get_available_models`, `set_model`, `set_thinking_level`, `set_teamwork`, `crew_list`, `crew_clear`, `job_start`, `job_list`, `job_kill`, `job_clear`, `get_goal`/`set_goal`/`pause_goal`/`clear_goal`, `get_skills`, `get_memory`, `get_tree`, `navigate_tree`, `rename_session`, `open_url`, `open_folder`, ...
- HTTP server is per-instance but the server registry `globalThis.__piRemoteServers` lets a reloaded instance take over the port; `tryListen()` closes the previous instance's listening socket.

## Reload semantics (the main gotcha)

- `ctx.reload()` (or `/reload`) re-imports extensions in the same Node process and **refuses while the agent is streaming or compacting** ("Wait for the current response to finish before reloading"). When a reload is requested mid-turn, defer it to `agent_settled`.
- Reloaded instances must survive each other. `globalThis.__piRemoteShared` holds `{ replay, clients, jobs }`; the new instance adopts it. `session_shutdown` returns early when `event.reason === "reload"` so **background jobs are not killed**; child stdout listeners from the old instance mutate the same job objects and broadcast into the shared client set.
- After an edit to `pi-remote.ts`, the running bridge still has the old code until a reload. The UI's `/version` poll only reloads the page, not the extensions.
- SSE clients get the replay buffer first; when scripting a check, take the **last** matching `response` line (or filter by timestamp), not the first — old responses are replayed.

## Agent teamwork switch

The web UI's model menu has `Agent teamwork` On/Off. State is read from `settings.json` `packages` (not localStorage):

- **Off**: `setTeamwork(false)` removes `npm:pi-crew` and `npm:pi-dev-team` (also matches `@version` pins) from `~/.pi/agent/settings.json` `packages`, then reloads. The packages unload, so their tools (`team`, `Agent`, `crew_agent*`, `get_subagent_result`, `steer_subagent`, `dev_team_*`), prompt sections (pi-crew Delegation Policy, dev-team guide) and hooks disappear — single model only.
- **On**: puts the exact entries back (pin preserved) and reloads.
- `get_state` reports `teamwork` from the file so the menu never lies. The UI also prefixes outgoing prompts with an "Agent teamwork is on..." nudge only when it is on.
- Reload-based toggle means the switch is global (user-level packages), and the running turn defers the reload to `agent_settled`.

## Background jobs

- Started from the UI chip / `job_start`, run detached (`shell:true`), streamed over SSE (`job_started` / `job_output` / `job_exited` / `job_cleared`), cancel via `job_kill` (`taskkill /T /F` on Windows, process group on POSIX).
- The session-bar chip doubles as the turn status ("thinking…") while streaming and is always clickable now (empty panel offers "New background command").
- Jobs survive reloads (shared registry above); `job_clear` drops finished ones.

## Crew panel (pi-crew runs)

- Bridge reads `<cwd>/.pi/teams/state/runs` (sync runs) and `<cwd>/.crew/state/runs` (async runs), plus `artifacts/<runId>/summary.md`; `crew_list` returns at most 12 newest snapshots.
- Active statuses: `queued`, `planning`, `running`.
- `crew_clear` (optional `runId`) deletes finished run folders and their artifacts — active runs are skipped, artifacts are only deleted inside the cwd.
- Panel: badge hides when no runs; per-run `×` and a "Clear finished" button remove them locally at once and on disk.

## Local models (product/extensions/local-models.ts)

No model ids are hardcoded in `models.json`. The `local-models` extension registers the `ollama` provider with a `refreshModels` callback that asks the running Ollama server (`OLLAMA_HOST`, default `http://127.0.0.1:11434`) for its current list (`/v1/models`, falling back to `/api/tags`), then enriches each model with `/api/show` hints (`num_ctx` → contextWindow, qwen3/r1 → reasoning, llava/vl → image input). `get_available_models` in the bridge refreshes provider catalogs (4 s budget) before listing, so the web UI's Model menu always shows what is actually running. Test: `node tools/test_local_models.mjs` against a fake Ollama server.

## auto-continue.ts

Pi's threshold compaction does not retry the interrupted turn, and pi-crew's compaction guard calls `ctx.compact()` mid-turn (reason `manual` with "Prioritize keeping pi-crew run state ..." instructions) which aborts the turn. `auto-continue.ts` listens on `session_before_compact` / `session_compact` and, when the compaction interrupted unfinished work (tool result, user turn, aborted/empty assistant, or the crew-guard signature), sends a `[auto-continue] ...` message so the task resumes. Skips user `/compact` and `willRetry: true`.

## Verify before claiming done

```bash
# extension syntax (type-stripped)
node --experimental-strip-types --check product/extensions/pi-remote.ts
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

For pure helpers, extract the block from `pi-remote.ts` into a temp module (like `clearCrewRuns`, `setTeamwork`) and run it with a fixture dir — cheaper than reloading the live session. Clean temp files; `rm -rf` is blocked by the destructive guard, use `rm -f` + `rmdir` or `python shutil.rmtree`.

## Known traps

- pi-crew's `modelFallback.defaultSubagentModel` default resolves to a provider with no key (deepseek) for direct `Agent` runs → set it in `~/.pi/agent/pi-crew.json` (or `PI_CREW_MODEL`) to a model available on this machine; the shipped template uses a local Ollama model. Async (`async: true`) crew workers spawn a child pi and also hit CLI lookup issues; prefer sync runs in this setup.
- pi-crew `agents.overrides.*.thinking = "high"` is set for all built-in agents in `pi-crew.json`.
- `settings.json` is rewritten by `setTeamwork`: serialize with 2-space indent + trailing newline and keep every unknown key intact.
- Reloading extensions drops `cmdCtxRef` in the new instance; `reloadExtensions()` falls back to `pi.sendUserMessage("/remote-reload", {expandPromptTemplates:true})` when no command context exists yet.
- `openWorkspaceFiles()` in the UI calls both `open_folder` and the in-app file dialog; workspace picker is `readWorkspaces()`.
