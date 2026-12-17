# Regression test for the adaptive Qwen4 launcher profile: a 3090 keeps its
# tuned profile, while 12 GB, 11 GB and sub-6 GB cards step down instead of
# inheriting 3090 settings.
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$examples = Join-Path $root "examples\qwen4-local"
$profile = Join-Path $examples "qwen4-profile.ps1"

foreach ($name in "qwen4-hardware.ps1", "qwen4-profile.ps1", "setup-qwen4.ps1") {
  $path = Join-Path $examples $name
  $tokens = $null
  $errors = $null
  [System.Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$errors) | Out-Null
  if ($errors) { throw "$name has a PowerShell parse error: $($errors[0].Message)" }
}

$base = Join-Path $env:TEMP ("qwen4-profile-test-" + [guid]::NewGuid().ToString("N"))
$llama = Join-Path $base "llamacpp"
$models = Join-Path $base "models"
try {
  New-Item -ItemType Directory -Force -Path $llama, $models | Out-Null
  [IO.File]::WriteAllText((Join-Path $llama "ggml-cuda.dll"), "test")
  [IO.File]::WriteAllText((Join-Path $llama "ggml-vulkan.dll"), "test")
  [IO.File]::WriteAllText((Join-Path $models "mmproj-Qwen4-35B-A3B-Uncensored-BF16.gguf"), "test")
  [IO.File]::WriteAllText((Join-Path $models "mtp-Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf"), "test")
  $env:LLAMACPP = $llama
  $env:MODELDIR = $models
  $env:MMPROJ = Join-Path $models "mmproj-Qwen4-35B-A3B-Uncensored-BF16.gguf"
  $env:MTPFILE = Join-Path $models "mtp-Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf"
  foreach ($name in "CTX", "NCMOE", "GPULAYERS", "KV", "DRAFTS", "SPEC", "VISION", "BATCH", "UBATCH", "QWEN4_PROFILE_NOTE") {
    Remove-Item "Env:$name" -ErrorAction SilentlyContinue
  }

  function Get-TestProfile([int]$vramMb, [string]$gpu, [string]$vendor) {
    $cmdFile = Join-Path $base "profile.cmd"
    & $profile -EmitCmd -NoWrite -OutFile $cmdFile -VramOverrideMB $vramMb -GpuNameOverride $gpu -GpuVendorOverride $vendor
    $lines = Get-Content -LiteralPath $cmdFile
    $map = @{}
    foreach ($line in @($lines)) {
      if ($line -match '^set "([^=]+)=(.*)"$') { $map[$Matches[1]] = $Matches[2] }
    }
    return $map
  }

  $rtx3090 = Get-TestProfile 24576 "NVIDIA GeForce RTX 3090" "NVIDIA"
  $rtx5070 = Get-TestProfile 12288 "NVIDIA GeForce RTX 5070" "NVIDIA"
  $gtx1080ti = Get-TestProfile 11264 "NVIDIA GeForce GTX 1080 Ti" "NVIDIA"
  $small = Get-TestProfile 4096 "Small GPU" "Other"

  if ($rtx3090.CTX -ne "65536" -or $rtx3090.NCMOE -ne "8" -or $rtx3090.SPEC -ne "1" -or $rtx3090.VISION -ne "1") {
    throw "3090 profile changed: $($rtx3090 | ConvertTo-Json -Compress)"
  }
  if ($rtx5070.CTX -ne "16384" -or $rtx5070.NCMOE -ne "30" -or $rtx5070.SPEC -ne "0" -or $rtx5070.VISION -ne "1") {
    throw "12 GB profile mismatch: $($rtx5070 | ConvertTo-Json -Compress)"
  }
  if ($gtx1080ti.CTX -ne "8192" -or $gtx1080ti.NCMOE -ne "32" -or $gtx1080ti.VISION -ne "0" -or $gtx1080ti.SPEC -ne "0") {
    throw "11 GB profile mismatch: $($gtx1080ti | ConvertTo-Json -Compress)"
  }
  if ($small.CTX -ne "4096" -or $small.NCMOE -ne "0" -or $small.GPULAYERS -ne "0") {
    throw "CPU fallback profile mismatch: $($small | ConvertTo-Json -Compress)"
  }
  Write-Output "qwen4 adaptive profile regression: OK"
}
finally {
  if (Test-Path -LiteralPath $base) { Remove-Item -LiteralPath $base -Recurse -Force }
}
