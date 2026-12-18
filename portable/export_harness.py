#!/usr/bin/env python3
"""Build a sanitized, portable zip of this pi harness.

Includes the pi runtime (~/.pi/agent/install + bin), the user settings, the
extensions (pi-remote bridge, auto-continue), the npm extension packages, the
selected skills and the pi-remote project (web UI + tools) with placeholders
for machine paths and secrets stripped.

Usage (from the pi-remote project folder):
    python portable/export_harness.py                 # full export -> dist/appello-harness.zip
    python portable/export_harness.py --slim          # skip npm/node_modules (restore runs npm ci)
    python portable/export_harness.py --all-skills    # include every ~/.agents/skills skill
    python portable/export_harness.py --encrypt       # AES-256 zip via 7-Zip (asks for a passphrase)
    python portable/export_harness.py --dry-run       # list what would go in, write nothing

The script refuses to write a zip when the post-build scan finds a secret or a
machine path in any entry.
"""

from __future__ import annotations

import argparse
import getpass
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

HOME = Path.home()
AGENT_DIR = Path(os.environ.get("PI_CODING_AGENT_DIR") or (HOME / ".pi" / "agent"))
SKILLS_DIR = HOME / ".agents" / "skills"
REMOTE_DIR = Path(__file__).resolve().parent.parent
PRODUCT_DIR = REMOTE_DIR / "product"
PACKAGE_ROOT = "appello-harness"

# Files that never leave the machine, whatever folder they sit in.
DENY_NAMES = {
    "auth.json", "pi-remote-token", "pi-debug.log", "crashes.json", "orphan-workers.json",
    "debug.keystore", "history.json", ".credentials.yaml", "known_hosts",
}
DENY_SUFFIXES = (".log", ".pem", ".key", ".p12", ".pfx", ".ppk", ".bak", ".idsig", ".apk", ".zip", ".pyc")
DENY_DIRS = {"sessions", ".crew", "tmp", "backups", "bench", "sdk", "build", "__pycache__", ".git", "staging"}

# Which skill folders travel with the export. Everything else in ~/.agents/skills
# stays home unless --all-skills is passed.
CORE_SKILLS = {"appello-harness"}

TEXT_SUFFIXES = {
    ".json", ".ts", ".js", ".mjs", ".cjs", ".html", ".md", ".bat", ".cmd", ".ps1", ".xml",
    ".java", ".txt", ".yaml", ".yml", ".css", ".svg", ".properties",
}

SECRET_PATTERNS = [
    ("private-key", re.compile(r"-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----")),
    ("api-key-sk", re.compile(r"\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}")),
    ("github-token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}")),
    ("google-api-key", re.compile(r"\bAIza[0-9A-Za-z_-]{30,}")),
    ("slack-token", re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}")),
    ("aws-access-key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("jwt", re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}")),
]
# Public documentation examples and redaction-fixture files that legitimately
# contain pattern-shaped strings.
SCAN_ALLOW_EXACT = [b"AKIAIOSFODNN7EXAMPLE"]
SCAN_ALLOW_FILES = ("pi-crew/skills/research/scripts/safe_io.py",)

MANIFEST_NAME = "manifest.json"


# --------------------------------------------------------------------------- helpers

def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def path_forms(path: Path) -> dict[str, str]:
    """The three spellings of a Windows path that can appear in text files."""
    raw = str(path)
    return {
        "JSON": raw.replace("\\", "\\\\"),
        "FWD": raw.replace("\\", "/"),
        "WIN": raw,
    }


def build_placeholders() -> list[tuple[str, str]]:
    """(literal, placeholder) pairs, longest/most specific first."""
    targets = [(HOME, "HOME"), (REMOTE_DIR, "REMOTE"), (REMOTE_DIR.parent, "PI_ENV")]
    pairs: list[tuple[str, str]] = []
    for path, name in targets:
        for suffix, form in path_forms(path).items():
            for variant in {form, form[:1].lower() + form[1:]}:
                if len(variant) > 3:
                    pairs.append((variant, "{{" + name + "_" + suffix + "}}"))
    pairs.sort(key=lambda kv: -len(kv[0]))
    return pairs


def known_secrets() -> list[str]:
    """Literal secret values that must never appear in the export."""
    values: list[str] = []
    token_file = AGENT_DIR / "pi-remote-token"
    if token_file.exists():
        tok = token_file.read_text(encoding="utf-8", errors="ignore").strip()
        if tok:
            values.append(tok)
    for env_name in ("ANTHROPIC_API_KEY", "OPENAI_API_KEY", "DEEPSEEK_API_KEY", "GEMINI_API_KEY"):
        val = os.environ.get(env_name, "").strip()
        if val:
            values.append(val)
    return values


ACCOUNT_NAME = HOME.name
USERNAME_RE = re.compile(r"(?i)(?<![a-z0-9])" + re.escape(ACCOUNT_NAME) + r"(?![a-z0-9])")


def scrub_text(text: str, placeholders: list[tuple[str, str]], secrets: list[str], report: dict) -> str:
    for secret in secrets:
        if secret and secret in text:
            text = text.replace(secret, "{{REDACTED_SECRET}}")
            report["redacted_secrets"] += 1
    for literal, placeholder in placeholders:
        if literal in text:
            text = text.replace(literal, placeholder)
            report["path_replacements"] += 1
    # Bare account name left in prose ("sweep of the <account> machine").
    text, count = USERNAME_RE.subn("{{USER}}", text)
    report["path_replacements"] += count
    return text


# --------------------------------------------------------------------------- entry collection

class Entry:
    def __init__(self, arcname: str, data: bytes | None = None, source: Path | None = None):
        self.arcname = arcname
        self.data = data
        self.source = source
        self.size = len(data) if data is not None else (source.stat().st_size if source else 0)
        self.sha256 = sha256_bytes(data) if data is not None else (sha256_file(source) if source else "")

    def is_text(self) -> bool:
        return self.data is not None

    def read(self) -> bytes:
        return self.data if self.data is not None else self.source.read_bytes()


class Collector:
    def __init__(self, args, report: dict):
        self.args = args
        self.report = report
        self.entries: dict[str, Entry] = {}
        self.placeholders = build_placeholders()
        self.secrets = known_secrets()

    def add_bytes(self, arc: str, data: bytes) -> None:
        self.entries[arc] = Entry(arc, data=data)

    def add_text(self, arc: str, text: str) -> None:
        text = scrub_text(text, self.placeholders, self.secrets, self.report)
        self.add_bytes(arc, text.encode("utf-8"))

    def add_file(self, arc: str, src: Path) -> None:
        suffix = src.suffix.lower()
        if suffix in TEXT_SUFFIXES and src.stat().st_size <= 4_000_000:
            self.add_text(arc, src.read_text(encoding="utf-8", errors="replace"))
        else:
            self.entries[arc] = Entry(arc, source=src)

    def skip_reason(self, path: Path, root: Path) -> str | None:
        if path.name in DENY_NAMES:
            return "deny-name"
        if path.suffix.lower() in DENY_SUFFIXES:
            return "deny-suffix"
        if path.name.upper().startswith("ID_RSA") or path.name.upper().startswith("ID_ED25519"):
            return "ssh-key"
        rel = path.relative_to(root)
        if any(part in DENY_DIRS for part in rel.parts[:-1]):
            return "deny-dir"
        return None

    def add_tree(self, arc_root: str, root: Path, keep=None, skip_top: set[str] | None = None) -> None:
        if not root.exists():
            return
        for dirpath, dirnames, filenames in os.walk(root):
            here = Path(dirpath)
            rel_dir = here.relative_to(root)
            top = rel_dir.parts[0] if rel_dir.parts else ""
            if top in (skip_top or set()):
                dirnames[:] = []
                continue
            dirnames[:] = sorted(d for d in dirnames if d not in DENY_DIRS)
            for name in sorted(filenames):
                src = here / name
                reason = self.skip_reason(src, root)
                if reason:
                    self.report["excluded"][reason] = self.report["excluded"].get(reason, 0) + 1
                    continue
                if keep and not keep(src, root):
                    self.report["excluded"]["filtered"] = self.report["excluded"].get("filtered", 0) + 1
                    continue
                rel = src.relative_to(root).as_posix()
                self.add_file(f"{arc_root}/{rel}", src)


# --------------------------------------------------------------------------- sections

# Pinned to the versions the release workflow bootstraps (tools/ci-bootstrap-pi.ps1).
TEAMWORK_PACKAGES = ["npm:pi-crew@0.11.59", "npm:pi-dev-team@0.6.0"]


def _npm_package_name(entry) -> str:
    if not isinstance(entry, str) or not entry.startswith("npm:"):
        return ""
    rest = entry[4:]
    at = rest.find("@", 1)  # index 0 may be a scope's @
    return rest if at < 0 else rest[:at]


def settings_for_export(src: Path) -> str:
    """settings.json as shipped; --teamwork on|off pins the Agent teamwork packages."""
    settings = json.loads(src.read_text(encoding="utf-8"))
    mode = getattr(COLLECTOR_ARGS, "teamwork", "keep")
    if mode in ("on", "off"):
        teamwork = {"pi-crew", "pi-dev-team"}
        pkgs = [p for p in (settings.get("packages") or []) if _npm_package_name(p) not in teamwork]
        if mode == "on":
            pkgs += TEAMWORK_PACKAGES
        settings["packages"] = pkgs
    # Local models are discovered at runtime (local-models extension): a
    # hardcoded ollama default would point at a model the recipient may not have.
    if str(settings.get("defaultProvider", "")).lower() == "ollama":
        settings.pop("defaultProvider", None)
        settings.pop("defaultModel", None)
    return json.dumps(settings, indent=2) + "\n"


def collect_agent_runtime(c: Collector) -> None:
    base = AGENT_DIR / "install"
    c.add_text(f"{PACKAGE_ROOT}/pi/agent/install/current-version", (base / "current-version").read_text().strip() + "\n")
    if (base / "managed-install.json").exists():
        c.add_file(f"{PACKAGE_ROOT}/pi/agent/install/managed-install.json", base / "managed-install.json")
    version = (base / "current-version").read_text().strip()
    release = base / "releases" / version
    if not release.exists():
        raise SystemExit(f"install release folder missing: {release}")
    c.add_tree(f"{PACKAGE_ROOT}/pi/agent/install/releases/{version}", release)
    c.add_tree(f"{PACKAGE_ROOT}/pi/agent/bin", AGENT_DIR / "bin")
    c.add_tree(f"{PACKAGE_ROOT}/pi/agent/themes", AGENT_DIR / "themes")


def collect_agent_config(c: Collector) -> None:
    for name in (
        "settings.json", "models.json", "models-store.json", "pi-crew.json", "pi-auto-compact.json",
        "pi-vcc-config.json", "web-search.json", "keybindings.json", "pi-remote-workspaces.json",
    ):
        override = PRODUCT_DIR / "config" / name
        src = override if override.exists() else (AGENT_DIR / name)
        if not src.exists():
            continue
        if name == "settings.json":
            c.add_text(f"{PACKAGE_ROOT}/pi/agent/{name}", settings_for_export(src))
        else:
            c.add_file(f"{PACKAGE_ROOT}/pi/agent/{name}", src)
    # auth.json is always an empty shell in the export: the recipient logs in.
    c.add_text(f"{PACKAGE_ROOT}/pi/agent/auth.json", "{}\n")
    # Extensions ship from the repo's product/extensions folder (source of truth),
    # falling back to the live harness directory when the repo copy is absent.
    ext_dir = PRODUCT_DIR / "extensions"
    if not ext_dir.exists():
        ext_dir = AGENT_DIR / "extensions"
    for src in sorted(ext_dir.glob("*.ts")):
        c.add_file(f"{PACKAGE_ROOT}/pi/agent/extensions/{src.name}", src)
    # Custom pi-crew user agents (for example the live-web researcher used by
    # automation teams). They are plain markdown files under ~/.pi/agent/agents.
    agents_dir = PRODUCT_DIR / "agents"
    if agents_dir.exists():
        for src in sorted(agents_dir.glob("*.md")):
            c.add_file(f"{PACKAGE_ROOT}/pi/agent/agents/{src.name}", src)


def collect_agent_npm(c: Collector) -> None:
    npm_dir = AGENT_DIR / "npm"
    for name in ("package.json", "package-lock.json"):
        src = npm_dir / name
        if src.exists():
            c.add_file(f"{PACKAGE_ROOT}/pi/agent/npm/{name}", src)
    if c.args.slim:
        c.report["notes"].append("slim: npm/node_modules omitted (restore runs npm ci)")
        return
    nm = npm_dir / "node_modules"
    if not nm.exists():
        return
    for dirpath, dirnames, filenames in os.walk(nm):
        dirnames[:] = sorted(d for d in dirnames if d not in DENY_DIRS and d != ".bin")
        for name in sorted(filenames):
            src = Path(dirpath) / name
            if src.suffix.lower() in (".pyc", ".log", ".apk", ".zip"):
                continue
            rel = src.relative_to(npm_dir).as_posix()
            arc = f"{PACKAGE_ROOT}/pi/agent/npm/{rel}"
            c.entries[arc] = Entry(arc, source=src)


def collect_skills(c: Collector) -> None:
    product_skills = PRODUCT_DIR / "skills"
    if product_skills.exists():
        for skill in sorted(product_skills.iterdir()):
            if skill.is_dir() and (skill / "SKILL.md").exists():
                c.add_tree(f"{PACKAGE_ROOT}/skills/{skill.name}", skill)
        return
    if not SKILLS_DIR.exists():
        return
    for skill in sorted(SKILLS_DIR.iterdir()):
        if not skill.is_dir() or not (skill / "SKILL.md").exists():
            continue
        if skill.name not in CORE_SKILLS and not c.args.all_skills:
            c.report["excluded"]["skill"] = c.report["excluded"].get("skill", 0) + 1
            continue
        c.add_tree(f"{PACKAGE_ROOT}/skills/{skill.name}", skill)

def collect_terminal(c: Collector) -> None:
    """Embedded terminal runtime: node-pty prebuilt binaries, terminal.mjs and host-pty.mjs."""
    src = PRODUCT_DIR / "terminal"
    if src.exists():
        c.add_tree(f"{PACKAGE_ROOT}/pi/agent/terminal", src)


REMOTE_FILES = ("README.md", "CHANGELOG.md", "run.bat", "server.mjs", ".gitignore")
REMOTE_DIRS = ("web", "portable", "installer", "examples", "patches")
ANDROID_FILES = ("AndroidManifest.xml", "build.ps1", "setup-sdk.ps1")


def remote_keep(src: Path, root: Path) -> bool:
    rel = src.relative_to(root).as_posix()
    if src.suffix.lower() in (".png", ".jpg", ".jpeg", ".gif", ".apk", ".idsig"):
        return False
    if src.name.startswith("_") or (src.name.startswith("start-") and root.name != "examples"):
        return False
    if rel.startswith("docs/") and not rel.endswith(".md"):
        return False
    return True


def collect_remote(c: Collector) -> None:
    """Allow-list only: the project files, never its run state or screenshots."""
    for name in REMOTE_FILES:
        src = REMOTE_DIR / name
        if src.exists():
            c.add_file(f"{PACKAGE_ROOT}/remote/{name}", src)
    for name in REMOTE_DIRS:
        src_dir = REMOTE_DIR / name
        if src_dir.exists():
            c.add_tree(f"{PACKAGE_ROOT}/remote/{name}", src_dir, keep=remote_keep)
    docs = REMOTE_DIR / "docs"
    if docs.exists():
        c.add_tree(f"{PACKAGE_ROOT}/remote/docs", docs, keep=remote_keep)
    desktop_exe = REMOTE_DIR / "dist" / "desktop" / "AppelloHarness.exe"
    if not desktop_exe.exists():
        raise SystemExit(f"desktop app missing: {desktop_exe} (publish desktop/AppelloHarness.Desktop.csproj first)")
    c.add_file(f"{PACKAGE_ROOT}/remote/desktop/AppelloHarness.exe", desktop_exe)
    android = REMOTE_DIR / "android"
    if android.exists():
        for rel in ANDROID_FILES:
            src = android / rel
            if src.exists():
                c.add_file(f"{PACKAGE_ROOT}/remote/android/{rel}", src)
        if (android / "src").exists():
            c.add_tree(f"{PACKAGE_ROOT}/remote/android/src", android / "src")


def collect_tooling(c: Collector) -> None:
    """restore_harness.py + README live at the zip root next to manifest.json."""
    restore = REMOTE_DIR / "portable" / "restore_harness.py"
    if restore.exists():
        c.add_file(f"{PACKAGE_ROOT}/restore_harness.py", restore)
    readme = REMOTE_DIR / "portable" / "README-portable.md"
    if readme.exists():
        c.add_file(f"{PACKAGE_ROOT}/README.md", readme)


# --------------------------------------------------------------------------- scanning

def scan_entries(entries: list[Entry], secrets: list[str], placeholders: list[tuple[str, str]], report: dict) -> list[str]:
    problems: list[str] = []
    leftovers = [lit for lit, _ in placeholders]
    for entry in entries:
        name = entry.arcname
        if name == f"{PACKAGE_ROOT}/{MANIFEST_NAME}":
            continue
        base = name.rsplit("/", 1)[-1]
        if base in DENY_NAMES:
            shell_ok = base == "auth.json" and entry.read().strip() in (b"{}", b"")
            if not shell_ok:
                problems.append(f"denied file present: {name}")
        if any(name.endswith("/" + d + "/") or ("/" + d + "/") in name for d in ("sessions", ".crew")):
            problems.append(f"denied folder present: {name}")
        if any(name.endswith(a) for a in SCAN_ALLOW_FILES):
            report["scan_allowlisted"].append(name)
            continue
        data = entry.read()
        for secret in secrets:
            if secret and secret.encode("utf-8") in data:
                problems.append(f"known secret literal in {name}")
        if entry.is_text():
            text = data.decode("utf-8", errors="replace")
            cleaned = text
            for exact in SCAN_ALLOW_EXACT:
                cleaned = cleaned.replace(exact.decode("utf-8"), "")
            for label, rx in SECRET_PATTERNS:
                m = rx.search(cleaned)
                if m:
                    problems.append(f"secret pattern {label} in {name}: {m.group(0)[:24]}...")
            for lit in leftovers:
                if lit in text:
                    problems.append(f"machine path leftover in {name}: {lit[:40]}")
                    break
            if USERNAME_RE.search(text):
                problems.append(f"username leftover in {name}")
    return problems


# --------------------------------------------------------------------------- manifest & zip

def build_manifest(entries: list[Entry], args, report: dict) -> Entry:
    manifest = {
        "name": PACKAGE_ROOT,
        "format": 1,
        "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "piVersion": (AGENT_DIR / "install" / "current-version").read_text().strip(),
        "mode": "slim" if args.slim else "full",
        "placeholders": {
            "{{HOME_WIN}}": "user home (backslashes)",
            "{{HOME_FWD}}": "user home (forward slashes)",
            "{{HOME_JSON}}": "user home, JSON-escaped",
            "{{REMOTE_WIN}}": "pi-remote project folder (backslashes)",
            "{{REMOTE_FWD}}": "pi-remote project folder (forward slashes)",
            "{{REMOTE_JSON}}": "pi-remote project folder, JSON-escaped",
            "{{PI_ENV_WIN}}": "pi-remote parent folder (backslashes)",
            "{{PI_ENV_FWD}}": "pi-remote parent folder (forward slashes)",
            "{{PI_ENV_JSON}}": "pi-remote parent folder, JSON-escaped",
            "{{USER}}": "local account name",
            "{{REDACTED_SECRET}}": "redacted by the exporter - sign in again",
        },
        "files": [
            {"path": e.arcname[len(PACKAGE_ROOT) + 1:], "size": e.size, "sha256": e.sha256}
            for e in sorted(entries, key=lambda e: e.arcname)
        ],
        "excluded": report["excluded"],
    }
    data = (json.dumps(manifest, indent=1) + "\n").encode("utf-8")
    return Entry(f"{PACKAGE_ROOT}/{MANIFEST_NAME}", data=data)


def write_zip(entries: list[Entry], out: Path) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(out.suffix + ".part")
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        dirs: set[str] = set()
        for e in sorted(entries, key=lambda e: e.arcname):
            parts = e.arcname.split("/")[:-1]
            for i in range(1, len(parts) + 1):
                d = "/".join(parts[:i])
                if d not in dirs:
                    dirs.add(d)
                    zf.writestr(d + "/", b"")
            zf.writestr(e.arcname, e.read())
    tmp.replace(out)


def find_7zip() -> str | None:
    found = shutil.which("7z") or shutil.which("7za")
    if found:
        return found
    for candidate in (r"C:\Program Files\7-Zip\7z.exe", r"C:\Program Files (x86)\7-Zip\7z.exe"):
        if Path(candidate).exists():
            return candidate
    return None


def encrypt_zip(plain: Path, out: Path, passphrase: str) -> None:
    seven = find_7zip()
    if not seven:
        raise SystemExit("--encrypt needs 7-Zip (7z.exe) on PATH or in Program Files")
    with tempfile.TemporaryDirectory() as tmpdir:
        with zipfile.ZipFile(plain) as zf:
            zf.extractall(tmpdir)
        inner = Path(tmpdir) / PACKAGE_ROOT
        enc = out.with_suffix(".enc.zip")
        if enc.exists():
            enc.unlink()
        res = subprocess.run(
            [seven, "a", "-tzip", "-mem=AES256", f"-p{passphrase}", str(enc), str(inner)],
            capture_output=True, text=True,
        )
        if res.returncode != 0:
            raise SystemExit("7z encryption failed: " + (res.stderr or res.stdout)[:300])
        enc.replace(out)


# --------------------------------------------------------------------------- main

def parse_args(argv: list[str] | None = None):
    ap = argparse.ArgumentParser(description="Build a sanitized portable zip of this pi harness.")
    ap.add_argument("--out", default=str(REMOTE_DIR / "dist" / "appello-harness.zip"), help="zip path to write")
    ap.add_argument("--slim", action="store_true", help="skip npm/node_modules; restore runs npm ci")
    ap.add_argument("--all-skills", action="store_true", help="include every skill in ~/.agents/skills")
    ap.add_argument("--encrypt", action="store_true", help="encrypt the zip with AES-256 via 7-Zip")
    ap.add_argument("--teamwork", choices=("keep", "on", "off"), default="keep",
                    help="pin the Agent teamwork packages in the exported settings.json (default: keep as-is)")
    ap.add_argument("--dry-run", action="store_true", help="report what would be packed; write nothing")
    return ap.parse_args(argv)


COLLECTOR_ARGS = None


def main(argv: list[str] | None = None) -> int:
    global COLLECTOR_ARGS
    args = parse_args(argv)
    COLLECTOR_ARGS = args
    report = {
        "excluded": {},
        "notes": [],
        "redacted_secrets": 0,
        "path_replacements": 0,
        "scan_allowlisted": [],
    }
    collector = Collector(args, report)
    collect_agent_runtime(collector)
    collect_agent_config(collector)
    collect_agent_npm(collector)
    collect_skills(collector)
    collect_terminal(collector)
    collect_remote(collector)
    collect_tooling(collector)

    entries = list(collector.entries.values())
    manifest = build_manifest(entries, args, report)
    entries.append(manifest)

    problems = scan_entries(entries, collector.secrets, collector.placeholders, report)
    total_bytes = sum(e.size for e in entries)

    if problems:
        print("EXPORT BLOCKED - the scan found items that must not leave this machine:", file=sys.stderr)
        for p in problems[:40]:
            print("  -", p, file=sys.stderr)
        print(f"({len(problems)} problem(s))", file=sys.stderr)
        return 2

    out = Path(args.out).resolve()
    if args.dry_run:
        print(f"dry run: {len(entries)} files, {total_bytes / 1e6:.1f} MB uncompressed -> {out}")
        print("excluded:", json.dumps(report["excluded"]))
        print("path replacements:", report["path_replacements"], "secret literals replaced:", report["redacted_secrets"])
        return 0

    write_zip(entries, out)
    if args.encrypt:
        passphrase = getpass.getpass("Zip passphrase (AES-256): ")
        if not passphrase:
            out.unlink(missing_ok=True)
            print("no passphrase given - aborted", file=sys.stderr)
            return 3
        encrypt_zip(out, out, passphrase)

    digest = sha256_file(out)
    sidecar = out.with_name(out.name + ".sha256")
    sidecar.write_text(f"{digest}  {out.name}\n", encoding="utf-8")

    print(f"wrote {out}  ({out.stat().st_size / 1e6:.1f} MB, {len(entries)} files)")
    print(f"sha256 {digest}  -> {sidecar.name}")
    print("placeholders:", report["path_replacements"], " path replacements,", report["redacted_secrets"], " secret literals redacted")
    print("excluded:", json.dumps(report["excluded"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
