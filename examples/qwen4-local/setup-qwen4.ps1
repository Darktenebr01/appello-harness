<#
.SYNOPSIS
Download the Swift-Qwen4-35B-A3B LiberShift GGUF files and install the ready-made Appello 256K MTP Vision launcher.

.DESCRIPTION
Downloads the two files used by start-llamacpp-qwen4-256k-mtp.cmd from
https://huggingface.co/akumaburn/Swift-Qwen4-35B-A3B-LiberShift-MACaQ-GGUF
(Q3_K_M quantized model plus F16 vision projector; MTP drafting is built into
the model) and copies the launcher, its llama.cpp router preset and shim.js
into the Appello Harness launchers folder.

The Hugging Face CLI (hf or huggingface-cli) is used when it is on PATH,
because it supports parallel and resumable downloads. If no CLI is installed
the script falls back to curl.exe, which resumes partial files too.

If llama-server.exe is missing, the script downloads a Windows x64 llama.cpp
release into -LlamaCppDir. The default backend is cuda-13.5. Auto mode uses
CUDA 13.5 for RTX 50-series (Blackwell), CUDA 12.4 for other NVIDIA GPUs
(Pascal/Ampere/Ada and newer supported families), Vulkan for AMD/Intel GPUs,
and CPU otherwise. When a CUDA backend is selected, an existing Vulkan or CPU
llama.cpp folder is replaced with the CUDA build and the CUDA runtime DLLs
(ggml-cuda.dll + cudart) are verified. Use -LlamaCppBackend to choose another
backend or -SkipLlamaCpp to keep the folder untouched.

.PARAMETER ModelDir
Where the two GGUF files are downloaded. Default:
%USERPROFILE%\models\qwen4-35b-a3b

.PARAMETER LlamaCppDir
Folder containing llama-server.exe. Default: %USERPROFILE%\llamacpp
The chosen path is written into the installed launcher.

.PARAMETER LlamaCppBackend
Which llama.cpp build to download: cuda-13.5 (default), auto, cuda, cuda12,
cuda13, vulkan or cpu. cuda/cuda13 are aliases for cuda-13.5. Auto picks CUDA
13.5 for RTX 50-series, CUDA 12.4 for other NVIDIA GPUs, Vulkan for AMD/Intel
and CPU otherwise. Existing CUDA llama-server.exe files are reused unless
-ForceLlamaCpp. A non-CUDA folder is replaced when a CUDA backend is selected.

.PARAMETER SkipLlamaCpp
Do not download or extract llama.cpp.

.PARAMETER ForceLlamaCpp
Download and extract llama.cpp even if llama-server.exe already exists.

.PARAMETER LlamaCppTag
Optional llama.cpp release tag to use, for example b13633. By default the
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
Overwrite an existing custom launcher or shim.js in the launchers folder.
Appello's previous managed 256K launcher is upgraded automatically with a
.bak backup even without -Force.

.EXAMPLE
powershell -ExecutionPolicy Bypass -File examples\qwen4-local\setup-qwen4.ps1
#>

[CmdletBinding()]
param(
    [string]$ModelDir = (Join-Path $env:USERPROFILE 'models\qwen4-35b-a3b'),
    [string]$LlamaCppDir = (Join-Path $env:USERPROFILE 'llamacpp'),
    [string]$LlamaCppBackend = 'cuda-13.5',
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
$RepoId = 'akumaburn/Swift-Qwen4-35B-A3B-LiberShift-MACaQ-GGUF'
$LauncherName = 'start-llamacpp-qwen4-256k-mtp.cmd'
$PresetName = 'qwen4-256k-mtp.ini'
$ModelName = 'Swift-Qwen4-35B-A3B-LiberShift-MACaQ-R-Q3_K_M.gguf'
$MmprojName = 'mmproj-Swift-Qwen4-35B-A3B-LiberShift-F16.gguf'
$ModelDir = [IO.Path]::GetFullPath($ModelDir)
$LlamaCppDir = [IO.Path]::GetFullPath($LlamaCppDir)
$LaunchersDir = [IO.Path]::GetFullPath($LaunchersDir)
. (Join-Path $PSScriptRoot 'qwen4-hardware.ps1')

# Sizes published by the Hugging Face repository. These also catch interrupted
# or truncated downloads before Appello tries to load the model.
$Files = [ordered]@{
    $ModelName  = [long]29472646432
    $MmprojName = [long]899283584
}

function Format-GB([long]$Bytes) {
    return ('{0:N1} GB' -f ($Bytes / 1e9))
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
        'cuda' { return 'cuda-13.5' }
        'cuda13' { return 'cuda-13.5' }
        'cuda-13.5' { return 'cuda-13.5' }
        'cuda135' { return 'cuda-13.5' }
        'cuda12' { return 'cuda-12.4' }
        'cuda-12.4' { return 'cuda-12.4' }
        'vulkan' { return 'vulkan' }
        'cpu' { return 'cpu' }
    }
    throw "Unsupported -LlamaCppBackend '$Requested'. Use cuda-13.5 (default), auto, cuda, cuda12, cuda13, vulkan or cpu."
}

function Test-CudaLlamaDir {
    param([string]$Dir)
    $server = Join-Path $Dir 'llama-server.exe'
    if (-not (Test-Path -LiteralPath $server -PathType Leaf)) { return $false }
    if (-not (Test-Path -LiteralPath (Join-Path $Dir 'ggml-cuda.dll') -PathType Leaf)) { return $false }
    $runtime = @(Get-ChildItem -LiteralPath $Dir -Filter 'cudart64_*.dll' -File -ErrorAction SilentlyContinue)
    return ($runtime.Count -gt 0)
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
        $Releases = Invoke-RestMethod -Uri 'https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=30' -Headers $Headers -TimeoutSec 30
    } catch {
        throw "Could not query llama.cpp releases: $($_.Exception.Message). Pass -LlamaCppTag <build> (for example b13633) or install llama.cpp manually."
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
    throw "Could not find a llama.cpp Windows x64 $Backend build. Pass -LlamaCppTag <build>, or install llama.cpp manually."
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
Write-Host "Upstream   : https://huggingface.co/ukisai/Swift-Qwen4-35B-A3B"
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
    $Backend = Resolve-LlamaCppBackend -Requested $LlamaCppBackend
    $IsCuda = ($Backend -like 'cuda-*')
    $NeedInstall = $false
    $ReplacingNonCuda = $false

    if (-not (Test-Path -LiteralPath $ServerExe -PathType Leaf)) {
        $NeedInstall = $true
    } elseif ($ForceLlamaCpp) {
        $NeedInstall = $true
    } elseif ($IsCuda -and -not (Test-CudaLlamaDir $LlamaCppDir)) {
        Write-Host "Existing llama.cpp in $LlamaCppDir is not a CUDA build; replacing it with $Backend..."
        $NeedInstall = $true
        $ReplacingNonCuda = $true
    }

    if (-not $NeedInstall) {
        if ($IsCuda) {
            Write-Host "Using existing CUDA llama.cpp: $LlamaCppDir"
        } else {
            Write-Host "Using existing llama.cpp: $LlamaCppDir"
        }
    } else {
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
        } elseif ($IsCuda) {
            throw "The llama.cpp $Backend release did not include a CUDA runtime archive."
        }

        if (-not (Test-Path -LiteralPath $ServerExe -PathType Leaf)) {
            throw "llama-server.exe was not found after extracting the llama.cpp archive into $LlamaCppDir."
        }
        if ($IsCuda) {
            $VulkanDll = Join-Path $LlamaCppDir 'ggml-vulkan.dll'
            if (Test-Path -LiteralPath $VulkanDll -PathType Leaf) { Remove-Item -LiteralPath $VulkanDll -Force }
            if (-not (Test-CudaLlamaDir $LlamaCppDir)) {
                throw "The downloaded llama.cpp build in $LlamaCppDir is missing ggml-cuda.dll or the CUDA runtime DLLs."
            }
            Write-Host "Verified CUDA runtime in $LlamaCppDir (ggml-cuda.dll + cudart)"
        }
        if ($ReplacingNonCuda) {
            Write-Host 'Replaced non-CUDA llama.cpp with the CUDA build.'
        }
        Write-Host "Installed llama.cpp $($AssetSet.tag) into $LlamaCppDir"
    }
} else {
    Write-Host 'Skipping llama.cpp download (-SkipLlamaCpp).'
    if (Test-Path -LiteralPath (Join-Path $LlamaCppDir 'llama-server.exe') -PathType Leaf) {
        if (-not (Test-CudaLlamaDir $LlamaCppDir)) {
            Write-Warning "llama.cpp in $LlamaCppDir is not a CUDA build (ggml-cuda.dll/cudart missing). The new launcher requires a CUDA build."
        }
    }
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
    Write-Host 'Both model files are already present and complete.'
}

$LauncherSrc = Join-Path $PSScriptRoot $LauncherName
$PresetSrc = Join-Path $PSScriptRoot $PresetName
$ShimSrc = Join-Path $PSScriptRoot 'shim.js'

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

$LauncherDst = Join-Path $LaunchersDir $LauncherName
$PresetDst = Join-Path $LaunchersDir $PresetName
$ShimDst = Join-Path $LaunchersDir 'shim.js'

if (-not $SkipLauncher) {
    if (-not (Test-Path -LiteralPath $LauncherSrc -PathType Leaf)) { throw "Launcher template missing: $LauncherSrc" }
    if (-not (Test-Path -LiteralPath $PresetSrc -PathType Leaf)) { throw "Preset template missing: $PresetSrc" }
    if (-not (Test-Path -LiteralPath $ShimSrc -PathType Leaf)) { throw "shim.js missing: $ShimSrc" }

    New-Item -ItemType Directory -Force -Path $LaunchersDir | Out-Null

    $LauncherText = Get-Content -LiteralPath $LauncherSrc -Raw
    $LauncherText = $LauncherText.Replace('__LLAMACPP__', $LlamaCppDir)
    $LauncherText = $LauncherText.Replace('__MODELDIR__', $ModelDir)
    $PresetText = Get-Content -LiteralPath $PresetSrc -Raw
    $PresetText = $PresetText.Replace('__MODEL__', ((Join-Path $ModelDir $ModelName).Replace('\', '/')))
    $PresetText = $PresetText.Replace('__MMPROJ__', ((Join-Path $ModelDir $MmprojName).Replace('\', '/')))

    $InstallLauncher = $true
    if (Test-Path -LiteralPath $LauncherDst -PathType Leaf) {
        $ExistingText = Get-Content -LiteralPath $LauncherDst -Raw
        $Managed = ($ExistingText -match 'Appello managed Qwen4 launcher')
        if (-not $Managed -and -not $Force) {
            $InstallLauncher = $false
            Write-Host "Keeping existing custom launcher (use -Force to overwrite): $LauncherDst"
        } elseif (-not $Force -and ($ExistingText.Replace("`r`n", "`n").TrimEnd() -ne $LauncherText.Replace("`r`n", "`n").TrimEnd())) {
            Copy-Item -LiteralPath $LauncherDst -Destination ($LauncherDst + '.bak') -Force
            Write-Host "Backed up previous Appello launcher: $LauncherDst.bak"
        }
    }
    if ($InstallLauncher) {
        Set-Content -LiteralPath $LauncherDst -Value $LauncherText -Encoding ASCII
        Write-Host "Installed 256K MTP Vision launcher: $LauncherDst"

        if (Test-Path -LiteralPath $PresetDst -PathType Leaf) {
            $ExistingPreset = Get-Content -LiteralPath $PresetDst -Raw
            if (-not $Force -and ($ExistingPreset.Replace("`r`n", "`n").TrimEnd() -ne $PresetText.Replace("`r`n", "`n").TrimEnd())) {
                Copy-Item -LiteralPath $PresetDst -Destination ($PresetDst + '.bak') -Force
                Write-Host "Backed up previous preset: $PresetDst.bak"
            }
        }
        Set-Content -LiteralPath $PresetDst -Value $PresetText -Encoding ASCII
        Write-Host "Installed llama.cpp preset: $PresetDst"
    }

    if ((Test-Path -LiteralPath $ShimDst -PathType Leaf) -and -not $Force) {
        Write-Host "Keeping existing shim.js (use -Force to overwrite): $ShimDst"
    } else {
        Copy-Item -LiteralPath $ShimSrc -Destination $ShimDst -Force
        Write-Host "Installed shim.js: $ShimDst"
    }
}

Write-Host ''
Write-Host 'Next steps:' -ForegroundColor Cyan
if (Test-Path -LiteralPath (Join-Path $LlamaCppDir 'llama-server.exe') -PathType Leaf) {
    Write-Host "  1. CUDA llama-server.exe is ready in $LlamaCppDir"
    Write-Host '     (or set LLAMACPP to use another CUDA llama.cpp build).'
} else {
    Write-Host "  1. Put a CUDA llama.cpp Windows build's llama-server.exe, ggml-cuda.dll and cudart DLLs in $LlamaCppDir"
    Write-Host '     (or set LLAMACPP to the folder that contains them).'
}
if ($SkipLauncher) {
    Write-Host "  2. Copy $LauncherName, $PresetName and shim.js"
    Write-Host "     from $PSScriptRoot into $LaunchersDir."
} else {
    Write-Host '  2. Open Appello Harness -> More -> Local Launchers and start'
    Write-Host '     "start-llamacpp-qwen4-256k-mtp". You can also run it directly:'
    Write-Host "     $LauncherDst"
    Write-Host '     It serves the model on http://127.0.0.1:35598/v1 in router mode.'
}
Write-Host '  3. In Appello Settings -> Models, the llama.cpp provider lists'
Write-Host '     Swift-Qwen4-35B-A3B-256K-MTP-Vision (256K context, vision, MTP).'
Write-Host '     Select it in the Model menu.'
Write-Host ''
Write-Host 'Done.' -ForegroundColor Green
