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

  # 1.9.9: Swift-Qwen4 256K MTP Vision launcher/preset and CUDA-first setup.
  $setupPath = Join-Path $examples "setup-qwen4.ps1"
  $setupText = Get-Content -LiteralPath $setupPath -Raw
  foreach ($needle in @(
      "akumaburn/Swift-Qwen4-35B-A3B-LiberShift-MACaQ-GGUF",
      "ukisai/Swift-Qwen4-35B-A3B",
      "Swift-Qwen4-35B-A3B-LiberShift-MACaQ-R-Q3_K_M.gguf",
      "mmproj-Swift-Qwen4-35B-A3B-LiberShift-F16.gguf",
      "29472646432", "899283584",
      "[string]`$LlamaCppBackend = 'cuda-13.5'",
      "start-llamacpp-qwen4-256k-mtp.cmd", "qwen4-256k-mtp.ini",
      "ggml-cuda.dll", "cudart64_")) {
    if (-not $setupText.Contains($needle)) { throw "setup-qwen4.ps1 is missing expected content: $needle" }
  }
  if ($setupText -match 'OpenUncensored|mtp-Qwen4-35B-A3B-Uncensored') { throw "setup-qwen4.ps1 still references the old three-file model" }
  if ($setupText -notmatch "cuda-13\.5") { throw "setup default CUDA backend missing" }

  $launcherPath = Join-Path $examples "start-llamacpp-qwen4-256k-mtp.cmd"
  $presetPath = Join-Path $examples "qwen4-256k-mtp.ini"
  $launcherText = Get-Content -LiteralPath $launcherPath -Raw
  $presetText = Get-Content -LiteralPath $presetPath -Raw
  foreach ($needle in @("PORT=8080", "Swift-Qwen4-35B-A3B-LiberShift-MACaQ-R-Q3_K_M.gguf",
      "mmproj-Swift-Qwen4-35B-A3B-LiberShift-F16.gguf", "--models-preset", "--host 127.0.0.1",
      "--port %PORT%", 'start "Qwen4 256K MTP Vision" /wait', "ggml-cuda.dll", "cudart64_")) {
    if (-not $launcherText.Contains($needle)) { throw "new launcher is missing: $needle" }
  }
  if ($launcherText -match '(?i)--model\s+"?%MODEL%|--mmproj\s+"?%MMPROJ%') { throw "new launcher must run in router mode without -m/--mmproj flags" }
  foreach ($line in @(
      '[Swift-Qwen4-35B-A3B-256K-MTP-Vision]', 'c = 262144', 'np = 1', 'ngl = 99', 'fa = on',
      'cache-type-k = q8_0', 'cache-type-v = q8_0', 'spec-type = draft-mtp', 'spec-draft-n-max = 2',
      'spec-draft-type-k = q8_0', 'spec-draft-type-v = q8_0', 'mmproj-offload = false',
      'load-on-startup = true')) {
    if (-not ($presetText -split "`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ -eq $line })) {
      throw "preset template is missing: $line"
    }
  }

  $installed = Join-Path $base "installed-launchers"
  $dryModelDir = Join-Path $base "model space"
  $dryLlamaDir = Join-Path $base "llama space"
  # setup-qwen4.ps1 normalizes its paths with [IO.Path]::GetFullPath, which
  # expands 8.3 short paths (GitHub runners keep TEMP in short form). Normalize
  # the expected paths the same way so the literal comparison holds on both.
  $dryModelDir = [IO.Path]::GetFullPath($dryModelDir)
  $dryLlamaDir = [IO.Path]::GetFullPath($dryLlamaDir)
  # Call setup-qwen4.ps1 in-process with & so its variables and settings stay in
  # its own scope and space-containing paths survive every shell handoff. A
  # failing run must fail the test.
  $hfPrev = $env:HF_HUB_DISABLE_PROGRESS_BARS
  try {
    & $setupPath -SkipDownload -SkipLlamaCpp -NoProgress -LaunchersDir $installed -ModelDir $dryModelDir -LlamaCppDir $dryLlamaDir | Out-Null
  } catch {
    throw "setup-qwen4.ps1 dry run failed: $($_.Exception.Message)"
  } finally {
    $env:HF_HUB_DISABLE_PROGRESS_BARS = $hfPrev
  }
  $instLauncherPath = Join-Path $installed "start-llamacpp-qwen4-256k-mtp.cmd"
  $instPresetPath = Join-Path $installed "qwen4-256k-mtp.ini"
  if (-not (Test-Path -LiteralPath $instLauncherPath)) { throw "launcher was not installed at $instLauncherPath" }
  if (-not (Test-Path -LiteralPath $instPresetPath)) { throw "preset was not installed at $instPresetPath" }
  $instLauncher = Get-Content -LiteralPath $instLauncherPath -Raw
  $instPreset = Get-Content -LiteralPath $instPresetPath -Raw
  if (-not $instLauncher.Contains("LLAMACPP=$dryLlamaDir")) {
    throw "installed launcher did not get the llama.cpp path '$dryLlamaDir'. Launcher: $instLauncher"
  }
  if (-not $instLauncher.Contains("MODELDIR=$dryModelDir")) {
    throw "installed launcher did not get the model path '$dryModelDir'. Launcher: $instLauncher"
  }
  if ($instLauncher.Contains('__LLAMACPP__') -or $instLauncher.Contains('__MODELDIR__')) { throw "installed launcher still has placeholders" }
  $instModel = (Join-Path $dryModelDir "Swift-Qwen4-35B-A3B-LiberShift-MACaQ-R-Q3_K_M.gguf").Replace('\', '/')
  $instMmproj = (Join-Path $dryModelDir "mmproj-Swift-Qwen4-35B-A3B-LiberShift-F16.gguf").Replace('\', '/')
  if (-not $instPreset.Contains("model = $instModel")) { throw "installed preset model path mismatch: $instPreset" }
  if (-not $instPreset.Contains("mmproj = $instMmproj")) { throw "installed preset mmproj path mismatch: $instPreset" }
  if ($instPreset.Contains('__MODEL__') -or $instPreset.Contains('__MMPROJ__')) { throw "installed preset still has placeholders" }
  if (-not (Test-Path -LiteralPath (Join-Path $installed "shim.js"))) { throw "shim.js was not installed" }
  if (Test-Path -LiteralPath (Join-Path $installed "start-llamacpp-qwen4-tuned.cmd")) { throw "new setup should not install the legacy adaptive launcher" }

  # install.ps1 migration: a managed launcher pinned to the stale 35598 port is
  # upgraded in place with a .bak backup, in a temp folder only. Custom ports
  # are never touched because setup only overwrites Appello-managed launchers.
  $migDir = Join-Path $base "migration-launchers"
  New-Item -ItemType Directory -Force -Path $migDir | Out-Null
  $migLauncher = Join-Path $migDir "start-llamacpp-qwen4-256k-mtp.cmd"
  $migText = $launcherText.Replace('PORT=8080', 'PORT=35598')
  [IO.File]::WriteAllText($migLauncher, $migText)
  try {
    & $setupPath -SkipDownload -SkipLlamaCpp -NoProgress -LaunchersDir $migDir -ModelDir $dryModelDir -LlamaCppDir $dryLlamaDir | Out-Null
  } catch {
    throw "setup-qwen4.ps1 migration run failed: $($_.Exception.Message)"
  } finally {
    $env:HF_HUB_DISABLE_PROGRESS_BARS = $hfPrev
  }
  $migAfter = Get-Content -LiteralPath $migLauncher -Raw
  if (-not $migAfter.Contains("PORT=8080")) { throw "migration did not move the managed launcher to port 8080" }
  if ($migAfter.Contains("PORT=35598")) { throw "managed launcher still pins port 35598" }
  if (-not (Test-Path -LiteralPath ($migLauncher + ".bak"))) { throw "migration did not keep a .bak of the old launcher" }
  if (-not (Get-Content -LiteralPath ($migLauncher + ".bak") -Raw).Contains("PORT=35598")) { throw "migration backup lost the 35598 port" }

  Write-Output "qwen4 adaptive profile + 1.9.11 launcher regression: OK"
}
finally {
  if (Test-Path -LiteralPath $base) { Remove-Item -LiteralPath $base -Recurse -Force }
}
