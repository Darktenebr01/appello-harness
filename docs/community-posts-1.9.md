# Community posts and outreach — Appello Harness 1.9

These are drafts for posting under your own accounts. Adapt the voice, remove anything that does not fit the community, and follow each venue's self-promotion rules. Do not post the same text everywhere unchanged, and do not ask for upvotes or create fake accounts.

Links to use:

- Release: https://github.com/Darktenebr01/appello-harness/releases/tag/v1.9
- Website: https://darktenebr01.github.io/appello-harness/
- Demo: https://darktenebr01.github.io/appello-harness/demo.html
- Guides: https://darktenebr01.github.io/appello-harness/guides/
- Release post: https://darktenebr01.github.io/appello-harness/blog/appello-harness-1.9.html
- npm package: https://www.npmjs.com/package/appello-harness
- Setup and Android client guide: https://darktenebr01.github.io/appello-harness/guides/appello-harness-setup-android-client.html
- Press kit: https://darktenebr01.github.io/appello-harness/press.html

## r/LocalLLaMA

**Title:** Appello Harness 1.9 — parallel live chats for pi, with a headless default and an on-demand TUI console

**Body:**

I use Appello Harness as a Windows/web UI for the pi coding agent. The 1.9 release fixes a workflow problem I kept hitting: switching chats interrupted the run I was waiting on, while keeping a full TUI process for every chat was expensive.

What 1.9 changes:

- **Multiple live chats:** every open chat runs in its own background pi worker. Switching chats no longer aborts the previous turn; background jobs keep running and a spinner shows which chats are generating.
- **Headless by default:** background chats are normal headless pi RPC workers. The workspace pi console is now on demand: clicking `pi (connected session)` promotes only the selected chat to an interactive TUI. If that chat is generating or has running jobs, it waits and shows a message instead of aborting; closing the console or switching away returns the chat to headless once idle.
- **Per-chat memory isolation:** session memory and goals no longer leak between chats in the same workspace. The composer footer has a `New chats inherit memory` toggle for carrying the latest chat into the next one.

It still bundles the pi runtime, local Ollama discovery, Qwen4 llama.cpp setup, session memory, context guard, automations, background jobs and the desktop app.

Release: https://github.com/Darktenebr01/appello-harness/releases/tag/v1.9
Demo: https://darktenebr01.github.io/appello-harness/demo.html
Release notes: https://darktenebr01.github.io/appello-harness/blog/appello-harness-1.9.html

## r/selfhosted

**Title:** Appello Harness 1.9: self-hosted UI for pi with parallel live chats and an on-demand pi console

**Body:**

Appello Harness is an MIT-licensed, self-hosted desktop/web/phone UI for the pi coding agent on Windows. Version 1.9 adds parallel live chats: each open chat runs in its own headless pi worker, so switching sessions does not abort the previous run, and background jobs keep going.

The pi terminal tab is now on demand. It stays closed by default and background chats stay headless to keep memory low. Clicking `pi (connected session)` promotes only the selected chat to an interactive TUI; if a turn or background job is still running it waits for it to settle instead of aborting, and closing the console or switching away returns that chat to headless once idle. Session memory and goals are isolated per chat, with an opt-in `New chats inherit memory` toggle in the composer footer.

The release also carries the bundled Windows installer, portable zip, Android WebView client and SHA-256 checksums. Feedback and bug reports are welcome.

Release: https://github.com/Darktenebr01/appello-harness/releases/tag/v1.9
Source: https://github.com/Darktenebr01/appello-harness
Demo: https://darktenebr01.github.io/appello-harness/demo.html

## X / Twitter

Appello Harness 1.9 is out: parallel live chats that keep running when you switch, a headless default with an on-demand pi console for the selected chat, per-chat memory isolation and a `New chats inherit memory` toggle.

Release: https://github.com/Darktenebr01/appello-harness/releases/tag/v1.9
Notes: https://darktenebr01.github.io/appello-harness/blog/appello-harness-1.9.html
Demo: https://darktenebr01.github.io/appello-harness/demo.html

## Hacker News (Show HN / regular submission)

**Title:** Appello Harness 1.9 – parallel live chats and an on-demand pi TUI console

**Body:**

Appello Harness is a Windows distribution and self-hosted web UI for the pi coding agent. 1.9 keeps every open chat in its own headless pi worker, so switching chats does not stop the previous run. The pi terminal console is on demand: clicking `pi (connected session)` promotes only the selected chat to an interactive TUI, waits for running turns/jobs to settle, and returns it to headless when you close the console or switch away. Session memory and goals are isolated per chat, with an opt-in carry toggle.

Source (MIT): https://github.com/Darktenebr01/appello-harness
Release: https://github.com/Darktenebr01/appello-harness/releases/tag/v1.9
Demo: https://darktenebr01.github.io/appello-harness/demo.html
