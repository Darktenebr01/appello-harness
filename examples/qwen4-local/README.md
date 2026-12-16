# Run Qwen4-35B-A3B-Uncensored locally with Appello Harness

This folder contains an example local setup for the
[OpenUncensored/Qwen4-35B-A3B-Uncensored-GGUF](https://huggingface.co/OpenUncensored/Qwen4-35B-A3B-Uncensored-GGUF)
model: a downloader, the tuned `llama.cpp` launcher used with Appello Harness, and the
small Ollama shim that lets Appello discover the model.

## Quick start

From the repository root:

```powershell
powershell -ExecutionPolicy Bypass -File examples\qwen4-local\setup-qwen4.ps1
```

Or double-click `setup-qwen4.cmd`. The script downloads the three model files, verifies
their sizes, downloads a Windows x64 `llama.cpp` build if `llama-server.exe` is missing,
and copies the launcher and `shim.js` into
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
| `-LlamaCppBackend <kind>` | llama.cpp build to fetch when `llama-server.exe` is missing: `auto` (default), `cuda12`, `cuda13`, `vulkan`, or `cpu`. `auto` picks CUDA 12.4 for NVIDIA, Vulkan for other GPUs and CPU otherwise. |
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
| `-Force` | Overwrite an existing launcher and `shim.js`. |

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
`-LlamaCppBackend auto` (the default) checks the video adapter and picks `cuda12`
(CUDA 12.4) for NVIDIA, `vulkan` for AMD/Intel GPUs and `cpu` otherwise; CUDA builds also
extract the matching CUDA runtime DLL archive. Override with `-LlamaCppBackend cuda13`,
`vulkan`, or `cpu`, or pin a release with `-LlamaCppTag b13360`. An existing
`llama-server.exe` is reused unless `-ForceLlamaCpp` is passed; `-SkipLlamaCpp` leaves the
folder untouched. A CPU build can run the model but a 35B model is extremely slow on CPU.

## The launcher

`start-llamacpp-qwen4-tuned.cmd` starts `llama-server.exe` on `127.0.0.1:11435`, waits for
it to become healthy, then starts `shim.js` on `127.0.0.1:11434`. That port answers the
Ollama APIs Appello uses (`/api/tags`, `/api/show`, `/api/chat`, `/api/ps`) and forwards
everything else to the model server, so Appello's normal Ollama provider can discover and
use the model.

This is the tuned configuration from a 24 GB NVIDIA setup (Q4_K_M with most experts in
system RAM). The defaults are:

| Setting | Default | Notes |
| --- | --- | --- |
| `PORT` | `11434` | Public Ollama/shim port; llama-server uses `PORT + 1`. |
| `CTX` | `65536` | Context window. |
| `NCMOE` | `8` | Layers kept off the GPU. Tuned for a 24 GB card; `NCMOE=0` may spill or OOM. `NCMOE=6` is faster if it fits. |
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

The launcher also accepts `text`, `vision`, and `help` as its first argument. If another
Ollama process is using port `11434`, stop it or set `PORT` before launching.

## Files

| File | Purpose |
| --- | --- |
| `setup-qwen4.ps1` | Downloads the model and installs the launcher. |
| `setup-qwen4.cmd` | Double-click wrapper for `setup-qwen4.ps1`. |
| `start-llamacpp-qwen4-tuned.cmd` | Tuned llama.cpp + shim launcher. |
| `shim.js` | Ollama-compatible API shim in front of llama-server. |

Model license and usage terms come from the Hugging Face repository and the upstream
Qwen4 release. This folder only contains local launcher glue.
