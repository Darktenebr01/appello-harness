# Versioning

Appello Harness uses `1.0` -> `1.0.1` -> `1.1` style progression, and the pattern continues from there.

- **Current release:** `1.9.3`
- **Small changes and fixes:** increment the last segment — `1.9.3` -> `1.9.3` -> `1.9.4`, and so on.
- **Major changes / new features:** bump the minor version when the progression calls for it (`1.9.3` -> `2.0`, then small fixes are `2.0.1`, `2.0.2`, ...).
- **Breaking releases:** bump the major version only when explicitly decided (for example `2.0`).
- Keep `VERSION`, `CHANGELOG.md`, README/docs download names, the release tag (`v1.9.3`, `v1.9.3`, `v2.0`) and the release title (`Appello Harness <version>`) in sync.
- The npm/Pi package version in `package.json` uses full semver: app `1.9.3` is `1.9.3`, while app `1.9.3` is `1.9.3`. Keep it aligned with `VERSION` before publishing the package.
