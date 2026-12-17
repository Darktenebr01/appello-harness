# Community posts and outreach — Appello Harness 1.8

These are drafts for posting under your own accounts. Adapt the voice, remove anything that does not fit the community, and follow each venue's self-promotion rules. Do not post the same text everywhere unchanged, and do not ask for upvotes or create fake accounts.

Links to use:

- Release: https://github.com/Darktenebr01/appello-harness/releases/tag/v1.8
- Website: https://darktenebr01.github.io/appello-harness/
- Demo: https://darktenebr01.github.io/appello-harness/demo.html
- Guides: https://darktenebr01.github.io/appello-harness/guides/
- Release post: https://darktenebr01.github.io/appello-harness/blog/appello-harness-1.8.html
- npm package: https://www.npmjs.com/package/appello-harness
- Qwen4 guide: https://darktenebr01.github.io/appello-harness/guides/qwen4-local-coding-agent-windows.html
- Setup and Android client guide: https://darktenebr01.github.io/appello-harness/guides/appello-harness-setup-android-client.html
- Press kit: https://darktenebr01.github.io/appello-harness/press.html

## Posted December 17, 2026

- **Hacker News (regular submission; Show HN was restricted for the new account):** https://news.ycombinator.com/item?id=50944390
- **X / Twitter:** https://x.com/7d217f71077a406/status/2133701732329029961
- **r/selfhosted:** the standalone post was removed by a moderator and redirected to the current New Project Megathread. The project comment is now in the Week of 17 Dec 2026 thread: https://old.reddit.com/r/selfhosted/comments/1yng80p/new_project_megathread_week_of_17_dec_2026/
- **r/ollama:** https://old.reddit.com/r/ollama/comments/1yngh22/appello_harness_18_a_pi_codingagent_ui_that/
- **r/LocalLLaMA:** the submit form accepted the post with the Showcase flair, but it is not visible in the subreddit or the account's submitted list. The account is brand new; the subreddit's rules include a self-promotion limit and a restriction on LLM-generated copy. Use an established Reddit account or wait for the account to build history before retrying.
- **LinkedIn and pi community Discord:** not posted; no account access was provided for these two channels.

## r/LocalLLaMA

**Title:** Appello Harness 1.8 — I built a Windows/web UI for the pi coding agent with session memory and a context guard for local models

**Body:**

I have been running pi coding tasks against local models on Windows and kept running into two problems: the chat fills with tool output, and a single noisy command can eat most of a local model's context. I built Appello Harness around pi-remote to fix the workflow side of that.

It is a Windows installer plus a desktop app, web UI, phone/Android client, embedded terminal, split workspace and native browser tabs. The 1.8 release adds:

- **Session memory:** recent complete turns stay verbatim; older turns become a compact memory card with the goal, decisions, files, errors and open to-dos. New chats in the same workspace inherit the previous session's memory. The full pi transcript is still in its normal archive.
- **Context guard:** caps dense shell/search output, trims oversized tool results already in the session, and recovers the output budget after stale high-water usage.
- **Active memory:** the composer's document icon shows the current session archive and its contents.

It works with Ollama models discovered at runtime, and the installer has an optional Qwen4 35B + llama.cpp setup with adaptive VRAM profiles. The source is MIT and the site has a browser demo.

Release: https://github.com/Darktenebr01/appello-harness/releases/tag/v1.8
Demo: https://darktenebr01.github.io/appello-harness/demo.html
Session memory guide: https://darktenebr01.github.io/appello-harness/guides/session-memory.html

I would be interested in feedback from anyone running long coding sessions on local models, especially on the trimming thresholds and Qwen4 profiles. I know the UI will not fit everyone's workflow, so specific criticisms are useful.

## r/selfhosted

**Title:** Appello Harness 1.8: self-hosted web/phone UI for the pi coding agent (Windows installer)

**Body:**

I packaged the pi coding agent with a self-hosted bridge UI. The desktop app, browser and Android phone can share one running pi session; prompts typed in the browser show up in the terminal, and tool calls, usage and background jobs stream back.

What is included:

- One-file Windows installer, portable zip and Android WebView client.
- LAN web UI with token auth, session drawer, permissions/access modes and remote approval prompts.
- Embedded terminal, split workspace, browser tabs and background jobs.
- Scheduled automation tasks, goal loop and session memory/context guard for long chats.
- Local model discovery through Ollama; optional Qwen4 setup.

The bridge is meant for a trusted local network. The token is the main protection, so I would not expose the port directly to the internet without a reverse proxy and TLS.

Release and checksums: https://github.com/Darktenebr01/appello-harness/releases/tag/v1.8
Website: https://darktenebr01.github.io/appello-harness/
GitHub: https://github.com/Darktenebr01/appello-harness

Feedback on self-hosting setup, Android, or security defaults is welcome.

## Hacker News — Show HN

**Title:** Show HN: Appello Harness – self-hosted UI for the pi coding agent on Windows

**Body:**

I built Appello Harness to run the pi coding agent from a desktop app or a browser on my LAN instead of being tied to one terminal.

It bundles pi with a bridge, a single-file web UI, a native WebView2 desktop shell, an Android client, an embedded terminal, split workspace, browser tabs and background jobs. The newest release adds session memory for long chats and a context guard for dense local-model tool output. Memory keeps recent turns raw and replaces older turns with a compact card, while the original transcript stays archived. A new chat in the same workspace can carry the previous session's memory.

The source is MIT licensed and the release has a Windows installer, portable zip and APK. There is a browser demo with simulated data and three setup guides.

Demo: https://darktenebr01.github.io/appello-harness/demo.html
Release: https://github.com/Darktenebr01/appello-harness/releases/tag/v1.8
Guides: https://darktenebr01.github.io/appello-harness/guides/

I am particularly interested in whether the session-memory behavior is understandable and whether the local-model context guard is too aggressive or too lenient.

## X / Twitter thread

1/ Appello Harness 1.8 is out: a Windows installer, desktop app, web UI and Android client for the pi coding agent.

2/ Long coding chats now keep recent turns verbatim and turn older work into a compact memory card. The full pi transcript stays archived, and new chats can inherit the previous session's memory.

3/ The new context guard caps dense tool output and recovers the output budget after stale usage, which matters with local models and smaller context windows.

4/ Also in 1.8: the composer has session-level Copy and Branch actions, a live clock and an Active memory archive view. The old Good/Bad response buttons are gone.

5/ Free and MIT licensed. Try the demo or download the release.

https://darktenebr01.github.io/appello-harness/
https://github.com/Darktenebr01/appello-harness/releases/tag/v1.8

## LinkedIn

**Post:**

Appello Harness 1.8 is available. It is a Windows distribution of the pi coding agent with a desktop app, self-hosted web/phone UI, embedded terminal, native browser tabs, background jobs, automation tasks and local Ollama model discovery.

This release focuses on long coding sessions: recent turns stay verbatim, older turns become a compact memory card, the full transcript is archived, and the context guard limits dense tool output before it fills a local model's window.

There is a browser demo with simulated data, a detailed release post and setup guides for local models and remote access.

Release: https://github.com/Darktenebr01/appello-harness/releases/tag/v1.8
Demo: https://darktenebr01.github.io/appello-harness/demo.html
Guides: https://darktenebr01.github.io/appello-harness/guides/

## r/ollama

**Title:** Appello Harness 1.8 — a pi coding-agent UI that discovers Ollama models and keeps long local sessions under the context limit

**Body:**

I use Ollama for local coding tasks and built Appello Harness around the pi coding agent so I can run it from a Windows desktop app, browser or phone. The local-models extension queries the running Ollama server for available models instead of hardcoding ids.

The 1.8 release adds two features that matter with local models:

- Session memory: older turns become a compact card and new chats in the same workspace carry that memory; the full transcript stays archived.
- Context guard: caps dense shell/search output and trims oversized tool results already in the session, so one command dump does not take the whole window.

There is also an optional Qwen4 35B + llama.cpp setup with adaptive VRAM profiles and an Ollama shim on port 11434. The guide explains the downloads, backend selection and the 16K output-token recommendation for a 64K context.

Qwen4 guide: https://darktenebr01.github.io/appello-harness/guides/qwen4-local-coding-agent-windows.html
Local model guide: https://darktenebr01.github.io/appello-harness/guides/local-coding-agent-windows.html
Release: https://github.com/Darktenebr01/appello-harness/releases/tag/v1.8

It is MIT licensed. I would appreciate feedback from anyone running Qwen4 or other large models on smaller GPUs.

## pi community (Discord / relevant pi threads)

**Short announcement:**

Appello Harness 1.8 is out — a Windows installer, desktop app, web UI and Android client for pi, plus an npm package:

`pi install npm:appello-harness`

The 1.8 update adds automatic session memory (recent turns raw, older turns become a compact memory card, full transcript preserved), a context guard for dense tool output, an Active memory archive view, and session-level Copy/Branch actions beside the workspace folder.

Release: https://github.com/Darktenebr01/appello-harness/releases/tag/v1.8
Guides: https://darktenebr01.github.io/appello-harness/guides/
Demo: https://darktenebr01.github.io/appello-harness/demo.html

Feedback on the package install and the session-memory defaults is welcome. I am not asking for votes; just sharing a tool built on pi in case it is useful.

## Outreach checklist

1. ~~Publish the npm package `appello-harness@1.8.0`.~~ Done: `appello-harness@1.8.0` is published on npm. The existing pi.dev/packages listing is npm-driven and will refresh to the new version automatically.
2. Confirm the pi.dev/packages listing shows 1.8.0 once its catalog cache refreshes; there is no separate submission form.
3. Look for relevant awesome lists (local LLMs, Ollama, AI coding agents, self-hosted tools). Read the contributing rules first and only open a pull request if the project fits the list's criteria. Do not mass-submit.
4. Post the release to one or two communities where you are already active. r/LocalLLaMA and r/selfhosted are the closest fit; Show HN is better when you can stay around to answer comments.
5. Keep the release notes, README and website in sync after each version. Search Console can take time to index new guide pages, so submit the updated sitemap once and let Google recrawl.

External backlinks cannot be created unilaterally: they come from other people choosing to link to the project. The realistic path is to make the project easy to find and evaluate through the guides, demo, package listing and genuine community participation.
