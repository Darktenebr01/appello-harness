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

The script does not install llama.cpp or a GPU runtime. Put a llama.cpp Windows
build's llama-server.exe in -LlamaCppDir or set LLAMACPP before launching.

.PARAMETER ModelDir
Where the three GGUF files are downloaded. Default:
%USERPROFILE%\models\qwen4-35b-a3b

.PARAMETER LlamaCppDir
Folder containing llama-server.exe. Default: %USERPROFILE%\llamacpp
The chosen path is written into the installed launcher.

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

.PARAMETER Force
Overwrite an existing launcher or shim.js in the launchers folder.

.EXAMPLE
powershell -ExecutionPolicy Bypass -File examples\qwen4-local\setup-qwen4.ps1
#>

[CmdletBinding()]
param(
    [string]$ModelDir = (Join-Path $env:USERPROFILE 'models\qwen4-35b-a3b'),
    [string]$LlamaCppDir = (Join-Path $env:USERPROFILE 'llamacpp'),
    [string]$LaunchersDir = (Join-Path $env:USERPROFILE '.pi\agent\launchers'),
    [switch]$UseCurl,
    [switch]$SkipDownload,
    [switch]$SkipLauncher,
    [switch]$SkipSizeCheck,
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
$RepoId = 'OpenUncensored/Qwen4-35B-A3B-Uncensored-GGUF'
$ModelDir = [IO.Path]::GetFullPath($ModelDir)
$LlamaCppDir = [IO.Path]::GetFullPath($LlamaCppDir)
$LaunchersDir = [IO.Path]::GetFullPath($LaunchersDir)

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
Write-Host ''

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

    if (-not $UseCurl) {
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
        if (-not $Curl) {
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
            $CurlArgs = @('--fail', '--location', '--retry', '5', '--retry-delay', '5', '--output', $Dest)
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

if (-not $SkipLauncher) {
    if (-not (Test-Path -LiteralPath $LauncherSrc -PathType Leaf)) { throw "Launcher template missing: $LauncherSrc" }
    if (-not (Test-Path -LiteralPath $ShimSrc -PathType Leaf)) { throw "shim.js missing: $ShimSrc" }

    New-Item -ItemType Directory -Force -Path $LaunchersDir | Out-Null

    if ((Test-Path -LiteralPath $LauncherDst -PathType Leaf) -and -not $Force) {
        Write-Host "Keeping existing launcher (use -Force to overwrite): $LauncherDst"
    } else {
        $Text = Get-Content -LiteralPath $LauncherSrc -Raw
        $Text = $Text.Replace('if not defined LLAMACPP set "LLAMACPP=%USERPROFILE%\llamacpp"', 'if not defined LLAMACPP set "LLAMACPP=' + $LlamaCppDir + '"')
        $Text = $Text.Replace('if not defined MODELDIR set "MODELDIR=%USERPROFILE%\models\qwen4-35b-a3b"', 'if not defined MODELDIR set "MODELDIR=' + $ModelDir + '"')
        Set-Content -LiteralPath $LauncherDst -Value $Text -Encoding ASCII
        Write-Host "Installed launcher: $LauncherDst"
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
Write-Host "  1. Put a llama.cpp Windows build's llama-server.exe in $LlamaCppDir"
Write-Host '     (or set LLAMACPP to the folder that contains it).'
if ($SkipLauncher) {
    Write-Host "  2. Copy start-llamacpp-qwen4-tuned.cmd and shim.js from $PSScriptRoot"
    Write-Host "     into $LaunchersDir."
} else {
    Write-Host '  2. Open Appello Harness -> More -> Local Launchers and start'
    Write-Host '     "start-llamacpp-qwen4-tuned". You can also run it directly:'
    Write-Host "     $LauncherDst"
}
Write-Host '  3. In Appello Settings -> Models, the Ollama provider should now list'
Write-Host '     qwen4-35b-a3b-uncensored through the shim on 127.0.0.1:11434.'
Write-Host ''
Write-Host 'Done.' -ForegroundColor Green
