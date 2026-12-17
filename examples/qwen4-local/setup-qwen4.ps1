<#
.SYNOPSIS
Download the Qwen4-35B-A3B-Uncensored GGUF files and install the ready-made Appello launcher.

.DESCRIPTION
Downloads the three files used by start-llamacpp-qwen4-tuned.cmd from
https://huggingface.co/OpenUncensored/Qwen4-35B-A3B-Uncensored-GGUF and copies
the launcher plus shim.js into the Appello Harness launchers folder.

The Hugging Face CLI (hf or huggingface-cli) is used when it is on PATH,
because it supports parallel and resumable downloads. If no CLI is installed
the script falls back to curl.exe, which resumes partial files too.

If llama-server.exe is missing, the script downloads a Windows x64 llama.cpp
release into -LlamaCppDir. Auto mode uses CUDA 13.5 for RTX 50-series
(Blackwell), CUDA 12.4 for other NVIDIA GPUs (Pascal/Ampere/Ada and newer
supported families), Vulkan for AMD/Intel GPUs, and CPU otherwise. The
installed launcher then builds a VRAM-aware profile at every start (context,
CPU MoE layers, vision, MTP, batches) and keeps the 24 GB tuned profile for
cards that can run it. Use -LlamaCppBackend to choose another backend or
-SkipLlamaCpp to keep the folder untouched.

.PARAMETER ModelDir
Where the three GGUF files are downloaded. Default:
%USERPROFILE%\models\qwen4-35b-a3b

.PARAMETER LlamaCppDir
Folder containing llama-server.exe. Default: %USERPROFILE%\llamacpp
The chosen path is written into the installed launcher.

.PARAMETER LlamaCppBackend
Which llama.cpp build to download: auto (default), cuda, cuda12, cuda13,
vulkan or cpu. Auto picks CUDA 13.5 for RTX 50-series, CUDA 12.4 for other
NVIDIA GPUs, Vulkan for AMD/Intel and CPU otherwise. Existing llama-server.exe
files are reused unless -ForceLlamaCpp.

.PARAMETER SkipLlamaCpp
Do not download or extract llama.cpp.

.PARAMETER ForceLlamaCpp
Download and extract llama.cpp even if llama-server.exe already exists.

.PARAMETER LlamaCppTag
Optional llama.cpp release tag to use, for example b13360. By default the
newest release with Windows x64 assets is selected.

.PARAMETER LaunchersDir
Appello Harness launchers folder. Default: %USERPROFILE%\.pi\agent\launchers

.PARAMETER UseCurl
Skip the Hugging Face CLI and download with curl.exe directly.

.PARAMETER SkipDownload
Only install the launcher files; do not download the model.

.PARAMETER SkipLauncher
Download the model but do not copy the launcher into the Appello folder.

.PARAMETER SkipSizeCheck
Do not check free disk space before downloading.

.PARAMETER NoProgress
Suppress curl, hf and PowerShell progress output. Used by the Appello installer wizard.

.PARAMETER ReportProgress
Stream direct HTTP downloads with percentage lines for the Appello installer wizard.

.PARAMETER Force
Overwrite an existing custom launcher, helper script or shim.js in the
launchers folder. Appello's previous TUNED launcher is upgraded automatically
with a .bak backup even without -Force.

.EXAMPLE
powershell -ExecutionPolicy Bypass -File examples\qwen4-local\setup-qwen4.ps1
#>

[CmdletBinding()]
param(
    [string]$ModelDir = (Join-Path $env:USERPROFILE 'models\qwen4-35b-a3b'),
    [string]$LlamaCppDir = (Join-Path $env:USERPROFILE 'llamacpp'),
    [string]$LlamaCppBackend = 'auto',
    [string]$LlamaCppTag = '',
    [string]$LaunchersDir = (Join-Path $env:USERPROFILE '.pi\agent\launchers'),
    [switch]$UseCurl,
    [switch]$SkipDownload,
    [switch]$SkipLlamaCpp,
    [switch]$ForceLlamaCpp,
    [switch]$SkipLauncher,
    [switch]$SkipSizeCheck,
    [switch]$NoProgress,
    [switch]$ReportProgress,
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
if ($NoProgress -or $ReportProgress) {
    $ProgressPreference = 'SilentlyContinue'
    $env:HF_HUB_DISABLE_PROGRESS_BARS = '1'
}
$RepoId = 'OpenUncensored/Qwen4-35B-A3B-Uncensored-GGUF'
$ModelDir = [IO.Path]::GetFullPath($ModelDir)
$LlamaCppDir = [IO.Path]::GetFullPath($LlamaCppDir)
$LaunchersDir = [IO.Path]::GetFullPath($LaunchersDir)
. (Join-Path $PSScriptRoot 'qwen4-hardware.ps1')

# Sizes published by the Hugging Face repository. These also catch interrupted
# or truncated downloads before Appello tries to load the model.
$Files = [ordered]@{
    'Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf'      = [long]36007915296
    'mmproj-Qwen4-35B-A3B-Uncensored-BF16.gguf' = [long]902822528
    'mtp-Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf' = [long]1288913056
}

function Format-GB([long]$Bytes) {
    return ('{0:N1} GB' -f ($Bytes / 1GB))
}

function Get-CompleteSize {
    param([string]$Path, [long]$Expected)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
    return ((Get-Item -LiteralPath $Path).Length -eq $Expected)
}

function Save-RemoteFileWithProgress {
    param([string]$Url, [string]$Dest, [long]$Expected = 0)
    $Existing = [long]0
    if (Test-Path -LiteralPath $Dest -PathType Leaf) {
        $Existing = (Get-Item -LiteralPath $Dest).Length
    }
    if ($Expected -gt 0 -and $Existing -eq $Expected) {
        Write-Host "  cached $([IO.Path]::GetFileName($Dest))"
        return
    }
    if ($Existing -gt 0 -and $Expected -gt 0 -and $Existing -gt $Expected) {
        Remove-Item -LiteralPath $Dest -Force
        $Existing = 0
    }

    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    } catch { }

    $Request = [Net.HttpWebRequest]::Create($Url)
    $Request.Method = 'GET'
    $Request.UserAgent = 'Appello-Harness-setup'
    $Request.AllowAutoRedirect = $true
    $Request.Timeout = 60000
    $Request.ReadWriteTimeout = 120000
    if ($Existing -gt 0) { $Request.AddRange($Existing) }

    $Response = $Request.GetResponse()
    try {
        $Status = [int]$Response.StatusCode
        $Append = ($Existing -gt 0 -and $Status -eq 206)
        if (-not $Append) { $Existing = 0 }

        $Total = [long]0
        if ($Expected -gt 0) {
            $Total = $Expected
        } elseif ($Response.ContentLength -gt 0) {
            $Total = $Existing + $Response.ContentLength
        }

        $Mode = [IO.FileMode]::Create
        if ($Append) { $Mode = [IO.FileMode]::Append }
        $Out = [IO.File]::Open($Dest, $Mode, [IO.FileAccess]::Write, [IO.FileShare]::None)
        try {
            $In = $Response.GetResponseStream()
            $Buffer = New-Object byte[] (4 * 1024 * 1024)
            $Done = [long]$Existing
            $Last = [DateTime]::UtcNow
            while (($Read = $In.Read($Buffer, 0, $Buffer.Length)) -gt 0) {
                $Out.Write($Buffer, 0, $Read)
                $Done += $Read
                $Now = [DateTime]::UtcNow
                if (($Now - $Last).TotalMilliseconds -ge 400) {
                    $Last = $Now
                    if ($Total -gt 0) {
                        $Pct = [int][Math]::Min(100, [Math]::Floor(($Done * 100.0) / $Total))
                        [Console]::Out.WriteLine("APPELLO_PROGRESS|$Pct")
                        [Console]::Out.Flush()
                    }
                }
            }
            $In.Dispose()
            [Console]::Out.WriteLine('APPELLO_PROGRESS|100')
            [Console]::Out.Flush()
        } finally {
            $Out.Dispose()
        }
    } finally {
        $Response.Dispose()
    }

    if ($Expected -gt 0) {
        $Have = (Get-Item -LiteralPath $Dest).Length
        if ($Have -ne $Expected) {
            throw ("Download size mismatch for {0}: got {1} bytes, expected {2}." -f [IO.Path]::GetFileName($Dest), $Have, $Expected)
        }
    }
}

function Resolve-LlamaCppBackend {
    param([string]$Requested)
    $r = "$Requested".Trim().ToLowerInvariant()
    if ($r -eq 'auto') {
        $Hw = Get-Qwen4Hardware
        if ($Hw.GpuVendor -eq 'NVIDIA') {
            $Blackwell = $false
            if ($null -ne $Hw.ComputeCapability) {
                try { $Blackwell = ([double]$Hw.ComputeCapability -ge 12.0) } catch { }
            }
            if (-not $Blackwell -and ([string]$Hw.GpuName -match '(?i)RTX\s*50')) { $Blackwell = $true }
            if ($Blackwell) { return 'cuda-13.5' }
            return 'cuda-12.4'
        }
        if ($Hw.GpuVendor -eq 'AMD' -or $Hw.GpuVendor -eq 'Intel') { return 'vulkan' }
        return 'cpu'
    }
    switch ($r) {
        'cuda' { return 'cuda-12.4' }
        'cuda12' { return 'cuda-12.4' }
        'cuda-12.4' { return 'cuda-12.4' }
        'cuda13' { return 'cuda-13.5' }
        'cuda-13.5' { return 'cuda-13.5' }
        'vulkan' { return 'vulkan' }
        'cpu' { return 'cpu' }
    }
    throw "Unsupported -LlamaCppBackend '$Requested'. Use auto, cuda, cuda12, cuda13, vulkan or cpu."
}

function Get-LlamaCppAssetSet {
    param([string]$Backend, [string]$Tag)
    if ($Tag) {
        $Base = "https://github.com/ggml-org/llama.cpp/releases/download/$Tag"
        $LlamaName = "llama-$Tag-bin-win-$Backend-x64.zip"
        $Cudart = $null
        if ($Backend -like 'cuda-*') {
            $CudartName = "cudart-llama-bin-win-$Backend-x64.zip"
            $Cudart = @{ name = $CudartName; url = "$Base/$CudartName"; size = [long]0 }
        }
        return @{
            tag = $Tag
            llama = @{ name = $LlamaName; url = "$Base/$LlamaName"; size = [long]0 }
            cudart = $Cudart
        }
    }

    $Headers = @{ 'User-Agent' = 'appello-harness-setup'; 'Accept' = 'application/vnd.github+json' }
    try {
        $Releases = Invoke-RestMethod -Uri 'https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=20' -Headers $Headers -TimeoutSec 30
    } catch {
        throw "Could not query llama.cpp releases: $($_.Exception.Message). Pass -LlamaCppTag <build> (for example b13360) or install llama.cpp manually."
    }
    $Pattern = '^llama-.*-bin-win-' + [regex]::Escape($Backend) + '-x64\.zip$'
    foreach ($Rel in @($Releases)) {
        $Assets = @($Rel.assets)
        $Llama = $Assets | Where-Object { $_.name -match $Pattern } | Select-Object -First 1
        if ($Llama) {
            $Cudart = $null
            if ($Backend -like 'cuda-*') {
                $CudartPattern = '^cudart-.*-bin-win-' + [regex]::Escape($Backend) + '-x64\.zip$'
                $Cudart = $Assets | Where-Object { $_.name -match $CudartPattern } | Select-Object -First 1
            }
            return @{
                tag = $Rel.tag_name
                llama = @{ name = $Llama.name; url = $Llama.browser_download_url; size = [long]$Llama.size }
                cudart = if ($Cudart) { @{ name = $Cudart.name; url = $Cudart.browser_download_url; size = [long]$Cudart.size } } else { $null }
            }
        }
    }
    throw "Could not find a llama.cpp Windows x64 $Backend build. Try -LlamaCppBackend vulkan or cpu, pass -LlamaCppTag <build>, or install llama.cpp manually."
}

function Save-RemoteFile {
    param([string]$Url, [string]$Dest, [long]$Expected = 0, [switch]$NoProgress, [switch]$ReportProgress)
    if ($Expected -gt 0 -and (Test-Path -LiteralPath $Dest -PathType Leaf) -and ((Get-Item -LiteralPath $Dest).Length -eq $Expected)) {
        Write-Host "  cached $([IO.Path]::GetFileName($Dest))"
        return
    }
    if ($ReportProgress) {
        Save-RemoteFileWithProgress -Url $Url -Dest $Dest -Expected $Expected
        return
    }
    $Curl = Get-Command curl.exe -ErrorAction SilentlyContinue
    if ($Curl) {
        $CurlArgs = @('--fail', '--location', '--retry', '5', '--retry-delay', '5', '--output', $Dest)
        if ($NoProgress) { $CurlArgs += @('--silent', '--show-error') }
        if ((Test-Path -LiteralPath $Dest -PathType Leaf) -and ((Get-Item -LiteralPath $Dest).Length -gt 0)) {
            $CurlArgs += @('--continue-at', '-')
        }
        $CurlArgs += $Url
        & $Curl.Source @CurlArgs
        if ($LASTEXITCODE -ne 0) { throw "curl.exe failed for $Url (exit code $LASTEXITCODE)." }
    } else {
        Invoke-WebRequest -Uri $Url -OutFile $Dest -UseBasicParsing
    }
    if ($Expected -gt 0) {
        $Have = (Get-Item -LiteralPath $Dest).Length
        if ($Have -ne $Expected) {
            throw ("Download size mismatch for {0}: got {1} bytes, expected {2}." -f [IO.Path]::GetFileName($Dest), $Have, $Expected)
        }
    }
}

$Total = [long]0
$Remaining = [long]0
foreach ($Name in $Files.Keys) {
    $Expected = $Files[$Name]
    $Total += $Expected
    $Dest = Join-Path $ModelDir $Name
    if (Test-Path -LiteralPath $Dest -PathType Leaf) {
        $Have = (Get-Item -LiteralPath $Dest).Length
        if ($Have -lt $Expected) { $Remaining += ($Expected - $Have) }
        elseif ($Have -ne $Expected) { $Remaining += $Expected }
    } else {
        $Remaining += $Expected
    }
}

Write-Host ''
Write-Host 'Appello Harness - Qwen4 local setup' -ForegroundColor Cyan
Write-Host "Repository : https://huggingface.co/$RepoId"
Write-Host "Model dir  : $ModelDir"
Write-Host "llama.cpp  : $LlamaCppDir"
Write-Host "Files      : $($Files.Count) GGUF files, $(Format-GB $Total)"
try {
    $DetectedHardware = Get-Qwen4Hardware
    if ($DetectedHardware.GpuName) {
        Write-Host ("GPU        : {0} ({1} GB, {2}, driver {3})" -f $DetectedHardware.GpuName, [math]::Round($DetectedHardware.VramMb / 1024, 1), $DetectedHardware.GpuVendor, $DetectedHardware.DriverVersion)
    } else {
        Write-Host 'GPU        : none detected'
    }
} catch { }
Write-Host ''

if (-not $SkipLlamaCpp) {
    $ServerExe = Join-Path $LlamaCppDir 'llama-server.exe'
    if ((Test-Path -LiteralPath $ServerExe -PathType Leaf) -and -not $ForceLlamaCpp) {
        Write-Host "Using existing llama.cpp: $LlamaCppDir"
    } else {
        $Backend = Resolve-LlamaCppBackend -Requested $LlamaCppBackend
        if ($Backend -eq 'cpu' -and $LlamaCppBackend -eq 'auto') {
            Write-Warning 'No supported GPU was detected; using the CPU llama.cpp build. A 35B model will be very slow on CPU.'
        }
        Write-Host "Setting up llama.cpp ($Backend backend)..."
        $AssetSet = Get-LlamaCppAssetSet -Backend $Backend -Tag $LlamaCppTag
        $CacheDir = Join-Path $env:TEMP 'appello-qwen4-llamacpp'
        New-Item -ItemType Directory -Force -Path $CacheDir, $LlamaCppDir | Out-Null

        $Zip = Join-Path $CacheDir $AssetSet.llama.name
        Write-Host "Downloading llama.cpp $($AssetSet.tag): $($AssetSet.llama.name)..."
        Save-RemoteFile -Url $AssetSet.llama.url -Dest $Zip -Expected $AssetSet.llama.size -NoProgress:$NoProgress -ReportProgress:$ReportProgress
        Expand-Archive -LiteralPath $Zip -DestinationPath $LlamaCppDir -Force

        if ($AssetSet.cudart) {
            $CudartZip = Join-Path $CacheDir $AssetSet.cudart.name
            Write-Host "Downloading CUDA runtime: $($AssetSet.cudart.name)..."
            Save-RemoteFile -Url $AssetSet.cudart.url -Dest $CudartZip -Expected $AssetSet.cudart.size -NoProgress:$NoProgress -ReportProgress:$ReportProgress
            Expand-Archive -LiteralPath $CudartZip -DestinationPath $LlamaCppDir -Force
        }

        if (-not (Test-Path -LiteralPath $ServerExe -PathType Leaf)) {
            throw "llama-server.exe was not found after extracting the llama.cpp archive into $LlamaCppDir."
        }
        Write-Host "Installed llama.cpp $($AssetSet.tag) into $LlamaCppDir"
    }
} else {
    Write-Host 'Skipping llama.cpp download (-SkipLlamaCpp).'
}

if (-not $SkipDownload -and $Remaining -gt 0) {
    New-Item -ItemType Directory -Force -Path $ModelDir | Out-Null

    if (-not $SkipSizeCheck) {
        try {
            $Root = [IO.Path]::GetPathRoot($ModelDir)
            $DriveName = $Root.TrimEnd('\').TrimEnd(':')
            if ($DriveName) {
                $Free = (Get-PSDrive -Name $DriveName -ErrorAction Stop).Free
                if ($Free -lt $Remaining) {
                    throw ("Not enough free space on {0}: need {1}, only {2} free. Choose another -ModelDir or pass -SkipSizeCheck." -f $Root, (Format-GB $Remaining), (Format-GB $Free))
                }
            }
        } catch {
            if ($_.Exception.Message -like 'Not enough free space*') { throw }
            Write-Warning "Could not check free disk space: $($_.Exception.Message)"
        }
    }

    $Names = @($Files.Keys)
    $Done = $false

    if (-not $UseCurl -and -not $ReportProgress) {
        $Hf = Get-Command hf -ErrorAction SilentlyContinue
        if (-not $Hf) { $Hf = Get-Command huggingface-cli -ErrorAction SilentlyContinue }
        if ($Hf) {
            Write-Host "Downloading with Hugging Face CLI ($($Hf.Source))..."
            & $Hf.Source download $RepoId @Names --local-dir $ModelDir
            if ($LASTEXITCODE -eq 0) {
                $Done = $true
            } else {
                Write-Warning "Hugging Face CLI failed with exit code $LASTEXITCODE; falling back to curl.exe."
            }
        } else {
            Write-Host 'Hugging Face CLI not found; using curl.exe. Install "huggingface_hub[hf_transfer]" for faster parallel downloads.'
        }
    }

    if (-not $Done) {
        $Curl = Get-Command curl.exe -ErrorAction SilentlyContinue
        if (-not $Curl -and -not $ReportProgress) {
            throw 'curl.exe was not found. Install a Hugging Face CLI or curl, then run this script again.'
        }
        foreach ($Name in $Names) {
            $Dest = Join-Path $ModelDir $Name
            $Expected = $Files[$Name]
            if (Get-CompleteSize -Path $Dest -Expected $Expected) {
                Write-Host "Already complete: $Name"
                continue
            }
            $Url = "https://huggingface.co/$RepoId/resolve/main/$([Uri]::EscapeDataString($Name))?download=true"
            if ((Test-Path -LiteralPath $Dest -PathType Leaf) -and ((Get-Item -LiteralPath $Dest).Length -gt $Expected)) {
                Remove-Item -LiteralPath $Dest -Force
            }
            if ($ReportProgress) {
                Write-Host "Downloading $Name ..."
                Save-RemoteFileWithProgress -Url $Url -Dest $Dest -Expected $Expected
                continue
            }
            $CurlArgs = @('--fail', '--location', '--retry', '5', '--retry-delay', '5', '--output', $Dest)
            if ($NoProgress) { $CurlArgs += @('--silent', '--show-error') }
            if ((Test-Path -LiteralPath $Dest -PathType Leaf) -and ((Get-Item -LiteralPath $Dest).Length -gt 0)) {
                $CurlArgs += @('--continue-at', '-')
            }
            $CurlArgs += $Url
            Write-Host "Downloading $Name ..."
            & $Curl.Source @CurlArgs
            if ($LASTEXITCODE -ne 0) {
                throw "curl.exe failed for $Name (exit code $LASTEXITCODE)."
            }
        }
    }
} elseif ($SkipDownload) {
    Write-Host 'Skipping model download (-SkipDownload).'
} else {
    Write-Host 'All three model files are already present and complete.'
}

$LauncherSrc = Join-Path $PSScriptRoot 'start-llamacpp-qwen4-tuned.cmd'
$ShimSrc = Join-Path $PSScriptRoot 'shim.js'
$ProfileSrc = Join-Path $PSScriptRoot 'qwen4-profile.ps1'
$HardwareSrc = Join-Path $PSScriptRoot 'qwen4-hardware.ps1'

if (-not $SkipDownload) {
    Write-Host ''
    Write-Host 'Verifying model files...'
    foreach ($Name in $Files.Keys) {
        $Dest = Join-Path $ModelDir $Name
        $Expected = $Files[$Name]
        if (-not (Test-Path -LiteralPath $Dest -PathType Leaf)) {
            throw "Missing model file: $Dest"
        }
        $Have = (Get-Item -LiteralPath $Dest).Length
        if ($Have -ne $Expected) {
            throw ("Size mismatch for {0}: got {1} bytes, expected {2}. Re-run the script to resume." -f $Name, $Have, $Expected)
        }
        Write-Host "  ok  $Name  ($(Format-GB $Have))"
    }
}

$LauncherDst = Join-Path $LaunchersDir 'start-llamacpp-qwen4-tuned.cmd'
$ShimDst = Join-Path $LaunchersDir 'shim.js'
$ProfileDst = Join-Path $LaunchersDir 'qwen4-profile.ps1'
$HardwareDst = Join-Path $LaunchersDir 'qwen4-hardware.ps1'

if (-not $SkipLauncher) {
    if (-not (Test-Path -LiteralPath $LauncherSrc -PathType Leaf)) { throw "Launcher template missing: $LauncherSrc" }
    if (-not (Test-Path -LiteralPath $ShimSrc -PathType Leaf)) { throw "shim.js missing: $ShimSrc" }
    if (-not (Test-Path -LiteralPath $ProfileSrc -PathType Leaf)) { throw "Adaptive profile missing: $ProfileSrc" }
    if (-not (Test-Path -LiteralPath $HardwareSrc -PathType Leaf)) { throw "Hardware detection helper missing: $HardwareSrc" }

    New-Item -ItemType Directory -Force -Path $LaunchersDir | Out-Null

    $Text = Get-Content -LiteralPath $LauncherSrc -Raw
    $Text = $Text.Replace('if not defined LLAMACPP set "LLAMACPP=%USERPROFILE%\llamacpp"', 'if not defined LLAMACPP set "LLAMACPP=' + $LlamaCppDir + '"')
    $Text = $Text.Replace('if not defined MODELDIR set "MODELDIR=%USERPROFILE%\models\qwen4-35b-a3b"', 'if not defined MODELDIR set "MODELDIR=' + $ModelDir + '"')
    $InstallLauncher = $true
    if (Test-Path -LiteralPath $LauncherDst -PathType Leaf) {
        $ExistingText = Get-Content -LiteralPath $LauncherDst -Raw
        $Managed = ($ExistingText -match 'Qwen4-35B-A3B -- (TUNED|ADAPTIVE) launcher')
        if (-not $Managed -and -not $Force) {
            $InstallLauncher = $false
            Write-Host "Keeping existing custom launcher (use -Force to overwrite): $LauncherDst"
        } elseif (-not $Force -and ($ExistingText.Replace("`r`n", "`n").TrimEnd() -ne $Text.Replace("`r`n", "`n").TrimEnd())) {
            Copy-Item -LiteralPath $LauncherDst -Destination ($LauncherDst + '.bak') -Force
            Write-Host "Backed up previous Appello launcher: $LauncherDst.bak"
        }
    }
    if ($InstallLauncher) {
        Set-Content -LiteralPath $LauncherDst -Value $Text -Encoding ASCII
        Write-Host "Installed adaptive launcher: $LauncherDst"
    }

    Copy-Item -LiteralPath $HardwareSrc -Destination $HardwareDst -Force
    Copy-Item -LiteralPath $ProfileSrc -Destination $ProfileDst -Force
    Write-Host "Installed adaptive helpers: $HardwareDst, $ProfileDst"

    if ((Test-Path -LiteralPath $ShimDst -PathType Leaf) -and -not $Force) {
        Write-Host "Keeping existing shim.js (use -Force to overwrite): $ShimDst"
    } else {
        Copy-Item -LiteralPath $ShimSrc -Destination $ShimDst -Force
        Write-Host "Installed shim.js: $ShimDst"
    }

    if (Test-Path -LiteralPath $ProfileDst -PathType Leaf) {
        $OldLlamaCppDir = $env:LLAMACPP
        $OldModelDir = $env:MODELDIR
        try {
            $env:LLAMACPP = $LlamaCppDir
            $env:MODELDIR = $ModelDir
            $AdaptiveNote = & $ProfileDst -NoWrite
            if ($AdaptiveNote) { Write-Host "Adaptive profile: $AdaptiveNote" }
        } catch {
            Write-Warning "Could not evaluate the adaptive profile yet: $($_.Exception.Message)"
        } finally {
            $env:LLAMACPP = $OldLlamaCppDir
            $env:MODELDIR = $OldModelDir
        }
    }
}

Write-Host ''
Write-Host 'Next steps:' -ForegroundColor Cyan
if (Test-Path -LiteralPath (Join-Path $LlamaCppDir 'llama-server.exe') -PathType Leaf) {
    Write-Host "  1. llama-server.exe is ready in $LlamaCppDir"
    Write-Host '     (or set LLAMACPP to use another llama.cpp build).'
} else {
    Write-Host "  1. Put a llama.cpp Windows build's llama-server.exe in $LlamaCppDir"
    Write-Host '     (or set LLAMACPP to the folder that contains it).'
}
if ($SkipLauncher) {
    Write-Host "  2. Copy start-llamacpp-qwen4-tuned.cmd, qwen4-profile.ps1, qwen4-hardware.ps1 and shim.js"
    Write-Host "     from $PSScriptRoot into $LaunchersDir."
} else {
    Write-Host '  2. Open Appello Harness -> More -> Local Launchers and start'
    Write-Host '     "start-llamacpp-qwen4-tuned". You can also run it directly:'
    Write-Host "     $LauncherDst"
    Write-Host '     The launcher detects the GPU on every start; override NCMOE, CTX, etc. if needed.'
}
Write-Host '  3. In Appello Settings -> Models, the Ollama provider should now list'
Write-Host '     qwen4-35b-a3b-uncensored through the shim on 127.0.0.1:11434.'
Write-Host ''
Write-Host 'Done.' -ForegroundColor Green
