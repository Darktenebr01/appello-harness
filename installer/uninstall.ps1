#Requires -Version 5.1
<#
.SYNOPSIS
  Removes Appello Harness shortcuts, PATH entry, registry entry and payload.

.DESCRIPTION
  By default your data stays: ~/.pi/agent (settings, sessions, auth.json,
  token) and ~/.agents/skills. Pass -Purge to remove those too.
#>
param(
  [switch]$Purge,
  [switch]$Quiet
)

$ErrorActionPreference = "Stop"

function Say([string]$m) { if (-not $Quiet) { Write-Host $m } }

$infoPath = Join-Path $env:LOCALAPPDATA "AppelloHarness\install.json"
$info = @{}
if (Test-Path -LiteralPath $infoPath) {
  $j = Get-Content -Raw $infoPath | ConvertFrom-Json
  foreach ($p in $j.PSObject.Properties) { $info[$p.Name] = $p.Value }
}
$agentDir = if ($info.AgentDir) { $info.AgentDir } else { Join-Path $env:USERPROFILE ".pi\agent" }
$remoteDir = if ($info.RemoteDir) { $info.RemoteDir } else { Join-Path $env:USERPROFILE "pi-remote" }
$skillsDir = if ($info.SkillsDir) { $info.SkillsDir } else { Join-Path $env:USERPROFILE ".agents\skills" }

Say "uninstalling Appello Harness"
Say "  agent dir:  $agentDir"
Say "  remote dir: $remoteDir"

# shortcuts
$desktop = Join-Path ([Environment]::GetFolderPath("Desktop")) "Appello Harness.lnk"
$startDir = Join-Path ([Environment]::GetFolderPath("Programs")) "Appello Harness"
foreach ($p in @($desktop, (Join-Path $startDir "Appello Harness.lnk"))) {
  if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force; Say "  removed shortcut $p" }
}
if (Test-Path -LiteralPath $startDir) { Remove-Item -LiteralPath $startDir -Force -Recurse }

# PATH entry
$binDir = (Join-Path $agentDir "bin").TrimEnd('\').ToLowerInvariant()
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
if ($userPath) {
  $parts = @($userPath.Split(';') | Where-Object { $_ -ne "" -and $_.TrimEnd('\').ToLowerInvariant() -ne $binDir })
  [Environment]::SetEnvironmentVariable("Path", ($parts -join ';'), "User")
  Say "  cleaned user PATH"
}

# registry entry
$regPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\AppelloHarness"
if (Test-Path $regPath) { Remove-Item -Path $regPath -Force; Say "  removed registry entry" }

# installed payload + launcher files
if (Test-Path -LiteralPath $remoteDir) {
  $marker = Join-Path $remoteDir "installer\uninstall.ps1"
  if (Test-Path -LiteralPath $marker) { Remove-Item -LiteralPath $remoteDir -Recurse -Force; Say "  removed $remoteDir" }
  else { Say "  kept $remoteDir (no installer marker inside - not removing an arbitrary folder)" }
}
$payloadDir = Join-Path $env:LOCALAPPDATA "AppelloHarness\payload"
if (Test-Path -LiteralPath $payloadDir) { Remove-Item -LiteralPath $payloadDir -Recurse -Force; Say "  removed payload cache" }

if ($Purge) {
  foreach ($p in @($agentDir, (Join-Path $skillsDir "appello-harness"))) {
    if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Recurse -Force; Say "  purged $p" }
  }
  $uninstallDir = Join-Path $env:LOCALAPPDATA "AppelloHarness"
  if (Test-Path -LiteralPath $uninstallDir) { Remove-Item -LiteralPath $uninstallDir -Recurse -Force }
} else {
  Say "  kept your data: $agentDir and $skillsDir (run with -Purge to remove them)"
}
Say "done."
