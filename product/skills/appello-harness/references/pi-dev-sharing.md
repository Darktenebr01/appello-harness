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

At v1.2 the project has a source repo, GitHub release and website/live demo, but no npm
package manifest and no published npm package, so it is not in the pi.dev gallery.

When checked on 2026-12-15, the npm CLI was not logged in and these names had no npm
package: `appello-harness`, `pi-appello-harness`, `@darktenebr01/appello-harness`. Check
again before publishing.

## Package shape to publish

A Pi package is an ordinary npm package with conventional directories or a `pi` manifest:

```json
{
  "name": "appello-harness",
  "version": "1.2.0",
  "keywords": ["pi-package"],
  "pi": {
    "extensions": ["./extensions/pi-remote.ts", "./extensions/local-models.ts", "./extensions/auto-continue.ts"],
    "skills": ["./skills"]
  }
}
```

Points that need real work, not just a package.json:

- `pi-remote.ts` currently resolves its web UI as
  `PI_REMOTE_WEB || "{{REMOTE_FWD}}/web"`, and the installer rewrites the placeholder.
  For an npm package, add a fallback relative to the installed extension/package root
  (or ensure the package sets/document `PI_REMOTE_WEB`). Include `web/index.html` in the
  package.
- Keep `@earendil-works/pi-coding-agent` in `peerDependencies` with `"*"` (it is supplied
  by the host) and do not bundle it. Put other runtime dependencies in `dependencies`.
- Test the package from a local checkout with `pi install ./<package-dir>` (or
  `pi -e ./<package-dir>`) before publishing, including starting the bridge and opening
  the web UI. Then `npm pack --dry-run`, `npm login`, and `npm publish`.
- The gallery is automatic after npm indexing; it is not a paid or manually curated
  placement.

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
