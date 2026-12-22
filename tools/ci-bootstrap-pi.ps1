#Requires -Version 5.1
<#
.SYNOPSIS
  Bootstraps the pinned pi runtime and the npm extension packages that
  portable/export_harness.py needs to build the release artifacts.

.DESCRIPTION
  On a clean checkout (CI or a fresh machine) %USERPROFILE%\.pi\agent has no pi
  runtime and no extension packages. This script downloads the official pi
  installer from pi.dev, patches it to fetch the requested release instead of
  "latest", runs it non-interactively, then installs every pinned package with
  `pi install`. The exporter then finds the runtime under %USERPROFILE%\.pi\agent
  and the packages under npm\node_modules.
#>
param(
  [string]$PiVersion = "1.11.0",
  [string[]]$Packages = @(
    "npm:pi-ultra-compact@1.3.0",
    "npm:@monotykamary/pi-vcc@0.8.17",
    "npm:pi-auto-compact@1.4.0",
    "npm:pi-web-search@1.7.0",
    "npm:pi-crew@0.11.59",
    "npm:pi-dev-team@0.6.0"
  )
)

$ErrorActionPreference = "Stop"
$agentDir = if ($env:PI_CODING_AGENT_DIR) { $env:PI_CODING_AGENT_DIR } else { Join-Path $env:USERPROFILE ".pi\agent" }
$piCmd = Join-Path $agentDir "bin\pi.cmd"

function Say([string]$Message) { Write-Host $Message }

if (-not (Test-Path -LiteralPath $piCmd -PathType Leaf)) {
  Say "Installing pi $PiVersion into $agentDir ..."
  $work = Join-Path ([IO.Path]::GetTempPath()) ("pi-bootstrap-" + [guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Force -Path $work | Out-Null
  $installer = Join-Path $work "install.ps1"
  Invoke-WebRequest -UseBasicParsing -Uri "https://pi.dev/install.ps1" -OutFile $installer
  $script = Get-Content -Raw -LiteralPath $installer
  # The installer always asks the API for /latest; swap in the pinned version so
  # it downloads that release's metadata/package.json/package-lock.json.
  $needle = '$PiInstallerApiBase/latest'
  if (-not $script.Contains($needle)) {
    throw "pi installer layout changed: '$needle' not found in install.ps1"
  }
  $script = $script.Replace($needle, '$PiInstallerApiBase/' + $PiVersion)
  [IO.File]::WriteAllText($installer, $script, (New-Object Text.UTF8Encoding($false)))
  # In CI stdin is not a terminal, so the installer's prompts take their defaults.
  "" | & pwsh -NoProfile -ExecutionPolicy Bypass -File $installer
  if ($LASTEXITCODE -ne 0) { throw "pi installer failed (exit $LASTEXITCODE)" }
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

if (-not (Test-Path -LiteralPath $piCmd -PathType Leaf)) {
  throw "pi runtime not found after install: $piCmd"
}

$actual = ((& $piCmd --version 2>&1) | Out-String).Trim()
if ($actual -ne $PiVersion) {
  throw "pi version mismatch: expected $PiVersion, got '$actual'"
}

foreach ($spec in $Packages) {
  Say "Installing $spec ..."
  & $piCmd install $spec
  if ($LASTEXITCODE -ne 0) { throw "pi install $spec failed (exit $LASTEXITCODE)" }
}

# The pinned pi-auto-compact@1.4.0 has only a global threshold. Appello ships a
# patched extension that adds per-model thresholds and a 15% floor, so apply it
# after the package install before the portable exporter archives node_modules.
$repoRoot = Split-Path $PSScriptRoot -Parent
$autoCompactPatch = Join-Path $repoRoot "patches\pi-auto-compact\auto-compact.ts"
$autoCompactDest = Join-Path $agentDir "npm\node_modules\pi-auto-compact\extensions\auto-compact.ts"
if ((Test-Path -LiteralPath $autoCompactPatch) -and (Test-Path -LiteralPath (Split-Path $autoCompactDest -Parent))) {
  Copy-Item -LiteralPath $autoCompactPatch -Destination $autoCompactDest -Force
  Say "patched pi-auto-compact for per-model thresholds"
}

Say "pi $PiVersion and $($Packages.Count) extension packages are ready in $agentDir"
