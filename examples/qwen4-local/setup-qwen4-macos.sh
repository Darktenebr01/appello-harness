#!/bin/bash
# Appello Harness -- Qwen4-35B-A3B macOS setup
#
# Downloads the three Qwen4 GGUF files (resumable), finds/downloads a macOS
# llama.cpp llama-server build, and installs the macOS launcher + shim into
# ~/.pi/agent/launchers (or --launchers-dir).
set -eu

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ID="OpenUncensored/Qwen4-35B-A3B-Uncensored-GGUF"
MODEL_FILE="Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf"
MMPROJ_FILE="mmproj-Qwen4-35B-A3B-Uncensored-BF16.gguf"
MTP_FILE="mtp-Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf"
MODEL_SIZE=36007915296
MMPROJ_SIZE=902822528
MTP_SIZE=1288913056

MODEL_DIR="$HOME/models/qwen4-35b-a3b"
LLAMA_DIR="$HOME/llamacpp"
LAUNCHERS_DIR="$HOME/.pi/agent/launchers"
SKIP_MODEL=0
SKIP_LLAMA=0
SKIP_LAUNCHER=0
USE_BREW=0
FORCE=0

usage() {
  cat <<'EOF'
Qwen4-35B-A3B macOS setup

Usage: setup-qwen4-macos.sh [options]

Options:
  --model-dir PATH       Where to store the GGUF files (default ~/models/qwen4-35b-a3b)
  --llama-dir PATH       Where llama-server lives/is installed (default ~/llamacpp)
  --launchers-dir PATH   Where to install the launcher (default ~/.pi/agent/launchers)
  --skip-model           Do not download the GGUF files
  --skip-llama           Do not download/check llama.cpp
  --skip-launcher        Do not install the launcher files
  --brew                 Install llama.cpp with Homebrew instead of downloading
  --force                Overwrite an existing launcher config (old launcher backed up)
  -h, --help             Show this help

Regenerate the macOS launcher from a newer Appello Harness checkout by running
this script again; environment variables still override the generated config.
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --model-dir)
      [ "$#" -ge 2 ] || { echo "Missing value for --model-dir" >&2; exit 2; }
      MODEL_DIR="$2"; shift 2 ;;
    --llama-dir)
      [ "$#" -ge 2 ] || { echo "Missing value for --llama-dir" >&2; exit 2; }
      LLAMA_DIR="$2"; shift 2 ;;
    --launchers-dir)
      [ "$#" -ge 2 ] || { echo "Missing value for --launchers-dir" >&2; exit 2; }
      LAUNCHERS_DIR="$2"; shift 2 ;;
    --skip-model) SKIP_MODEL=1; shift ;;
    --skip-llama) SKIP_LLAMA=1; shift ;;
    --skip-launcher) SKIP_LAUNCHER=1; shift ;;
    --brew) USE_BREW=1; shift ;;
    --force) FORCE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1 (try --help)" >&2; exit 2 ;;
  esac
done

if [ "$(uname -s)" != "Darwin" ]; then
  echo "setup-qwen4-macos.sh is for macOS. On Windows use setup-qwen4.ps1." >&2
  exit 1
fi
ARCH="$(uname -m)"
case "$ARCH" in
  arm64) ;;
  x86_64) echo "Intel Mac detected: the launcher will use CPU layers by default." ;;
  *) echo "Warning: untested macOS architecture: $ARCH (continuing)" ;;
esac

file_size() {
  stat -f%z "$1" 2>/dev/null || echo 0
}

download_model_file() {
  name="$1"
  expected="$2"
  dest="$MODEL_DIR/$name"
  if [ -f "$dest" ] && [ "$(file_size "$dest")" = "$expected" ]; then
    echo "OK  $name"
    return 0
  fi
  url="https://huggingface.co/$REPO_ID/resolve/main/$name?download=true"
  echo "Downloading $name ..."
  if [ -s "$dest" ]; then
    curl --fail --location --retry 5 --retry-delay 5 --continue-at - --output "$dest" "$url" || {
      echo "Download failed: $name" >&2
      return 1
    }
  else
    curl --fail --location --retry 5 --retry-delay 5 --output "$dest" "$url" || {
      echo "Download failed: $name" >&2
      return 1
    }
  fi
  have="$(file_size "$dest")"
  if [ "$have" != "$expected" ]; then
    echo "Size mismatch for $name: got $have bytes, expected $expected" >&2
    return 1
  fi
  echo "OK  $name"
}

install_llama() {
  if [ -x "$LLAMA_DIR/llama-server" ]; then
    echo "Using llama-server at $LLAMA_DIR/llama-server"
    return 0
  fi
  if command -v llama-server >/dev/null 2>&1; then
    echo "Using llama-server from PATH: $(command -v llama-server)"
    return 0
  fi
  if [ "$SKIP_LLAMA" = "1" ]; then
    echo "llama-server not found; install it before launching (e.g. brew install llama.cpp)."
    return 0
  fi
  if [ "$USE_BREW" = "1" ]; then
    if command -v brew >/dev/null 2>&1; then
      echo "Installing llama.cpp with Homebrew..."
      brew install llama.cpp
      return 0
    fi
    echo "Homebrew (brew) not found." >&2
    return 1
  fi
  if ! command -v curl >/dev/null 2>&1; then
    echo "curl not found; cannot download llama.cpp." >&2
    return 1
  fi
  echo "Looking up the latest macOS $ARCH llama.cpp build..."
  api_json="$(curl -fsSL 'https://api.github.com/repos/ggml-org/llama.cpp/releases/latest' 2>/dev/null || true)"
  if [ "$ARCH" = "arm64" ]; then arch_pat='macos[-_]arm64'; else arch_pat='macos[-_]x64'; fi
  url="$(printf '%s\n' "$api_json" | grep -o '"browser_download_url"[[:space:]]*:[[:space:]]*"[^"]*"' | sed 's/.*"\([^"]*\)".*/\1/' | grep -Ei "$arch_pat" | head -n 1 || true)"
  if [ -z "$url" ]; then
    echo "No macOS llama.cpp archive found for $ARCH in the latest release." >&2
    echo "Install it with: brew install llama.cpp" >&2
    echo "Then run setup again (it will use llama-server from PATH), or pass --brew." >&2
    return 1
  fi
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/appello-llama.XXXXXX")"
  echo "Downloading $url ..."
  if ! curl -fL --retry 5 --retry-delay 5 -o "$tmp/llama.zip" "$url"; then
    rm -rf "$tmp"; return 1
  fi
  if ! unzip -q -o "$tmp/llama.zip" -d "$tmp/extract"; then
    echo "Could not unzip the llama.cpp archive." >&2
    rm -rf "$tmp"; return 1
  fi
  bin="$(find "$tmp/extract" -type f -name llama-server 2>/dev/null | head -n 1)"
  if [ -z "$bin" ]; then
    echo "llama-server was not found inside the downloaded archive." >&2
    rm -rf "$tmp"; return 1
  fi
  srcdir="$(dirname "$bin")"
  mkdir -p "$LLAMA_DIR"
  cp -R "$srcdir"/. "$LLAMA_DIR"/
  chmod +x "$LLAMA_DIR/llama-server" 2>/dev/null || true
  rm -rf "$tmp"
  echo "Installed llama-server into $LLAMA_DIR"
}

if [ "$SKIP_MODEL" = "0" ]; then
  mkdir -p "$MODEL_DIR"
  avail_kb="$(df -Pk "$MODEL_DIR" | awk 'NR==2 {print $4}')"
  if [ "${avail_kb:-0}" -lt 41943040 ]; then
    echo "Warning: about 40 GB free space is recommended; $MODEL_DIR has less." >&2
  fi
  download_model_file "$MODEL_FILE" "$MODEL_SIZE"
  download_model_file "$MMPROJ_FILE" "$MMPROJ_SIZE"
  download_model_file "$MTP_FILE" "$MTP_SIZE"
fi

if [ "$SKIP_LLAMA" = "0" ]; then
  install_llama
fi

if [ "$SKIP_LAUNCHER" = "0" ]; then
  src_launcher="$SCRIPT_DIR/start-llamacpp-qwen4-macos.command"
  src_shim="$SCRIPT_DIR/shim.js"
  if [ ! -f "$src_launcher" ] || [ ! -f "$src_shim" ]; then
    echo "Missing start-llamacpp-qwen4-macos.command or shim.js beside this script." >&2
    exit 1
  fi
  mkdir -p "$LAUNCHERS_DIR"
  dst_launcher="$LAUNCHERS_DIR/start-llamacpp-qwen4-macos.command"
  dst_shim="$LAUNCHERS_DIR/shim.js"
  if [ -f "$dst_launcher" ] && [ "$FORCE" = "0" ] && ! cmp -s "$src_launcher" "$dst_launcher"; then
    cp "$dst_launcher" "$dst_launcher.bak"
  fi
  cp "$src_launcher" "$dst_launcher"
  chmod +x "$dst_launcher"
  cp "$src_shim" "$dst_shim"
  {
    echo "# Generated by setup-qwen4-macos.sh. Existing environment variables win."
    printf 'if [ -z "${MODELDIR:-}" ]; then MODELDIR=%q; fi\n' "$MODEL_DIR"
    printf 'if [ -z "${LLAMACPP:-}" ]; then LLAMACPP=%q; fi\n' "$LLAMA_DIR"
    printf 'if [ -z "${SHIMJS:-}" ]; then SHIMJS=%q; fi\n' "$dst_shim"
  } > "$LAUNCHERS_DIR/qwen4-macos.env"
  echo "Installed launcher: $dst_launcher"
fi

echo ""
echo "Qwen4 macOS setup complete."
echo "  model dir : $MODEL_DIR"
echo "  llama.cpp : $LLAMA_DIR"
if [ "$SKIP_LAUNCHER" = "0" ]; then
  echo "  launcher  : $LAUNCHERS_DIR/start-llamacpp-qwen4-macos.command"
  echo ""
  echo "Run the launcher by double-clicking it in Finder, or:"
  echo "  \"$LAUNCHERS_DIR/start-llamacpp-qwen4-macos.command\"          # vision + text"
  echo "  \"$LAUNCHERS_DIR/start-llamacpp-qwen4-macos.command\" text     # text only"
  echo "  \"$LAUNCHERS_DIR/start-llamacpp-qwen4-macos.command\" profile  # show settings"
fi
echo ""
echo "Then point pi / Appello Harness at the Ollama shim: http://127.0.0.1:11434"
echo "Note: the Windows Appello Harness installer/desktop app is not available on macOS;"
echo "the mac setup provides the local model scripts. Run pi + pi-remote manually on macOS."
