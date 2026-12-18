#!/usr/bin/env python3
r"""Restore the portable pi-harness zip onto this machine.

Unzip the archive anywhere, then run:

    python restore_harness.py --remote-dir C:\Users\me\pi-remote

What it does:
  * verifies every file against manifest.json (sha256),
  * copies pi/agent/*  into  %USERPROFILE%\.pi\agent   (pi runtime, settings,
    extensions, npm packages, themes),
  * copies skills/*    into  %USERPROFILE%\.agents\skills,
  * copies remote/*    into --remote-dir (the pi-remote web UI project),
  * replaces the {{HOME_*}} / {{REMOTE_*}} / {{PI_ENV_*}} placeholders with
    this machine's paths,
  * never overwrites an existing auth.json, pi-remote-token or session file.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

PACKAGE_ROOT = "appello-harness"
TEXT_SUFFIXES = {
    ".json", ".ts", ".js", ".mjs", ".cjs", ".html", ".md", ".bat", ".cmd", ".ps1", ".xml",
    ".java", ".txt", ".yaml", ".yml", ".css", ".svg", ".properties",
}
PROTECTED = {"auth.json", "pi-remote-token"}
SKIP_PARTS = {"sessions", ".crew", "tmp"}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def placeholder_map(home: Path, remote: Path) -> dict[str, str]:
    def forms(p: Path) -> dict[str, str]:
        raw = str(p)
        return {"WIN": raw, "FWD": raw.replace("\\", "/"), "JSON": raw.replace("\\", "\\\\")}

    out: dict[str, str] = {"{{USER}}": home.name}
    for path, name in ((home, "HOME"), (remote, "REMOTE"), (remote.parent, "PI_ENV")):
        for suffix, value in forms(path).items():
            out["{{" + name + "_" + suffix + "}}"] = value
    return out


def verify_manifest(source: Path) -> tuple[dict, list[str]]:
    manifest_path = source / "manifest.json"
    if not manifest_path.exists():
        raise SystemExit(f"manifest.json not found in {source} - unzip the whole archive first")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    bad: list[str] = []
    for item in manifest.get("files", []):
        fp = source / item["path"]
        if not fp.exists():
            bad.append("missing: " + item["path"])
        elif sha256_file(fp) != item["sha256"]:
            bad.append("hash mismatch: " + item["path"])
    return manifest, bad


def rewrite_placeholders(files: list[Path], mapping: dict[str, str]) -> int:
    changed = 0
    for fp in files:
        if fp.suffix.lower() not in TEXT_SUFFIXES or not fp.is_file():
            continue
        try:
            text = fp.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        new = text
        for ph, value in mapping.items():
            if ph in new:
                new = new.replace(ph, value)
        if new != text:
            fp.write_text(new, encoding="utf-8", errors="replace")
            changed += 1
    return changed


def copy_section(src_root: Path, dst_root: Path, force: bool, dry_run: bool) -> tuple[list[Path], int]:
    copied: list[Path] = []
    skipped = 0
    if not src_root.exists():
        return copied, skipped
    for dirpath, dirnames, filenames in os.walk(src_root):
        rel_dir = Path(dirpath).relative_to(src_root)
        dst_dir = dst_root / rel_dir
        for name in filenames:
            src = Path(dirpath) / name
            dst = dst_dir / name
            if dst.exists() and (name in PROTECTED or not force):
                skipped += 1
                continue
            copied.append(dst)
            if dry_run:
                continue
            dst_dir.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(_win_long_path(src), _win_long_path(dst))
    return copied, skipped


def _win_long_path(path: Path) -> str:
    s = str(path)
    if os.name == "nt" and len(s) >= 240 and not s.startswith("\\\\?\\"):
        return "\\\\?\\" + s
    return s


def run_npm_install(agent_dir: Path, dry_run: bool) -> None:
    npm_dir = agent_dir / "npm"
    if (npm_dir / "node_modules").exists():
        return
    if dry_run:
        print("would run: npm ci --omit=dev in", npm_dir)
        return
    npm = shutil.which("npm") or shutil.which("npm.cmd")
    if not npm:
        print("npm not found - run 'npm ci --omit=dev' in", npm_dir, "yourself")
        return
    print("running npm ci --omit=dev in", npm_dir, "(this needs network once)...")
    res = subprocess.run([npm, "ci", "--omit=dev"], cwd=str(npm_dir), shell=(os.name == "nt"))
    if res.returncode != 0:
        print("npm ci failed - run it yourself after fixing the network/registry")


def apply_auto_compact_patch(package: Path, agent_dir: Path, dry_run: bool) -> None:
    """Reapply Appello's per-model threshold patch after npm may have replaced it."""
    src = package / "remote" / "patches" / "pi-auto-compact" / "auto-compact.ts"
    dst = agent_dir / "npm" / "node_modules" / "pi-auto-compact" / "extensions" / "auto-compact.ts"
    if not src.exists() or not dst.parent.exists():
        return
    if dry_run:
        print("would patch:", dst)
        return
    shutil.copyfile(_win_long_path(src), _win_long_path(dst))
    print("patched pi-auto-compact for per-model thresholds")


def parse_args():
    ap = argparse.ArgumentParser(description="Restore the portable appello-harness zip.")
    ap.add_argument("--source", default=str(Path(__file__).resolve().parent), help="unzipped archive folder")
    ap.add_argument("--agent-dir", default=os.environ.get("PI_CODING_AGENT_DIR") or str(Path.home() / ".pi" / "agent"))
    ap.add_argument("--remote-dir", default=str(Path.home() / "pi-remote"), help="where the pi-remote project goes")
    ap.add_argument("--skills-dir", default=str(Path.home() / ".agents" / "skills"), help="where the skills go")
    ap.add_argument("--force", action="store_true", help="overwrite existing files (auth.json and token are always kept)")
    ap.add_argument("--npm-install", action="store_true", help="run npm ci when npm/node_modules was not shipped")
    ap.add_argument("--dry-run", action="store_true")
    return ap.parse_args()


def main() -> int:
    args = parse_args()
    source = Path(args.source).resolve()
    package = source / PACKAGE_ROOT if (source / PACKAGE_ROOT).exists() else source
    agent_dir = Path(args.agent_dir).expanduser().resolve()
    remote_dir = Path(args.remote_dir).expanduser().resolve()
    skills_dir = Path(args.skills_dir).expanduser().resolve()

    manifest, bad = verify_manifest(package)
    if bad:
        print("manifest check failed:", file=sys.stderr)
        for line in bad[:20]:
            print("  -", line, file=sys.stderr)
        return 2
    print(f"manifest ok: {len(manifest.get('files', []))} files, mode {manifest.get('mode')}, pi {manifest.get('piVersion')}")

    mapping = placeholder_map(Path.home(), remote_dir)
    for label, src, dst in (
        ("agent", package / "pi" / "agent", agent_dir),
        ("skills", package / "skills", skills_dir),
        ("remote", package / "remote", remote_dir),
    ):
        if not src.exists():
            print(f"{label}: nothing in archive")
            continue
        copied, skipped = copy_section(src, dst, args.force, args.dry_run)
        changed = 0 if args.dry_run else rewrite_placeholders(copied, mapping)
        print(f"{label}: {len(copied)} copied, {skipped} kept existing, {changed} files had placeholders filled in")

    if not args.dry_run:
        auth = agent_dir / "auth.json"
        if not auth.exists():
            auth.write_text("{}\n", encoding="utf-8")
    if args.npm_install or not (agent_dir / "npm" / "node_modules").exists():
        run_npm_install(agent_dir, args.dry_run)
    apply_auto_compact_patch(package, agent_dir, args.dry_run)

    if not args.dry_run:
        print()
        print("done. next steps:")
        print(f"  1. add to PATH: {agent_dir / 'bin'}")
        print(f"  2. run pi (or {remote_dir / 'run.bat'}) and sign in with /login if needed")
        print("  3. open the printed pi-remote URL; the bridge creates a fresh token in ~/.pi/agent/pi-remote-token")
    return 0


if __name__ == "__main__":
    sys.exit(main())
