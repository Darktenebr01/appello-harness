# Versioning

Appello Harness uses `1.0` -> `1.0.1` -> `1.1` style progression, and the pattern continues from there.

- **Current release:** `1.9`
- **Small changes and fixes:** increment the last segment — `1.9` -> `1.9.1` -> `1.9.2`, and so on.
- **Major changes / new features:** bump the minor version — `1.9` -> `2.0` (then small fixes are `2.0.1`, `2.0.2`, ...).
- **Breaking releases:** bump the major version only when explicitly decided (for example `2.0`).
- Keep `VERSION`, `CHANGELOG.md`, README/docs download names, the release tag (`v1.9`, `v1.9.1`, `v2.0`) and the release title (`Appello Harness <version>`) in sync.
- The npm/Pi package version in `package.json` uses full semver: app `1.9` is `1.9.0`, while app `1.9.1` is `1.9.1`. Keep it aligned with `VERSION` before publishing the package.
