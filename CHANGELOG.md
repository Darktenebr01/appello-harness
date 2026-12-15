# Changelog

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
