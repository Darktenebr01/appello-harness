# Versioning

Appello Harness uses `1.0` -> `1.0.1` -> `1.1` style progression, and the pattern continues from there.

- **Current release:** `1.3.4`
- **Small changes and fixes:** increment the last segment — `1.3.4` -> `1.3.5` -> `1.3.6`, and so on.
- **Major changes / new features:** bump the minor version — `1.3.4` -> `1.4` (then small fixes are `1.4.1`, `1.4.2`, ...).
- **Breaking releases:** bump the major version only when explicitly decided (for example `2.0`).
- Keep `VERSION`, `CHANGELOG.md`, README/docs download names, the release tag (`v1.3.4`, `v1.3.5`, `v1.4`) and the release title (`Appello Harness <version>`) in sync.
- The npm/Pi package version in `package.json` uses full semver: app `1.3.4` is `1.3.4`, while `1.3` is `1.3.0`. Keep it aligned with `VERSION` before publishing the package.
