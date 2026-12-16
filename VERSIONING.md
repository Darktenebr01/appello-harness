# Versioning

Appello Harness uses `1.0` -> `1.0.1` -> `1.1` style progression, and the pattern continues from there.

- **Current release:** `1.3.1`
- **Small changes and fixes:** increment the last segment — `1.3.1` -> `1.3.2` -> `1.3.3`, and so on.
- **Major changes / new features:** bump the minor version — `1.3.1` -> `1.4` (then small fixes are `1.4.1`, `1.4.2`, ...).
- **Breaking releases:** bump the major version only when explicitly decided (for example `2.0`).
- Keep `VERSION`, `CHANGELOG.md`, README/docs download names, the release tag (`v1.3.1`, `v1.3.2`, `v1.4`) and the release title (`Appello Harness <version>`) in sync.
- The npm/Pi package version in `package.json` uses full semver: app `1.3.1` is `1.3.1`, while `1.3` is `1.3.0`. Keep it aligned with `VERSION` before publishing the package.
