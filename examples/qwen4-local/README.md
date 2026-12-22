# Run Swift-Qwen4-35B-A3B LiberShift locally with Appello Harness

This folder contains the ready-made local setup for
[Swift-Qwen4-35B-A3B LiberShift](https://huggingface.co/akumaburn/Swift-Qwen4-35B-A3B-LiberShift-MACaQ-GGUF)
(upstream model: [ukisai/Swift-Qwen4-35B-A3B](https://huggingface.co/ukisai/Swift-Qwen4-35B-A3B)):
a two-file downloader, a CUDA-first `llama.cpp` installer, the 256K MTP Vision router
launcher used with Appello Harness, and the small Ollama shim used by the legacy launcher.

## Quick start

From the repository root:

```powershell
powershell -ExecutionPolicy Bypass -File examples\qwen4-local\setup-qwen4.ps1
```

Or double-click `setup-qwen4.cmd`. The script downloads the two model files, verifies their
sizes, downloads the latest Windows x64 `llama.cpp` CUDA build if `llama-server.exe` is missing,
and copies `start-llamacpp-qwen4-256k-mtp.cmd`, `qwen4-256k-mtp.ini` and `shim.js` into
`%USERPROFILE%\.pi\agent\launchers`, where **Appello Harness → More → Local Launchers** finds
them.

After the download:

1. `llama.cpp` is ready in `%USERPROFILE%\llamacpp` with `llama-server.exe`, `ggml-cuda.dll` and
   the CUDA runtime DLLs (or use your own build with `-LlamaCppDir`, `LLAMACPP`, or
   `-SkipLlamaCpp`).
2. Open **More → Local Launchers** and tick **start-llamacpp-qwen4-256k-mtp**. A console window
   titled **Qwen4 256K MTP Vision** starts `llama-server.exe` in router mode with the preset on
   `http://127.0.0.1:35598`.
3. Point pi's llama.cpp provider at `http://127.0.0.1:35598` with `/login llama.cpp` (or set
   `LLAMA_BASE_URL=http://127.0.0.1:35598`). Pick `Swift-Qwen4-35B-A3B-256K-MTP-Vision` from the
   Model menu. Pi 1.11.0 (bundled with Appello Harness 1.9.9) has the built-in llama.cpp router
   provider and reads the model's capabilities from the router. If you want to pin thinking
   levels, add a `llama.cpp` → `modelOverrides` entry for the alias in `models.json` (for example
   `reasoning: true` with a `thinkingLevelMap` of `{ "high": "high", "xhigh": "xhigh" }`).

Options for `setup-qwen4.ps1`:

| Option | Meaning |
| --- | --- |
| `-ModelDir <path>` | Where to put the GGUF files. Default: `%USERPROFILE%\models\qwen4-35b-a3b`. |
| `-LlamaCppDir <path>` | Folder containing `llama-server.exe`. Default: `%USERPROFILE%\llamacpp`. The path is written into the installed launcher. |
| `-LlamaCppBackend <kind>` | llama.cpp build to fetch when `llama-server.exe` is missing: `cuda-13.5` (default; aliases `cuda`, `cuda13`), `auto`, `cuda12`, `vulkan`, or `cpu`. `auto` picks CUDA 13.5 for RTX 50-series, CUDA 12.4 for other NVIDIA GPUs, Vulkan for AMD/Intel and CPU otherwise. |
| `-LlamaCppTag <tag>` | Pin a llama.cpp release tag (for example `b13633`). By default the newest release with Windows x64 assets is used. |
| `-SkipLlamaCpp` | Do not download or extract llama.cpp. |
| `-ForceLlamaCpp` | Re-download and extract llama.cpp even if `llama-server.exe` already exists. |
| `-LaunchersDir <path>` | Appello launchers folder. Default: `%USERPROFILE%\.pi\agent\launchers`. |
| `-UseCurl` | Ignore the Hugging Face CLI and download with `curl.exe` directly. |
| `-SkipDownload` | Only install the launcher and preset; do not download the model. |
| `-SkipLauncher` | Download the model but leave the launchers folder alone. |
| `-SkipSizeCheck` | Skip the free-space check before downloading. |
| `-NoProgress` | Suppress download progress output (used by the Appello installer wizard). |
| `-ReportProgress` | Stream direct-download progress lines with percentages (used by the Appello installer wizard). |
| `-Force` | Overwrite an existing custom launcher, preset or `shim.js`. A changed Appello launcher/preset is backed up as `.bak` even without `-Force`. |

## Download details

The two files are the ones in the Hugging Face repository:

| File | Size | Purpose |
| --- | --- | --- |
| `Swift-Qwen4-35B-A3B-LiberShift-MACaQ-R-Q3_K_M.gguf` | 29,472,646,432 bytes (~27.4 GiB) | Q3_K_M quantized model; MTP drafting is built in |
| `mmproj-Swift-Qwen4-35B-A3B-LiberShift-F16.gguf` | 899,283,584 bytes (~858 MiB) | F16 vision projector |

Total download is about 30.4 GB. There is no separate MTP file in this release. The script
checks free disk space first, uses the Hugging Face `hf` (or older `huggingface-cli`) downloader
when it is on `PATH`, and falls back to resumable `curl.exe` downloads otherwise. Re-running the
script resumes partial files. For the fastest transfers, install the Hugging Face CLI with
parallel transfer support:

```powershell
pip install -U "huggingface_hub[hf_transfer]"
```

## llama.cpp build selection

When `%USERPROFILE%\llamacpp\llama-server.exe` does not exist, `setup-qwen4.ps1` downloads
the latest `ggml-org/llama.cpp` Windows x64 release and extracts it into `-LlamaCppDir`.
`-LlamaCppBackend` defaults to `cuda-13.5`. With `-LlamaCppBackend auto` the script reads the
GPU name, VRAM and compute capability: RTX 50-series (Blackwell) gets CUDA 13.5; other NVIDIA
cards (Pascal/Ampere/Ada) get CUDA 12.4; AMD/Intel get Vulkan; otherwise it uses CPU. CUDA builds
also extract the matching CUDA runtime DLL archive (`cudart64_*.dll`, cuBLAS). Pascal support is
why CUDA 12.4 is kept for older NVIDIA cards in auto mode instead of always using the newer
toolkit. Override with `-LlamaCppBackend cuda12`, `vulkan`, or `cpu`, or pin a release with
`-LlamaCppTag b13633`.

An existing `llama-server.exe` is reused unless `-ForceLlamaCpp` is passed; `-SkipLlamaCpp`
leaves the folder untouched. When a CUDA backend is selected and the existing folder is not a
CUDA build (missing `ggml-cuda.dll` or `cudart64_*.dll`, for example an old Vulkan or CPU
folder), setup replaces it with the CUDA build and verifies the files. A CPU build can run the
model but a 35B model is extremely slow on CPU; the launcher refuses to start when
`ggml-cuda.dll` or the CUDA runtime DLLs are missing.

The chosen GPU/backend is printed at the top of setup. The installer optional-download
checkboxes use this same logic, so by default a CUDA 13.5 build is installed.

## The launcher and preset

`start-llamacpp-qwen4-256k-mtp.cmd` starts `llama-server.exe` in router mode (no `-m`) with
`--models-preset qwen4-256k-mtp.ini --host 127.0.0.1 --port 35598`. Router mode lets pi's
built-in llama.cpp provider discover the model from `GET /v1/models`. The window is titled
**Qwen4 256K MTP Vision** and is kept alive with `start "Qwen4 256K MTP Vision" /wait`, so
stopping the Local Launchers job closes the server tree. Before starting, the launcher stops an
older `llama-server.exe` listening on the port; if another program owns the port it exits.

`qwen4-256k-mtp.ini` is written with the chosen model paths and contains:

```ini
version = 1

[Swift-Qwen4-35B-A3B-256K-MTP-Vision]
model = <model dir>/Swift-Qwen4-35B-A3B-LiberShift-MACaQ-R-Q3_K_M.gguf
mmproj = <model dir>/mmproj-Swift-Qwen4-35B-A3B-LiberShift-F16.gguf
c = 262144
np = 1
ngl = 99
fa = on
cache-type-k = q8_0
cache-type-v = q8_0
spec-type = draft-mtp
spec-draft-n-max = 2
spec-draft-type-k = q8_0
spec-draft-type-v = q8_0
mmproj-offload = false
load-on-startup = true
```

| Setting | Value | Notes |
| --- | --- | --- |
| Model alias | `Swift-Qwen4-35B-A3B-256K-MTP-Vision` | Section name and model id returned by `/v1/models`. |
| `c` | `262144` | 256K context. Lower it if the card runs out of memory. |
| `np` | `1` | One parallel slot. |
| `ngl` | `99` | Offload all layers to the GPU. |
| `fa` | `on` | Flash attention. |
| `cache-type-k` / `cache-type-v` | `q8_0` | Quantized KV cache. |
| `spec-type` | `draft-mtp` | Built-in MTP speculative decoding. |
| `spec-draft-n-max` | `2` | Maximum draft tokens. |
| `spec-draft-type-k` / `spec-draft-type-v` | `q8_0` | Draft KV cache type. |
| `mmproj-offload` | `false` | Keep the vision projector off the GPU. |
| `load-on-startup` | `true` | Load the model when the router starts. |

Defaults for paths are:

```text
LLAMACPP = %USERPROFILE%\llamacpp
MODELDIR = %USERPROFILE%\models\qwen4-35b-a3b
PORT     = 35598
PRESET   = qwen4-256k-mtp.ini beside the launcher
```

Set environment variables before launching to override them, for example:

```cmd
set "LLAMACPP=F:\llm\llamacpp"
set "MODELDIR=F:\llm\models\qwen4-35b-a3b"
set "PORT=35598"
start-llamacpp-qwen4-256k-mtp.cmd
```

Check the endpoint with `curl http://127.0.0.1:35598/v1/models`; it should list
`Swift-Qwen4-35B-A3B-256K-MTP-Vision`. In pi use `/login llama.cpp` with the router URL
`http://127.0.0.1:35598` (or set `LLAMA_BASE_URL=http://127.0.0.1:35598`), then choose the model
from `/model` or the Appello Model menu.

## Legacy adaptive launcher

`start-llamacpp-qwen4-tuned.cmd`, `qwen4-profile.ps1` and `qwen4-hardware.ps1` remain in this
folder for the previous three-file `OpenUncensored/Qwen4-35B-A3B-Uncensored-GGUF` setup and
smaller GPUs. The current `setup-qwen4.ps1` installs the new 256K MTP Vision launcher and no
longer copies these files. The legacy launcher starts `llama-server.exe` on `127.0.0.1:11435`,
starts `shim.js` on `127.0.0.1:11434` (Ollama API), detects the GPU on every start and steps
down through 24 GB, 16 GB, 12 GB, 8 GB and CPU profiles. It can be run directly if you still have
those three model files; set `LLAMACPP` and `MODELDIR` to their locations. `start-llamacpp-qwen4-tuned.cmd profile`
prints the chosen profile without starting the model. If another Ollama process uses port
`11434`, stop it or set `PORT` before launching.

## macOS (Apple Silicon Metal / Intel CPU fallback)

The Windows installer and desktop shell are Windows-only, but the local model setup is also
available as a shell script and Finder-double-clickable launcher:

```bash
bash examples/qwen4-local/setup-qwen4-macos.sh
```

The macOS setup:

- downloads the same two Swift-Qwen4 GGUF files with resumable `curl` downloads (about 30.4 GB,
  free space checked),
- uses an existing `llama-server` (Homebrew's `llama.cpp` or a custom build in `~/llamacpp`), or
  downloads the latest macOS `llama.cpp` build for the current architecture (`--brew` installs
  via Homebrew instead), or uses `llama-server` from `PATH`,
- installs `start-llamacpp-qwen4-macos.command`, `shim.js` and the `qwen4-macos.env` path
  defaults into `~/.pi/agent/launchers`.

Run it in Finder or from Terminal:

```bash
~/.pi/agent/launchers/start-llamacpp-qwen4-macos.command          # vision + text
~/.pi/agent/launchers/start-llamacpp-qwen4-macos.command text     # text only
~/.pi/agent/launchers/start-llamacpp-qwen4-macos.command profile  # show detected profile
```

On Apple Silicon the launcher uses llama.cpp's Metal backend (`GPULAYERS=99`) and picks
context/batch defaults from unified memory (`64 GB+` → 64K context, `48 GB+` → 32K, `32 GB+` →
16K, lower → 8K with a warning). The Q3_K_M model is about 29.5 GB, so 40 GB+ unified memory is
recommended. Intel Macs default to CPU layers (`GPULAYERS=0`). `VISION=1` loads the mmproj
projector; MTP speculative decoding is on by default (`SPEC=1`) using the model's built-in MTP
head. Override any setting via environment variables: `MODELDIR`, `LLAMACPP`, `CTX`, `GPULAYERS`,
`BATCH`, `UBATCH`, `VISION`, `SHIM`, `PORT`, `LOG`.

The launcher starts llama-server on `PORT+1` (default `35599`) and the Ollama shim on `PORT`
(default `35598`), advertising the same `Swift-Qwen4-35B-A3B-256K-MTP-Vision` alias. Run pi and
the pi-remote web UI manually on macOS; the Windows setup executable and native desktop shell do
not apply.

## Context safety with local models

Qwen4 can tokenize dense command output (Windows registry dumps, long paths, packed JSON) at close
to one token per character. A single 50 KB tool result can therefore consume a large share of the
context even though pi's character-based compaction estimate thinks it is much smaller. Appello
Harness ships `product/extensions/context-guard.ts` to prevent that:

- oversized tool results are capped before they are saved (default 8,000 chars for shell/search
  output, 24,000 for file reads, 12,000 for other tools) with a visible truncation notice;
- any oversized result already in a session is trimmed on the next request, so existing chats recover;
- if previous usage is still over the model's input budget, all active tool results use a tighter
  emergency cap for that request and the output budget is restored if stale usage would clamp it to
  one token.

Keep `maxTokens` at **16,384** (the local-models default) unless you need longer answers. The
`/context-guard` command shows the active caps and current context usage.

Long chats also use the `session-memory` extension: older turns leave the live request and a compact
hybrid memory card is kept in context, while the full transcript remains in pi's session file and
the memory file under `~/.pi/agent/session-memory`. New chats in the same workspace load that memory
and show a **Session memory** bar with an on/off toggle.

## Files

| File | Purpose |
| --- | --- |
| `setup-qwen4.ps1` | Downloads the two model files, installs the CUDA llama.cpp build and copies the 256K MTP Vision launcher/preset. |
| `setup-qwen4.cmd` | Double-click wrapper for `setup-qwen4.ps1`. |
| `start-llamacpp-qwen4-256k-mtp.cmd` | Router-mode llama.cpp launcher on port 35598 with a named window and `/wait`. |
| `qwen4-256k-mtp.ini` | llama.cpp router preset template (paths filled in by setup). |
| `setup-qwen4-macos.sh` | macOS setup: resumable GGUF downloads, macOS llama.cpp lookup/install and launcher installation. |
| `start-llamacpp-qwen4-macos.command` | macOS Metal/CPU launcher with unified-memory profile, text/vision modes and the Ollama shim. |
| `start-llamacpp-qwen4-tuned.cmd` | Legacy adaptive llama.cpp + shim launcher for the old three-file model and smaller GPUs. |
| `qwen4-profile.ps1` | Legacy launcher helper: detects GPU/VRAM and emits default settings. |
| `qwen4-hardware.ps1` | Shared GPU/VRAM/RAM detection via `nvidia-smi`, registry and WMI. |
| `shim.js` | Ollama-compatible API shim in front of llama-server (used by the legacy and macOS launchers). |

Model license and usage terms come from the Hugging Face repositories and the upstream Qwen4
release. This folder only contains local launcher glue.
