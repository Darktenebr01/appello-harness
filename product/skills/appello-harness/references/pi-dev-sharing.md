# Sharing Appello Harness on pi.dev

## What pi.dev actually accepts

`https://pi.dev/packages` is an npm-driven package catalog. The official docs
(`packages/coding-agent/docs/packages.md` in
[earendil-works/pi](https://github.com/earendil-works/pi)) say a package is eligible for
the gallery when its `package.json` has `"keywords": ["pi-package"]`. Optional `pi`
manifest entries declare extensions, skills, prompts and themes; `pi.image` / `pi.video`
add previews. Users install it with `pi install npm:<package>`.

There is no project-submission form on pi.dev and no need to open a PR against the pi
core repository just to advertise a project. Official contributions are governed by
`CONTRIBUTING.md`: new issues and PRs from new contributors are auto-closed, quality
issues may be reopened by maintainers, and a PR should wait for `lgtm` approval. Keep
promotional posts out of that repository and do not send automated issues or PRs there.

## Current Appello Harness state

At v1.2 the repository root is a Pi package (`package.json`, version `1.2.0`), published to
npm as `appello-harness` and listed at <https://pi.dev/packages/appello-harness>:

- `keywords` includes `pi-package`; `pi.image` points at `docs/ui-overview.png`.
- `pi.extensions` exposes `product/extensions/pi-remote.ts`,
  `product/extensions/local-models.ts` and `product/extensions/auto-continue.ts`.
- `pi.skills` exposes `product/skills/appello-harness`.
- `files` whitelists the extensions, skill, `web/index.html`, README/docs assets, license,
  changelog, versioning, `VERSION` and the local-models test. The web UI is included.
- `@earendil-works/pi-coding-agent` is a `peerDependencies` entry with `"*"`; no host package
  is bundled.

Install it with `pi install npm:appello-harness`, or from GitHub with
`pi install git:github.com/Darktenebr01/appello-harness`. npm's staged first publish created a
`0.0.0-stage` placeholder version; after the 2FA approval the real `1.2.0` became `latest`.
Leave the placeholder published.

`pi-remote.ts` now resolves its web UI from `PI_REMOTE_WEB`, then
`<package-root>/web/index.html` relative to the extension, then the installer's
`{{REMOTE_FWD}}/web` placeholder. The installer's placeholder rewrite still works, while the
source checkout and an npm/git package serve their own `web/index.html`.

## Test and publish

The package was tested by `npm pack`, extracting the tarball, `pi install <extracted-dir>`
in an isolated `--agent-dir`, by `pi install git:github.com/Darktenebr01/appello-harness`,
and by `pi install npm:appello-harness` after publication. Starting pi in RPC mode (from a
clean working directory) confirmed the bridge served the packaged `web/index.html` and
`get_commands` listed `skill:appello-harness` with package origin. Repeat that after
changing `package.json`, extensions, the skill or `web/index.html`.

```powershell
npm pack --dry-run
# publish from an authenticated session; browser 2FA and possibly staged approval are required:
npm login
npm publish
```

Use the package on a plain pi installation, not on top of the Windows installer: both
register the same extensions and bind the bridge port. The gallery is automatic after npm
indexing; it is not a paid or manually curated placement.

## Community channels

- [thevibeworks/awesome-pi-agent](https://github.com/thevibeworks/awesome-pi-agent) is a
  community-maintained awesome list (not pi.dev). It has sections such as **Distros,
  Forks & Things Built on π**, **Frontends**, **Extension Packs** and **Notifications &
  Chat Bridges**. Its contributing bar is: alive, documented, actually about pi, one
  line, alphabetical. Read `CONTRIBUTING.md` before opening a PR. A possible one-line
  entry is:

  `- [Appello Harness](https://github.com/Darktenebr01/appello-harness) — Windows distribution of pi with a self-hosted web/phone bridge, live browser demo, dynamic Ollama discovery, background jobs and an Agent teamwork switch.`

- The pi community Discord is linked from pi.dev and `CONTRIBUTING.md`
  (<https://discord.com/invite/3cU7Bz4UPx>). Announce the project there and in relevant
  community threads; the ecosystem often shares new packages there first.

- For research contribution rather than promotion, pi.dev recommends sharing public OSS
  coding-agent sessions with `badlogic/pi-share-hf`; that is a different workflow.
