#Requires -Version 5.1
<#
.SYNOPSIS
  Installs the Appello Harness payload on this Windows machine.

.DESCRIPTION
  Verifies manifest.json hashes, copies the pi runtime + settings + extensions
  into %USERPROFILE%\.pi\agent, skills into %USERPROFILE%\.agents\skills and
  the pi-remote project to -RemoteDir, fills in the path placeholders, checks
  Node.js >= 22.19 (offers winget install), runs npm ci when node_modules was
  not shipped, adds the pi bin folder to the user PATH and creates shortcuts.

  Runs from the extracted archive directly or is launched by AppelloHarness-Setup.exe.
#>
param(
  [string]$Source = $PSScriptRoot,
  [string]$AgentDir = (Join-Path $env:USERPROFILE ".pi\agent"),
  [string]$SkillsDir = (Join-Path $env:USERPROFILE ".agents\skills"),
  [string]$RemoteDir = (Join-Path $env:USERPROFILE "pi-remote"),
  [switch]$Force,
  [switch]$NpmInstall,
  [switch]$NoNodeInstall,
  [switch]$SkipSystemChanges,
  [switch]$Quiet
)

$ErrorActionPreference = "Stop"
$Version = "0.0.0"
$script:Failures = 0

function Say([string]$msg) { if (-not $Quiet) { Write-Host $msg } }

function LongPath([string]$p) {
  if ($p.Length -ge 240 -and -not $p.StartsWith("\\?\")) { return "\\?\" + $p }
  return $p
}

function Find-Payload([string]$root) {
  if (Test-Path (Join-Path $root "manifest.json")) { return (Resolve-Path $root).Path }
  $nested = Join-Path $root "appello-harness"
  if (Test-Path (Join-Path $nested "manifest.json")) { return (Resolve-Path $nested).Path }
  if (Test-Path (Join-Path $root "remote\installer\install.ps1")) {
    $parent = Split-Path $root -Parent
    if (Test-Path (Join-Path $parent "manifest.json")) { return $parent }
  }
  throw "manifest.json not found under $root - extract the whole archive first"
}

function Resolve-Source([string]$source) {
  $candidates = @(
    $source,
    (Join-Path $env:LOCALAPPDATA "AppelloHarness\payload"),
    (Join-Path $PSScriptRoot ".."),
    $PSScriptRoot
  )
  foreach ($c in $candidates) {
    if ($c -and (Test-Path $c)) {
      try { return (Find-Payload $c) } catch { }
    }
  }
  throw "payload not found (looked in: $($candidates -join ', '))"
}

function Normalize-Path([string]$p, [string]$base) {
  if ([IO.Path]::IsPathRooted($p)) { return [IO.Path]::GetFullPath($p) }
  return [IO.Path]::GetFullPath((Join-Path $base $p))
}

$Payload = Resolve-Source $Source
$manifest = Get-Content -Raw (Join-Path $Payload "manifest.json") | ConvertFrom-Json
$Version = [string]$manifest.piVersion

Say "Appello Harness installer (pi $Version, mode $($manifest.mode))"
Say "payload: $Payload"
Say "agent:   $AgentDir"
Say "remote:  $RemoteDir"

# ---- 1. verify manifest hashes -------------------------------------------------
Say "verifying files..."
$bad = 0
foreach ($item in $manifest.files) {
  $fp = Join-Path $Payload $item.path
  if (-not (Test-Path -LiteralPath $fp)) { Write-Host "  missing: $($item.path)"; $bad++; continue }
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $fp).Hash.ToLowerInvariant()
  if ($hash -ne $item.sha256) { Write-Host "  hash mismatch: $($item.path)"; $bad++ }
  if ($bad -gt 20) { break }
}
if ($bad -gt 0) { throw "manifest verification failed ($bad problem(s))" }
Say "  ok ($($manifest.files.Count) files)"

# ---- 2. placeholder map ---------------------------------------------------------
$home_ = $env:USERPROFILE.TrimEnd('\')
$remote = $RemoteDir.TrimEnd('\')
$piEnv = Split-Path $remote -Parent

function PathForms([string]$p) {
  return @{
    WIN  = $p
    FWD  = $p.Replace('\', '/')
    JSON = $p.Replace('\', '\\')
  }
}

$map = @{ "{{USER}}" = $env:USERNAME }
foreach ($pair in @(@("HOME", $home_), @("REMOTE", $remote), @("PI_ENV", $piEnv))) {
  $f = PathForms $pair[1]
  $map["{{$($pair[0])_WIN}}"] = $f.WIN
  $map["{{$($pair[0])_FWD}}"] = $f.FWD
  $map["{{$($pair[0])_JSON}}"] = $f.JSON
}

$textExt = @('.json', '.ts', '.js', '.mjs', '.cjs', '.html', '.md', '.bat', '.cmd', '.ps1', '.xml', '.java', '.txt', '.yaml', '.yml', '.css', '.svg', '.properties')

function Copy-Section([string]$srcRoot, [string]$dstRoot, [string[]]$preserveRel) {
  $copied = 0; $kept = 0
  if (-not (Test-Path -LiteralPath $srcRoot)) { return @{ copied = 0; kept = 0 } }
  $srcFull = (Resolve-Path $srcRoot).Path
  foreach ($file in [IO.Directory]::EnumerateFiles($srcFull, "*", [IO.SearchOption]::AllDirectories)) {
    $rel = $file.Substring($srcFull.Length).TrimStart('\')
    $relKey = $rel.Replace('/', '\')
    $dst = Join-Path $dstRoot $rel
    # A reinstall must refresh the app's runtime files (extension, terminal,
    # web UI, desktop exe), otherwise the old extension keeps serving a new
    # web index and asset routes such as /vendor/xterm.js 404.
    if ((Test-Path -LiteralPath (LongPath $dst)) -and ($preserveRel -contains $relKey)) { $kept++; continue }
    $dir = Split-Path $dst -Parent
    [IO.Directory]::CreateDirectory((LongPath $dir)) | Out-Null
    [IO.File]::Copy((LongPath $file), (LongPath $dst), $true)
    $copied++
  }
  return @{ copied = $copied; kept = $kept }
}

function Rewrite-Placeholders([string]$root) {
  if (-not (Test-Path -LiteralPath $root)) { return 0 }
  $changed = 0
  $rootFull = (Resolve-Path $root).Path
  foreach ($file in [IO.Directory]::EnumerateFiles($rootFull, "*", [IO.SearchOption]::AllDirectories)) {
    if ($file -match '\\node_modules\\') { continue }
    $ext = [IO.Path]::GetExtension($file).ToLowerInvariant()
    if ($textExt -notcontains $ext) { continue }
    try { $text = [IO.File]::ReadAllText($file, [Text.Encoding]::UTF8) } catch { continue }
    $new = $text
    foreach ($k in $map.Keys) { if ($new.Contains($k)) { $new = $new.Replace($k, $map[$k]) } }
    if ($new -ne $text) {
      [IO.File]::WriteAllText($file, $new, (New-Object Text.UTF8Encoding($false)))
      $changed++
    }
  }
  return $changed
}

Say "copying files..."
$agentPreserve = @(
  "auth.json", "pi-remote-token", "settings.json", "models.json", "keybindings.json",
  "pi-crew.json", "pi-auto-compact.json", "pi-vcc-config.json", "web-search.json",
  "team-templates.json"
)
$r1 = Copy-Section (Join-Path $Payload "pi\agent") $AgentDir $agentPreserve
Say "  agent: $($r1.copied) copied, $($r1.kept) kept"
$r2 = Copy-Section (Join-Path $Payload "skills") $SkillsDir @()
Say "  skills: $($r2.copied) copied, $($r2.kept) kept"
$r3 = Copy-Section (Join-Path $Payload "remote") $RemoteDir @()
Say "  remote: $($r3.copied) copied, $($r3.kept) kept"

$rewritten = (Rewrite-Placeholders $AgentDir) + (Rewrite-Placeholders $SkillsDir) + (Rewrite-Placeholders $RemoteDir)
Say "  placeholders filled in: $rewritten files"

$desktopExe = Join-Path $RemoteDir "desktop\AppelloHarness.exe"
if (-not (Test-Path -LiteralPath $desktopExe)) {
  throw "desktop app missing from payload: desktop\AppelloHarness.exe"
}

# Install the managed 256K MTP Vision Qwen4 launcher during normal app
# updates when an older Appello-managed launcher is present and no new
# launcher exists yet. Custom launchers are never touched.
function Get-LauncherSetting([string]$text, [string]$name) {
  $pattern = '(?im)^\s*(?:if not defined ' + [regex]::Escape($name) + ' )?set "' + [regex]::Escape($name) + '=([^"]*)"'
  $m = [regex]::Match($text, $pattern)
  if ($m.Success) { return $m.Groups[1].Value }
  return $null
}
$launchersDir = Join-Path $AgentDir "launchers"
$existingLauncher = Join-Path $launchersDir "start-llamacpp-qwen4-tuned.cmd"
$newLauncher = Join-Path $launchersDir "start-llamacpp-qwen4-256k-mtp.cmd"
$launcherSetup = Join-Path $RemoteDir "examples\qwen4-local\setup-qwen4.ps1"
# Migrate an Appello-managed launcher when the old adaptive one is present and
# no new launcher exists yet, or when the new launcher is Appello-managed but
# still pinned to the stale 35598 port from 1.9.9. Custom ports are left alone:
# setup-qwen4.ps1 only overwrites launchers carrying the managed marker.
$stalePortLauncher = $false
if ((Test-Path -LiteralPath $newLauncher) -and (Test-Path -LiteralPath $launcherSetup)) {
  $newLauncherText = Get-Content -LiteralPath $newLauncher -Raw
  if ($newLauncherText -match 'Appello managed Qwen4 launcher' -and
      (Get-LauncherSetting $newLauncherText 'PORT') -eq '35598') {
    $stalePortLauncher = $true
  }
}
$migrateOldLauncher = (Test-Path -LiteralPath $existingLauncher) -and -not (Test-Path -LiteralPath $newLauncher)
if (($migrateOldLauncher -or $stalePortLauncher) -and (Test-Path -LiteralPath $launcherSetup)) {
  try {
    $launcherArgs = @(
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $launcherSetup,
      '-SkipDownload', '-SkipLlamaCpp', '-NoProgress',
      '-LaunchersDir', $launchersDir
    )
    $sourceText = $null
    if ($stalePortLauncher) {
      $sourceText = $newLauncherText
    } elseif (Test-Path -LiteralPath $existingLauncher) {
      $sourceText = Get-Content -LiteralPath $existingLauncher -Raw
    }
    if ($sourceText -and $sourceText -match 'Appello managed Qwen4 launcher|Qwen4-35B-A3B -- (TUNED|ADAPTIVE) launcher') {
      $llamaCppDir = Get-LauncherSetting $sourceText 'LLAMACPP'
      $modelDir = Get-LauncherSetting $sourceText 'MODELDIR'
      if ($llamaCppDir) { $llamaCppDir = [Environment]::ExpandEnvironmentVariables($llamaCppDir) }
      if ($modelDir) { $modelDir = [Environment]::ExpandEnvironmentVariables($modelDir) }
      if ($llamaCppDir) { $launcherArgs += @('-LlamaCppDir', $llamaCppDir) }
      if ($modelDir) { $launcherArgs += @('-ModelDir', $modelDir) }
    }
    $migrationOutput = & powershell.exe @launcherArgs 2>&1
    if ($LASTEXITCODE -eq 0) {
      Say "  Qwen4 256K MTP Vision launcher installed on port 8080 (previous launcher kept)"
      Say "  Set the llama.cpp URL to http://127.0.0.1:8080 and restart Appello Harness."
    } else {
      Say "  warning: Qwen4 launcher setup exited with code $LASTEXITCODE"
      $migrationOutput | Select-Object -Last 3 | ForEach-Object { Say "    $_" }
    }
  } catch {
    Say "  warning: Qwen4 launcher setup skipped: $($_.Exception.Message)"
  }
}

$authFile = Join-Path $AgentDir "auth.json"
if (-not (Test-Path -LiteralPath $authFile)) {
  [IO.File]::WriteAllText($authFile, "{}\n", (New-Object Text.UTF8Encoding($false)))
}

# ---- 3. Node.js ----------------------------------------------------------------
function Get-NodeVersion {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { return $null }
  try {
    $v = (& $node.Source --version 2>$null).Trim()
    if ($v -match '^v(\d+)\.(\d+)') { return @{ Major = [int]$Matches[1]; Minor = [int]$Matches[2]; Text = $v } }
  } catch { }
  return $null
}

$node = Get-NodeVersion
if (-not $node -or $node.Major -lt 22 -or ($node.Major -eq 22 -and $node.Minor -lt 19)) {
  Say "Node.js 22.19+ is required (found: $(if ($node) { $node.Text } else { 'none' }))"
  if ($NoNodeInstall) { throw "Node.js missing - install it from https://nodejs.org and run this installer again" }
  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if (-not $winget) { throw "Node.js missing and winget is unavailable - install Node.js 22.19+ from https://nodejs.org then rerun" }
  Say "  installing Node.js LTS via winget..."
  & winget install --id OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements | Out-Null
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
  $node = Get-NodeVersion
  if (-not $node -or $node.Major -lt 22) { throw "Node.js install did not produce node >= 22.19 - install it manually and rerun" }
  Say "  node $($node.Text) ready"
} else {
  Say "node $($node.Text) ok"
}

# ---- 4. npm packages ------------------------------------------------------------
$npmDir = Join-Path $AgentDir "npm"
if ($NpmInstall -or (-not (Test-Path (Join-Path $npmDir "node_modules")))) {
  if (Test-Path (Join-Path $npmDir "package.json")) {
    Say "installing npm packages (npm ci --omit=dev)..."
    Push-Location $npmDir
    try { & npm ci --omit=dev | Out-Null; if ($LASTEXITCODE -ne 0) { throw "npm ci failed in $npmDir" } }
    finally { Pop-Location }
    Say "  npm packages installed"
  }
}

# pi-auto-compact 1.4.0 supports only one global threshold. Appello ships a
# patched copy that adds per-model thresholds (the Model menu's Compact
# threshold row) and allows a 15% floor for large-context models. The npm
# package stays pinned to 1.4.0, so reapply the patch after every install or
# npm ci instead of relying on whatever node_modules currently contains.
$autoCompactPatch = Join-Path $RemoteDir "patches\pi-auto-compact\auto-compact.ts"
$autoCompactDest = Join-Path $AgentDir "npm\node_modules\pi-auto-compact\extensions\auto-compact.ts"
if ((Test-Path -LiteralPath $autoCompactPatch) -and (Test-Path -LiteralPath (Split-Path $autoCompactDest -Parent))) {
  Copy-Item -LiteralPath $autoCompactPatch -Destination $autoCompactDest -Force
  Say "  pi-auto-compact patched for per-model thresholds"
}

# ---- 5. user PATH ---------------------------------------------------------------
if (-not $SkipSystemChanges) {
$binDir = Join-Path $AgentDir "bin"
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not $userPath) { $userPath = "" }
$parts = @($userPath.Split(';') | Where-Object { $_ -ne "" })
if (-not ($parts | Where-Object { $_.TrimEnd('\').ToLowerInvariant() -eq $binDir.TrimEnd('\').ToLowerInvariant() })) {
  $newPath = (@($parts) + $binDir) -join ';'
  [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
  Say "  added to user PATH: $binDir"
} else {
  Say "  user PATH already has $binDir"
}
if (-not (($env:Path -split ';') | Where-Object { $_.TrimEnd('\').ToLowerInvariant() -eq $binDir.TrimEnd('\').ToLowerInvariant() })) {
  $env:Path = "$env:Path;$binDir"
}
} else {
  Say "  skipping user PATH changes (-SkipSystemChanges)"
}

# ---- 6. shortcuts + uninstaller entry -------------------------------------------
if (-not $SkipSystemChanges) {
$runBat = Join-Path $RemoteDir "run.bat"
$desktopExe = Join-Path $RemoteDir "desktop\AppelloHarness.exe"
$shell = New-Object -ComObject WScript.Shell
function New-Shortcut([string]$lnk, [string]$target, [string]$args_, [string]$workdir, [string]$icon) {
  $s = $shell.CreateShortcut($lnk)
  $s.TargetPath = $target
  $s.Arguments = $args_
  $s.WorkingDirectory = $workdir
  if ($icon) { $s.IconLocation = $icon }
  $s.Save()
}
if (Test-Path -LiteralPath $desktopExe) {
  $desktop = [Environment]::GetFolderPath("Desktop")
  $startMenu = Join-Path ([Environment]::GetFolderPath("Programs")) "Appello Harness"
  New-Item -ItemType Directory -Force -Path $startMenu | Out-Null
  New-Shortcut (Join-Path $desktop "Appello Harness.lnk") $desktopExe "" $RemoteDir "$desktopExe,0"
  New-Shortcut (Join-Path $startMenu "Appello Harness.lnk") $desktopExe "" $RemoteDir "$desktopExe,0"
  Say "  shortcuts created for the desktop app (Desktop, Start Menu)"
} elseif (Test-Path -LiteralPath $runBat) {
  $cmdExe = Join-Path $env:SystemRoot "System32\cmd.exe"
  $args_ = "/c ""$runBat"""
  $desktop = [Environment]::GetFolderPath("Desktop")
  $startMenu = Join-Path ([Environment]::GetFolderPath("Programs")) "Appello Harness"
  New-Item -ItemType Directory -Force -Path $startMenu | Out-Null
  New-Shortcut (Join-Path $desktop "Appello Harness.lnk") $cmdExe $args_ $RemoteDir ""
  New-Shortcut (Join-Path $startMenu "Appello Harness.lnk") $cmdExe $args_ $RemoteDir ""
  Say "  shortcuts created (Desktop, Start Menu)"
}

$uninstallDir = Join-Path $env:LOCALAPPDATA "AppelloHarness"
New-Item -ItemType Directory -Force -Path $uninstallDir | Out-Null
$uninstallSrc = Join-Path $RemoteDir "installer\uninstall.ps1"
$uninstallDst = Join-Path $uninstallDir "uninstall.ps1"
if (Test-Path -LiteralPath $uninstallSrc) { Copy-Item -LiteralPath $uninstallSrc -Destination $uninstallDst -Force }
$agentInfo = @{
  Version     = $Version
  AgentDir    = $AgentDir
  RemoteDir   = $RemoteDir
  SkillsDir   = $SkillsDir
  InstalledAt = (Get-Date).ToString("o")
} | ConvertTo-Json
[IO.File]::WriteAllText((Join-Path $uninstallDir "install.json"), $agentInfo, (New-Object Text.UTF8Encoding($false)))
$regPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\AppelloHarness"
New-Item -Path $regPath -Force | Out-Null
Set-ItemProperty -Path $regPath -Name "DisplayName" -Value "Appello Harness"
Set-ItemProperty -Path $regPath -Name "DisplayVersion" -Value ([string]$manifest.piVersion)
Set-ItemProperty -Path $regPath -Name "InstallLocation" -Value $RemoteDir
Set-ItemProperty -Path $regPath -Name "Publisher" -Value "Appello Harness"
if (Test-Path -LiteralPath $uninstallDst) {
  Set-ItemProperty -Path $regPath -Name "UninstallString" -Value "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$uninstallDst`""
} else {
  Set-ItemProperty -Path $regPath -Name "UninstallString" -Value "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$RemoteDir\installer\uninstall.ps1`""
}
$icon = if (Test-Path -LiteralPath $desktopExe) { "$desktopExe,0" } else { "" }
if ($icon) { Set-ItemProperty -Path $regPath -Name "DisplayIcon" -Value $icon }

$uninstallScript = if (Test-Path -LiteralPath $uninstallDst) { $uninstallDst } else { Join-Path $RemoteDir "installer\uninstall.ps1" }
$uninstallArgs = "-NoProfile -ExecutionPolicy Bypass -File `"$uninstallScript`""
$powershellExe = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
$startMenu = Join-Path ([Environment]::GetFolderPath("Programs")) "Appello Harness"
New-Item -ItemType Directory -Force -Path $startMenu | Out-Null
New-Shortcut (Join-Path $startMenu "Uninstall Appello Harness.lnk") $powershellExe $uninstallArgs $RemoteDir $icon
New-Shortcut (Join-Path $RemoteDir "Uninstall Appello Harness.lnk") $powershellExe $uninstallArgs $RemoteDir $icon
Say "  uninstaller shortcuts created (Start Menu, main folder)"
} else {
  Say "  skipping shortcuts and uninstaller entry (-SkipSystemChanges)"
}

# ---- 7. smoke test --------------------------------------------------------------
$launcher = Join-Path $AgentDir "bin\pi-launcher.js"
if ((Test-Path -LiteralPath $launcher) -and (Get-Command node -ErrorAction SilentlyContinue)) {
  try {
    $ver = (& node $launcher --version 2>$null).Trim()
    Say "  pi runtime check: $ver"
  } catch { Say "  pi runtime check skipped: $($_.Exception.Message)" }
}

Say ""
Say "Appello Harness installed."
Say "  1. open a NEW terminal (PATH changed) and run:  pi"
Say "  2. or double-click the 'Appello Harness' shortcut (desktop app: $desktopExe)"
Say "  3. login with /login when your provider needs a key"
Say "  4. local models are discovered automatically from a running Ollama server (OLLAMA_HOST, default 127.0.0.1:11434)"
exit 0
