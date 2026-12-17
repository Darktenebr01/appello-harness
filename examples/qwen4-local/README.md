# Run Qwen4-35B-A3B-Uncensored locally with Appello Harness

This folder contains an example local setup for the
[OpenUncensored/Qwen4-35B-A3B-Uncensored-GGUF](https://huggingface.co/OpenUncensored/Qwen4-35B-A3B-Uncensored-GGUF)
model: a downloader, the adaptive `llama.cpp` launcher used with Appello Harness, and the
small Ollama shim that lets Appello discover the model.

## Quick start

From the repository root:

```powershell
powershell -ExecutionPolicy Bypass -File examples\qwen4-local\setup-qwen4.ps1
```

Or double-click `setup-qwen4.cmd`. The script downloads the three model files, verifies
their sizes, downloads a Windows x64 `llama.cpp` build if `llama-server.exe` is missing,
and copies the adaptive launcher, its GPU/VRAM profile helpers (`qwen4-profile.ps1`,
`qwen4-hardware.ps1`) and `shim.js` into
`%USERPROFILE%\.pi\agent\launchers`, where **Appello Harness → More → Local Launchers**
finds them.

After the download:

1. `llama.cpp` is ready in `%USERPROFILE%\llamacpp` (or use your own build with
   `-LlamaCppDir`, `LLAMACPP`, or `-SkipLlamaCpp`).
2. Open **More → Local Launchers** and tick **start-llamacpp-qwen4-tuned**.
3. Open **Settings → Models**. With the launcher running, the Ollama provider (port
   `11434`) lists `qwen4-35b-a3b-uncensored`. Pick it in the Model menu.

Options for `setup-qwen4.ps1`:

| Option | Meaning |
| --- | --- |
| `-ModelDir <path>` | Where to put the GGUF files. Default: `%USERPROFILE%\models\qwen4-35b-a3b`. |
| `-LlamaCppDir <path>` | Folder containing `llama-server.exe`. Default: `%USERPROFILE%\llamacpp`. The path is written into the installed launcher. |
| `-LlamaCppBackend <kind>` | llama.cpp build to fetch when `llama-server.exe` is missing: `auto` (default), `cuda12`, `cuda13`, `vulkan`, or `cpu`. `auto` picks CUDA 13.5 for RTX 50-series, CUDA 12.4 for other NVIDIA GPUs, Vulkan for AMD/Intel and CPU otherwise. |
| `-LlamaCppTag <tag>` | Pin a llama.cpp release tag (for example `b13360`). By default the newest release with Windows x64 assets is used. |
| `-SkipLlamaCpp` | Do not download or extract llama.cpp. |
| `-ForceLlamaCpp` | Re-download and extract llama.cpp even if `llama-server.exe` already exists. |
| `-LaunchersDir <path>` | Appello launchers folder. Default: `%USERPROFILE%\.pi\agent\launchers`. |
| `-UseCurl` | Ignore the Hugging Face CLI and download with `curl.exe` directly. |
| `-SkipDownload` | Only install the launcher and shim. |
| `-SkipLauncher` | Download the model but leave the launchers folder alone. |
| `-SkipSizeCheck` | Skip the free-space check before downloading. |
| `-NoProgress` | Suppress download progress output (used by the Appello installer wizard). |
| `-ReportProgress` | Stream direct-download progress lines with percentages (used by the Appello installer wizard). |
| `-Force` | Overwrite an existing custom launcher, helper script or `shim.js`. Appello's old TUNED launcher is migrated automatically with a `.bak` backup. |

## Download details

The three files are the ones in the Hugging Face repository:

| File | Size |
| --- | --- |
| `Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf` | 36,007,915,296 bytes (~33.5 GiB) |
| `mmproj-Qwen4-35B-A3B-Uncensored-BF16.gguf` | 902,822,528 bytes (~861 MiB) |
| `mtp-Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf` | 1,288,913,056 bytes (~1.2 GiB) |

Total download is about 38 GB. The script checks free disk space first, uses the
Hugging Face `hf` (or older `huggingface-cli`) downloader when it is on `PATH`, and falls
back to resumable `curl.exe` downloads otherwise. Re-running the script resumes partial
files. For the fastest transfers, install the Hugging Face CLI with parallel transfer
support:

```powershell
pip install -U "huggingface_hub[hf_transfer]"
```

## llama.cpp build selection

When `%USERPROFILE%\llamacpp\llama-server.exe` does not exist, `setup-qwen4.ps1` downloads
the latest `ggml-org/llama.cpp` Windows x64 release and extracts it into `-LlamaCppDir`.
`-LlamaCppBackend auto` (the default) reads the GPU name, VRAM and compute capability:
RTX 50-series (Blackwell) gets `cuda13` (CUDA 13.5); other NVIDIA cards (Pascal/Ampere/Ada)
get `cuda12` (CUDA 12.4); AMD/Intel get `vulkan`; otherwise it uses `cpu`. CUDA builds also
extract the matching CUDA runtime DLL archive. Pascal support is why CUDA 12.4 is kept for
older NVIDIA cards instead of always using the newer toolkit. Override with
`-LlamaCppBackend cuda13`, `vulkan`, or `cpu`, or pin a release with `-LlamaCppTag b13360`. An existing
`llama-server.exe` is reused unless `-ForceLlamaCpp` is passed; `-SkipLlamaCpp` leaves the
folder untouched. A CPU build can run the model but a 35B model is extremely slow on CPU.

The chosen GPU/backend is printed at the top of setup. The installer optional-download
checkbox uses this same auto selection, so a 5070 gets a CUDA 13.5 build and a 1080 Ti gets
CUDA 12.4 (or pass `-LlamaCppBackend vulkan` if the old Pascal driver prefers Vulkan).

## The launcher

`start-llamacpp-qwen4-tuned.cmd` starts `llama-server.exe` on `127.0.0.1:11435`, waits for
it to become healthy, then starts `shim.js` on `127.0.0.1:11434`. That port answers the
Ollama APIs Appello uses (`/api/tags`, `/api/show`, `/api/chat`, `/api/ps`) and forwards
everything else to the model server, so Appello's normal Ollama provider can discover and
use the model.

`qwen4-profile.ps1` runs at every launcher start and detects the GPU, VRAM, system RAM and
the llama.cpp backend files. Normal app updates and re-running setup migrate Appello's old
TUNED launcher to this adaptive one (the previous file is saved as `start-llamacpp-qwen4-tuned.cmd.bak`). The profile
keeps the tuned 24 GB NVIDIA configuration, and steps down for smaller cards:

| GPU/VRAM (approx.) | Context | `NCMOE` | Vision | MTP | Batch / ubatch |
| --- | --- | --- | --- | --- | --- |
| 22 GB+ (e.g. RTX 3090) | 65536 | 8 | on | on (if MTP file exists) | 2048 / 512 |
| 16-21.9 GB | 32768 | computed (about 23 at 16 GB) | on | off | 1024 / 256 |
| 12-15.9 GB (e.g. RTX 5070) | 16384 | computed (about 30 at 12 GB) | on | off | 1024 / 256 |
| 8-11.9 GB (e.g. GTX 1080 Ti) | 8192 | computed (about 32 at 11 GB) | off | off | 512 / 128 |
| under 6 GB or no usable GPU | 4096 | 0 (`GPULAYERS=0`, CPU) | off | off | 256 / 128 |

The values in the table are starting points; the profile computes `NCMOE` from VRAM, reserves
less context and disables MTP/vision on constrained cards, and warns (in its summary) when
system RAM is below the rough requirement. A 5070 or 1080 Ti cannot match a 3090 on the same
33.5 GiB model: the extra CPU MoE layers and smaller context are what keep it working without
an OOM. Any variable already set in the environment wins over the profile.

The 24 GB profile (also the static fallback) is:

| Setting | Default | Notes |
| --- | --- | --- |
| `PORT` | `11434` | Public Ollama/shim port; llama-server uses `PORT + 1`. |
| `CTX` | `65536` | Context window. |
| `NCMOE` | `8` | Layers kept off the GPU. Tuned for a 24 GB card; `NCMOE=0` may spill or OOM. `NCMOE=6` is faster if it fits. |
| `GPULAYERS` | `99` | Layers passed to `--n-gpu-layers`; the profile sets `0` for CPU fallback. |
| `KV` | `q8_0` | KV cache type; `f16` costs more VRAM. |
| `DRAFTS` | `1` | MTP draft count. |
| `SPEC` | `1` | MTP speculative decoding using the `mtp-*.gguf` head. |
| `VISION` | `1` | Load the `mmproj` file; `start-llamacpp-qwen4-tuned.cmd text` turns it off. |
| `REASON` | `0` | `0` leaves reasoning at the model default (high); set e.g. `6000` for a hard budget. |
| `BATCH` / `UBATCH` | `2048` / `512` | Prefill batch sizes. |
| `SHIM` | `1` | Run the Ollama shim; set `SHIM=0` to use llama-server's `/v1` endpoint directly. |

Defaults for paths are:

```text
LLAMACPP = %USERPROFILE%\llamacpp
MODELDIR = %USERPROFILE%\models\qwen4-35b-a3b
SHIMJS   = folder containing the .cmd \ shim.js
LOG      = %TEMP%\appello-llama-server-qwen4-tuned.log
```

Set environment variables before launching to override them, for example:

```cmd
set "LLAMACPP=F:\llm\llamacpp"
set "MODELDIR=F:\llm\models\qwen4-35b-a3b"
set "NCMOE=6"
start-llamacpp-qwen4-tuned.cmd
```

The launcher accepts `text`, `vision`, `profile`, and `help` as its first argument.
`profile` prints the detected settings without starting the model (useful when checking a
new GPU or a custom `NCMOE`). The latest computed profile is also written to
`%LOCALAPPDATA%\AppelloHarness\qwen4-profile.json`. Set `APPELLO_QWEN4_NO_DETECT=1` to skip
the adaptive step. If another Ollama process is using port `11434`, stop it or set `PORT`
before launching.

## Context safety with local models

Qwen4 can tokenize dense command output (Windows registry dumps, long paths, packed JSON) at close
to one token per character. A single 50 KB tool result can therefore consume almost an entire
64K context even though pi's character-based compaction estimate thinks it is only ~12K. When that
result is the recent tail, compaction keeps it and the session reaches ~97% context; the next
response is truncated and `/compact` may report `Nothing to compact (session too small)`.

Appello Harness ships `product/extensions/context-guard.ts` to prevent that:

- oversized tool results are capped before they are saved (default 8,000 chars for shell/search
  output, 24,000 for file reads, 12,000 for other tools) with a visible truncation notice;
- any oversized result already in a session is trimmed on the next request, so existing chats recover;
- if previous usage is still over the model's input budget, all active tool results use a tighter
  emergency cap for that request and the output budget is restored if stale usage would clamp it to
  one token.

Keep `maxTokens` at **16,384** for a Qwen4 model on a 65,536-token context (the local-models default).
A 32,000-token `maxTokens` leaves only about 33,000 tokens for input plus the system prompt and tools.
The `/context-guard` command shows the active caps and current context usage.

Long chats also use the `session-memory` extension: older turns leave the live request and a compact
hybrid memory card is kept in context, while the full transcript remains in pi's session file and
the memory file under `~/.pi/agent/session-memory`. New chats in the same workspace load that memory
and show a **Session memory** bar with an on/off toggle. The `pi-vcc` compaction override ships off
when this feature is used so only one history-trimming system is in charge.

## macOS (Apple Silicon Metal / Intel CPU fallback)

The Windows installer and desktop shell are Windows-only, but the local model setup is
also available as a shell script and Finder-double-clickable launcher:

```bash
bash examples/qwen4-local/setup-qwen4-macos.sh
```

The macOS setup:

- downloads the same three GGUF files with resumable `curl` downloads (about 38 GB, free
  space checked),
- uses an existing `llama-server` (Homebrew's `llama.cpp` or a custom build in
  `~/llamacpp`), or downloads the latest macOS `llama.cpp` build for the current
  architecture (`--brew` installs via Homebrew instead),
- installs `start-llamacpp-qwen4-macos.command`, `shim.js` and the `qwen4-macos.env` path
  defaults into `~/.pi/agent/launchers`.

Run it in Finder or from Terminal:

```bash
~/.pi/agent/launchers/start-llamacpp-qwen4-macos.command          # vision + text
~/.pi/agent/launchers/start-llamacpp-qwen4-macos.command text     # text only
~/.pi/agent/launchers/start-llamacpp-qwen4-macos.command profile  # show detected profile
```

On Apple Silicon the launcher uses llama.cpp's Metal backend (`GPULAYERS=99`) and picks
context/batch defaults from unified memory (`64 GB+` → 64K context, `48 GB+` → 32K,
`32 GB+` → 16K, lower → 8K with a warning). The Qwen4 Q4_K_M model is about 33.5 GiB, so
40 GB+ unified memory is recommended. Intel Macs default to CPU layers (`GPULAYERS=0`).
`VISION=1` loads the mmproj projector when present; MTP speculative decoding is off by
default on macOS (`SPEC=0`) and can be enabled with `SPEC=1`. Override any setting via
environment variables: `MODELDIR`, `LLAMACPP`, `CTX`, `GPULAYERS`, `BATCH`, `UBATCH`,
`VISION`, `SHIM`, `PORT`, `LOG`.

The Ollama shim listens on `127.0.0.1:11434` and forwards to llama-server on `11435`, so
point pi (`OLLAMA_HOST=http://127.0.0.1:11434`) at it. Run pi and the pi-remote web UI
manually on macOS; the Windows setup executable and native desktop shell do not apply.

## Files

| File | Purpose |
| --- | --- |
| `setup-qwen4.ps1` | Downloads the model, picks a GPU-compatible llama.cpp backend and installs the adaptive launcher. |
| `setup-qwen4.cmd` | Double-click wrapper for `setup-qwen4.ps1`. |
| `start-llamacpp-qwen4-tuned.cmd` | Adaptive llama.cpp + shim launcher (same filename used by existing Local Launchers cards). |
| `qwen4-profile.ps1` | Runs at launch, detects GPU/VRAM and emits the default settings; supports `profile`/JSON. |
| `qwen4-hardware.ps1` | Shared GPU/VRAM/RAM detection via `nvidia-smi`, registry and WMI. |
| `setup-qwen4-macos.sh` | macOS setup: resumable GGUF downloads, macOS llama.cpp lookup/install and launcher installation. |
| `start-llamacpp-qwen4-macos.command` | macOS Metal/CPU launcher with unified-memory profile, text/vision modes and the Ollama shim. |
| `shim.js` | Ollama-compatible API shim in front of llama-server. |

Model license and usage terms come from the Hugging Face repository and the upstream
Qwen4 release. This folder only contains local launcher glue.
