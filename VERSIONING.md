# Versioning

Appello Harness uses `1.0` -> `1.0.1` -> `1.1` style progression, and the pattern continues from there.

- **Current release:** `1.9.10`
- **Small changes, fixes and incremental features:** increment the last segment — `1.9.10` -> `1.9.11`, and so on.
- **Major features:** bump the minor version when the progression calls for it (`1.9.10` -> `1.10`, then small fixes are `1.10.1`, `1.10.2`, ...).
- **Breaking releases:** bump the major version only when explicitly decided (for example `2.0`).
- Keep `VERSION`, `CHANGELOG.md`, README/docs download names, the release tag (`v1.9.10`, `v1.10`, `v2.0`) and the release title (`Appello Harness <version>`) in sync.
- The npm/Pi package version in `package.json` uses full semver: app `1.9.10` is `1.9.10`, app `1.10` is `1.10.0`, and app `2.0` is `2.0.0`. Keep it aligned with `VERSION` before publishing the package.
