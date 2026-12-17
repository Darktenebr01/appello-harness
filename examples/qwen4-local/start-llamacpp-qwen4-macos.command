#!/bin/bash
# Appello Harness -- Qwen4-35B-A3B macOS launcher
#
# Apple Silicon uses llama.cpp's Metal backend with unified memory. Intel Macs
# fall back to CPU layers unless GPULAYERS is overridden. The launcher starts
# llama-server on PORT+1 and (by default) the Node Ollama shim on PORT.
#
# Usage:
#   start-llamacpp-qwen4-macos.command            vision on when mmproj exists
#   start-llamacpp-qwen4-macos.command text       text only
#   start-llamacpp-qwen4-macos.command vision     force vision
#   start-llamacpp-qwen4-macos.command profile    print chosen settings
#   start-llamacpp-qwen4-macos.command help       show usage
set -u

SELF_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -f "$SELF_DIR/qwen4-macos.env" ]; then
  # Generated defaults only fill variables that are not already set, so
  # environment overrides win.
  . "$SELF_DIR/qwen4-macos.env"
fi

ARG_VISION=""
PROFILE_ONLY=0
case "${1:-}" in
  text) ARG_VISION=0 ;;
  vision) ARG_VISION=1 ;;
  profile) PROFILE_ONLY=1 ;;
  help|-h|--help)
    cat <<'EOF'
Qwen4-35B-A3B macOS launcher

Usage:
  start-llamacpp-qwen4-macos.command            vision on when mmproj exists
  start-llamacpp-qwen4-macos.command text       text only
  start-llamacpp-qwen4-macos.command vision     force vision
  start-llamacpp-qwen4-macos.command profile    print chosen settings
  start-llamacpp-qwen4-macos.command help       show usage

Paths (environment overrides win):
  MODELDIR   default ~/models/qwen4-35b-a3b
  LLAMACPP   default ~/llamacpp (directory with llama-server, or binary path)
  SHIMJS     default shim.js beside this launcher

Tuning overrides: PORT CTX GPULAYERS NCMOE KV BATCH UBATCH VISION SPEC
DRAFTS SHIM LOG THREADS REASON FLASH IMGMIN IMGMAX LOADMODE FIT
EOF
    exit 0 ;;
  "") ;;
  *) echo "Unknown argument: $1 (try: start-llamacpp-qwen4-macos.command help)" >&2; exit 2 ;;
esac

: "${MODELDIR:=$HOME/models/qwen4-35b-a3b}"
: "${LLAMACPP:=$HOME/llamacpp}"
: "${SHIMJS:=$SELF_DIR/shim.js}"

ARCH="$(uname -m)"
MEM_BYTES="$(sysctl -n hw.memsize 2>/dev/null || echo 0)"
MEM_GB=$((MEM_BYTES / 1073741824))
LOW_RAM=0

if [ "$ARCH" = "arm64" ]; then
  # Apple Silicon: Metal is the backend. The model file is ~33.5 GiB, so
  # unified memory determines the safe context/batch starting points.
  GPU_LAYERS_DEFAULT=99
  if [ "$MEM_GB" -ge 64 ]; then
    CTX_DEFAULT=65536; BATCH_DEFAULT=2048; UBATCH_DEFAULT=512
  elif [ "$MEM_GB" -ge 48 ]; then
    CTX_DEFAULT=32768; BATCH_DEFAULT=1024; UBATCH_DEFAULT=256
  elif [ "$MEM_GB" -ge 32 ]; then
    CTX_DEFAULT=16384; BATCH_DEFAULT=1024; UBATCH_DEFAULT=256
  else
    CTX_DEFAULT=8192; BATCH_DEFAULT=512; UBATCH_DEFAULT=128
    LOW_RAM=1
  fi
  if [ "$MEM_GB" -lt 40 ]; then LOW_RAM=1; fi
  PROFILE_NOTE="Apple Silicon Metal (${MEM_GB} GB unified memory)"
else
  # Intel Macs are CPU-only by default; a Metal-capable build can still be
  # used by setting GPULAYERS=99 explicitly.
  GPU_LAYERS_DEFAULT=0
  CTX_DEFAULT=8192; BATCH_DEFAULT=512; UBATCH_DEFAULT=128
  PROFILE_NOTE="Intel/CPU fallback (${MEM_GB} GB RAM)"
fi

: "${PORT:=11434}"
: "${CTX:=$CTX_DEFAULT}"
: "${NCMOE:=0}"
: "${GPULAYERS:=$GPU_LAYERS_DEFAULT}"
: "${KV:=q8_0}"
: "${DRAFTS:=1}"
: "${SPEC:=0}"
: "${VISION:=1}"
: "${BATCH:=$BATCH_DEFAULT}"
: "${UBATCH:=$UBATCH_DEFAULT}"
: "${SHIM:=1}"
: "${CRAM:=1024}"
: "${NPRE:=32000}"
: "${REASON:=0}"
: "${THREADS:=0}"
: "${LOADMODE:=lazy}"
: "${FIT:=0}"
: "${IMGMIN:=1024}"
: "${IMGMAX:=1024}"
: "${FLASH:=on}"
: "${LOG:=${TMPDIR:-/tmp}/appello-llama-server-qwen4-macos.log}"

if [ -n "$ARG_VISION" ]; then VISION="$ARG_VISION"; fi

if [ "$PROFILE_ONLY" = "1" ]; then
  echo "Qwen4 macOS adaptive profile"
  echo "  hardware: $PROFILE_NOTE"
  if [ "$LOW_RAM" = "1" ]; then
    echo "  warning : the Qwen4 Q4_K_M file is about 33.5 GiB; 40 GB+ unified memory is recommended"
  fi
  echo "  CTX=$CTX  GPULAYERS=$GPULAYERS  NCMOE=$NCMOE  VISION=$VISION  SPEC=$SPEC  BATCH=$BATCH  UBATCH=$UBATCH"
  echo "  MODELDIR=$MODELDIR"
  exit 0
fi

MODEL="$MODELDIR/Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf"
MMPROJ="$MODELDIR/mmproj-Qwen4-35B-A3B-Uncensored-BF16.gguf"
MTPFILE="$MODELDIR/mtp-Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf"
INTERNAL=$((PORT + 1))

# Resolve llama-server: directory containing it, direct binary path, or PATH.
LLAMA_SERVER=""
if [ -d "$LLAMACPP" ]; then
  if [ -x "$LLAMACPP/llama-server" ]; then
    LLAMA_SERVER="$LLAMACPP/llama-server"
  else
    LLAMA_SERVER="$(find "$LLAMACPP" -type f -name llama-server 2>/dev/null | head -n 1)"
  fi
elif [ -x "$LLAMACPP" ]; then
  LLAMA_SERVER="$LLAMACPP"
fi
if [ -z "$LLAMA_SERVER" ] || [ ! -x "$LLAMA_SERVER" ]; then
  if command -v llama-server >/dev/null 2>&1; then
    LLAMA_SERVER="$(command -v llama-server)"
  else
    echo "llama-server not found." >&2
    echo "Run examples/qwen4-local/setup-qwen4-macos.sh, install with 'brew install llama.cpp'," >&2
    echo "or set LLAMACPP to the llama.cpp folder (or the llama-server binary path)." >&2
    exit 3
  fi
fi

if [ ! -f "$MODEL" ]; then
  echo "Model not found: $MODEL" >&2
  echo "Run examples/qwen4-local/setup-qwen4-macos.sh or set MODELDIR." >&2
  exit 4
fi
if [ "$VISION" = "1" ] && [ ! -f "$MMPROJ" ]; then
  echo "mmproj not found: $MMPROJ" >&2
  echo "Use 'text' to run text-only, or run setup-qwen4-macos.sh to download the vision projector." >&2
  exit 8
fi
if [ "$SPEC" = "1" ] && [ ! -f "$MTPFILE" ]; then
  echo "MTP head not found: $MTPFILE" >&2
  exit 7
fi
if [ "$SHIM" = "1" ]; then
  if ! command -v node >/dev/null 2>&1; then
    echo "Node.js not found on PATH -- the shim on $PORT needs it." >&2
    echo "Install Node.js 22.19+, or launch with SHIM=0 and point the client at http://127.0.0.1:$INTERNAL/v1." >&2
    exit 9
  fi
  if [ ! -f "$SHIMJS" ]; then
    echo "Shim not found: $SHIMJS" >&2
    echo "Copy shim.js beside this launcher or set SHIMJS." >&2
    exit 6
  fi
fi

port_busy() {
  if command -v lsof >/dev/null 2>&1; then
    lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1
  else
    return 1
  fi
}
if port_busy "$PORT"; then
  echo "Port $PORT is already in use (Ollama or another server?). Stop it and run this again." >&2
  exit 2
fi
if port_busy "$INTERNAL"; then
  echo "Port $INTERNAL (llama-server) is already in use. Stop the old server and run this again." >&2
  exit 2
fi

ARGS=(--model "$MODEL" --alias qwen4-35b-a3b-uncensored --host 127.0.0.1 --port "$INTERNAL"
  --ctx-size "$CTX" --parallel 1 --no-context-shift --n-gpu-layers "$GPULAYERS"
  --batch-size "$BATCH" --ubatch-size "$UBATCH" --flash-attn "$FLASH"
  --cache-type-k "$KV" --cache-type-v "$KV" --jinja --reasoning-format auto
  --keep -1 --cache-ram "$CRAM" --ctx-checkpoints 0 --predict "$NPRE"
  --temp 1.0 --top-k 20 --top-p 0.95 --min-p 0.0 --presence-penalty 0.0)
if [ "$NCMOE" -gt 0 ] 2>/dev/null; then ARGS+=(--n-cpu-moe "$NCMOE"); fi
if [ "$REASON" -gt 0 ] 2>/dev/null; then ARGS+=(--reasoning-budget "$REASON"); fi
if [ "$SPEC" = "1" ]; then ARGS+=(--spec-type draft-mtp -md "$MTPFILE" --spec-draft-n-max "$DRAFTS"); fi
if [ "$VISION" = "1" ]; then ARGS+=(--mmproj "$MMPROJ" --image-min-tokens "$IMGMIN" --image-max-tokens "$IMGMAX"); fi
if [ "$THREADS" -gt 0 ] 2>/dev/null; then ARGS+=(--threads "$THREADS"); fi
if [ "$NCMOE" -gt 0 ] 2>/dev/null && [ "$LOADMODE" = "lazy" ]; then ARGS+=(--lazy-mode on); fi
if [ "$FIT" = "1" ]; then ARGS+=(--fit off); fi

mkdir -p "$(dirname "$LOG")" 2>/dev/null || true
echo "Starting Qwen4-35B-A3B [macOS launcher]"
echo "  profile : $PROFILE_NOTE"
if [ "$VISION" = "1" ]; then echo "  mode    : vision + text"; else echo "  mode    : text only"; fi
echo "  model   : $MODEL"
echo "  llama   : $LLAMA_SERVER"
echo "  context : $CTX  gpu-layers $GPULAYERS  n-cpu-moe $NCMOE  KV $KV  MTP $SPEC"
if [ "$SHIM" = "1" ]; then
  echo "  public  : http://127.0.0.1:$PORT/   (Ollama /api + OpenAI /v1 via shim)"
  echo "  internal: http://127.0.0.1:$INTERNAL/  (llama-server)"
else
  echo "  public  : http://127.0.0.1:$INTERNAL/  (llama-server direct, /v1 only)"
fi
echo "  log     : $LOG"
if [ "$LOW_RAM" = "1" ]; then
  echo "  warning : limited memory for a 33.5 GiB model; expect swapping or load failure. Set CTX lower or use a bigger Mac."
fi

cleanup() {
  if [ -n "${SHIM_PID:-}" ]; then kill "$SHIM_PID" 2>/dev/null || true; fi
  if [ -n "${LLAMA_PID:-}" ]; then kill "$LLAMA_PID" 2>/dev/null || true; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

"$LLAMA_SERVER" "${ARGS[@]}" --log-file "$LOG" &
LLAMA_PID=$!
echo "Waiting for llama-server to become ready..."
tries=0
while [ "$tries" -lt 180 ]; do
  if ! kill -0 "$LLAMA_PID" 2>/dev/null; then
    echo "llama-server exited during startup. Last log lines:" >&2
    tail -n 30 "$LOG" 2>/dev/null || true
    exit 5
  fi
  if curl -fsS "http://127.0.0.1:$INTERNAL/health" >/dev/null 2>&1; then break; fi
  sleep 1
  tries=$((tries + 1))
done
if [ "$tries" -ge 180 ]; then
  echo "llama-server did not become ready in time; see $LOG" >&2
  exit 5
fi

if [ "$SHIM" = "1" ]; then
  SHIM_PORT="$PORT" LLAMA_PORT="$INTERNAL" node "$SHIMJS" &
  SHIM_PID=$!
  sleep 1
fi

echo "Ready. Press Ctrl+C to stop."
wait "$LLAMA_PID"
