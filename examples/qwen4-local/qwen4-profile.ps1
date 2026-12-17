#Requires -Version 5.1
#
# Builds a Qwen4-35B-A3B runtime profile from the detected GPU/VRAM/RAM.
# The launcher calls this with -EmitCmd; any variable already present in the
# environment (user override) is left alone. A JSON copy is written to
# %LOCALAPPDATA%\AppelloHarness\qwen4-profile.json for inspection.

param(
    [switch]$EmitCmd,
    [switch]$JsonOnly,
    [switch]$NoWrite,
    [string]$ProfilePath = '',
    [string]$OutFile = '',
    [int]$VramOverrideMB = 0,
    [string]$GpuNameOverride = '',
    [string]$GpuVendorOverride = ''
)

$ErrorActionPreference = 'Stop'
$Hw = [pscustomobject]@{
    GpuName = ''
    GpuVendor = 'None'
    VramMb = 0
    ComputeCapability = $null
    DriverVersion = ''
    RamGb = 0
    CpuThreads = 0
    Source = 'none'
}
try {
    . (Join-Path $PSScriptRoot 'qwen4-hardware.ps1')
    $Hw = Get-Qwen4Hardware
} catch { }
if ($GpuNameOverride) {
    $Hw.GpuName = $GpuNameOverride
    if (-not $GpuVendorOverride) { $Hw.GpuVendor = Get-Qwen4GpuVendor -Name $GpuNameOverride }
}
if ($GpuVendorOverride) { $Hw.GpuVendor = $GpuVendorOverride }

$ModelName = 'Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf'
$ModelDir = if ($env:MODELDIR) { $env:MODELDIR } else { Join-Path $env:USERPROFILE 'models\qwen4-35b-a3b' }
$LlamaDir = if ($env:LLAMACPP) { $env:LLAMACPP } else { Join-Path $env:USERPROFILE 'llamacpp' }
$ModelPath = Join-Path $ModelDir $ModelName
$MtpPath = if ($env:MTPFILE) { $env:MTPFILE } else { Join-Path $ModelDir 'mtp-Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf' }
$MmprojPath = if ($env:MMPROJ) { $env:MMPROJ } else { Join-Path $ModelDir 'mmproj-Qwen4-35B-A3B-Uncensored-BF16.gguf' }

$GgmlDlls = @()
try {
    $GgmlDlls = @(Get-ChildItem -LiteralPath $LlamaDir -Filter 'ggml-*.dll' -File -ErrorAction SilentlyContinue)
} catch { }
$HasAnyGgml = $GgmlDlls.Count -gt 0
$HasCuda = @($GgmlDlls | Where-Object { $_.Name -match '(?i)cuda' }).Count -gt 0
$HasVulkan = @($GgmlDlls | Where-Object { $_.Name -match '(?i)vulkan' }).Count -gt 0

$VramMb = if ($VramOverrideMB -gt 0) { $VramOverrideMB } else { [int]$Hw.VramMb }
$VramGb = $VramMb / 1024.0
$GpuUsable = $false
$Backend = 'cpu'
if ($VramMb -ge 6144 -and $Hw.GpuName) {
    if ($HasAnyGgml) {
        if ($Hw.GpuVendor -eq 'NVIDIA' -and $HasCuda) {
            $GpuUsable = $true
            $Backend = 'cuda'
        } elseif ($HasVulkan) {
            $GpuUsable = $true
            $Backend = 'vulkan'
        }
    } else {
        $GpuUsable = $true
        if ($Hw.GpuVendor -eq 'NVIDIA') { $Backend = 'cuda' }
        elseif ($Hw.GpuVendor -eq 'AMD' -or $Hw.GpuVendor -eq 'Intel') { $Backend = 'vulkan' }
        else { $Backend = 'gpu' }
    }
}

$Ctx = 4096
$Ncmoe = 0
$GpuLayers = 0
$Batch = 256
$Ubatch = 128
$Spec = 0
$Drafts = 0
$Vision = 0
$Kv = 'q8_0'

if ($GpuUsable) {
    $GpuLayers = 99
    # Calibrated from the 24 GB (NCMOE=8) baseline: each extra CPU MoE layer
    # frees roughly 0.55 GB. NCMOE=8 is the tuned starting point on a 3090.
    $Ncmoe = 8 + [int][Math]::Ceiling([Math]::Max(0.0, 24.0 - $VramGb) / 0.55)
    if ($Ncmoe -gt 48) { $Ncmoe = 48 }
    if ($Ncmoe -lt 8) { $Ncmoe = 8 }

    if ($VramGb -ge 22) { $Ctx = 65536; $Batch = 2048; $Ubatch = 512 }
    elseif ($VramGb -ge 16) { $Ctx = 32768; $Batch = 1024; $Ubatch = 256 }
    elseif ($VramGb -ge 12) { $Ctx = 16384; $Batch = 1024; $Ubatch = 256 }
    elseif ($VramGb -ge 8) { $Ctx = 8192; $Batch = 512; $Ubatch = 128 }
    else { $Ctx = 4096; $Batch = 512; $Ubatch = 128 }

    # MTP and vision cost VRAM on top of the model; keep them on the cards
    # where they fit and let the user override with SPEC=1 / the vision arg.
    if ($VramGb -ge 20 -and (Test-Path -LiteralPath $MtpPath)) { $Spec = 1; $Drafts = 1 }
    if ($VramGb -ge 12 -and (Test-Path -LiteralPath $MmprojPath)) { $Vision = 1 }
}

$Defaults = [ordered]@{
    CTX = [string]$Ctx
    NCMOE = [string]$Ncmoe
    GPULAYERS = [string]$GpuLayers
    KV = $Kv
    DRAFTS = [string]$Drafts
    SPEC = [string]$Spec
    VISION = [string]$Vision
    BATCH = [string]$Batch
    UBATCH = [string]$Ubatch
}
$Effective = [ordered]@{}
foreach ($Name in $Defaults.Keys) {
    $Existing = [Environment]::GetEnvironmentVariable($Name)
    if ([string]::IsNullOrWhiteSpace($Existing)) { $Effective[$Name] = $Defaults[$Name] }
    else { $Effective[$Name] = $Existing }
}

$ModelSizeGb = 33.5
try {
    if (Test-Path -LiteralPath $ModelPath) {
        $ModelSizeGb = [math]::Round((Get-Item -LiteralPath $ModelPath).Length / 1GB, 1)
    }
} catch { }
$RequiredRamGb = [math]::Round([math]::Max(0.0, $ModelSizeGb - $VramGb) + 6.0, 1)

$GpuLabel = if ($Hw.GpuName) { $Hw.GpuName } else { 'No GPU detected' }
if ($GpuUsable) {
    $ModeLabel = $Backend.ToUpperInvariant() + ' on ' + $GpuLabel + ' ' + ([math]::Round($VramGb, 1)) + 'GB'
} else {
    $ModeLabel = 'CPU fallback (' + $GpuLabel + ')'
}
$Note = $ModeLabel + ' | ctx ' + $Effective.CTX + ', NCMOE ' + $Effective.NCMOE +
    ', GPU layers ' + $Effective.GPULAYERS + ', vision ' + $Effective.VISION + ', MTP ' + $Effective.SPEC
if ($Hw.RamGb -gt 0 -and $Hw.RamGb -lt $RequiredRamGb) {
    $Note += ' | low RAM: ' + $Hw.RamGb + 'GB, recommend ~' + $RequiredRamGb + 'GB'
}
$Note = $Note -replace '[&|<>^%!"()]', ' '
$Note = ($Note -replace '\s+', ' ').Trim()

$Lines = New-Object System.Text.StringBuilder
foreach ($Name in $Defaults.Keys) {
    if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($Name))) {
        [void]$Lines.AppendLine('set "' + $Name + '=' + $Effective[$Name] + '"')
    }
}
if ([string]::IsNullOrWhiteSpace($env:QWEN4_PROFILE_NOTE)) {
    [void]$Lines.AppendLine('set "QWEN4_PROFILE_NOTE=' + $Note + '"')
}

$Mode = if ($GpuUsable) { 'gpu' } else { 'cpu' }
$Data = [ordered]@{
    generatedAt = (Get-Date).ToString('o')
    gpu = [string]$Hw.GpuName
    vendor = [string]$Hw.GpuVendor
    vramMb = $VramMb
    computeCapability = $Hw.ComputeCapability
    driver = [string]$Hw.DriverVersion
    ramGb = $Hw.RamGb
    backend = $Backend
    mode = $Mode
    effective = $Effective
    note = $Note
}

if ($JsonOnly) {
    $Data | ConvertTo-Json -Depth 4
    return
}

if (-not $NoWrite) {
    try {
        $Target = if ($ProfilePath) { $ProfilePath } else {
            Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'AppelloHarness\qwen4-profile.json'
        }
        $Dir = Split-Path -Parent $Target
        if ($Dir) { New-Item -ItemType Directory -Force -Path $Dir | Out-Null }
        $Json = ($Data | ConvertTo-Json -Depth 4) + [Environment]::NewLine
        [IO.File]::WriteAllText($Target, $Json, (New-Object Text.UTF8Encoding($false)))
    } catch { }
}

if ($EmitCmd) {
    if ($OutFile) {
        [IO.File]::WriteAllText($OutFile, $Lines.ToString(), (New-Object Text.UTF8Encoding($false)))
    } else {
        foreach ($Line in ($Lines.ToString() -split "`r?`n")) {
            if ($Line) { Write-Output $Line }
        }
    }
    return
}

Write-Output $Note
