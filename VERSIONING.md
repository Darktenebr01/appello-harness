# Versioning

Appello Harness uses `1.0` -> `1.0.1` -> `1.1` style progression, and the pattern continues from there.

- **Current release:** `1.7.0`
- **Small changes and fixes:** increment the last segment — `1.7.0` -> `1.7.1` -> `1.7.2`, and so on.
- **Major changes / new features:** bump the minor version — `1.7.0` -> `1.8` (then small fixes are `1.8.1`, `1.8.2`, ...).
- **Breaking releases:** bump the major version only when explicitly decided (for example `2.0`).
- Keep `VERSION`, `CHANGELOG.md`, README/docs download names, the release tag (`v1.7.0`, `v1.7.1`, `v1.8`) and the release title (`Appello Harness <version>`) in sync.
- The npm/Pi package version in `package.json` uses full semver: app `1.7.0` is `1.7.0`, while `1.7` is `1.7.0`. Keep it aligned with `VERSION` before publishing the package.
