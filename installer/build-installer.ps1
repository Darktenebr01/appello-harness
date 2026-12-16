#Requires -Version 5.1
<#
.SYNOPSIS
  Builds the release artifacts: dist\appello-harness.zip + dist\AppelloHarness-Setup-<version>.exe.

.DESCRIPTION
  1. runs portable\export_harness.py (sanitized zip with manifest + sha256)
  2. compiles installer\AppelloHarness.Installer.cs with the .NET Framework csc.exe
     and embeds appello-harness.zip as "payload.zip"
  3. writes .sha256 sidecars for both files

  Requires: python 3, .NET Framework 4.x csc.exe (ships with Windows).
#>
param(
  [string]$Version = "",
  [switch]$SkipExport,
  [string]$Teamwork = "on"
)

$ErrorActionPreference = "Stop"
$repo = Split-Path $PSScriptRoot -Parent
Set-Location $repo

if (-not $Version) {
  $vf = Join-Path $repo "VERSION"
  if (Test-Path $vf) { $Version = (Get-Content -Raw $vf).Trim() } else { $Version = "0.0.0" }
}

$dist = Join-Path $repo "dist"
New-Item -ItemType Directory -Force -Path $dist | Out-Null
$zip = Join-Path $dist "appello-harness.zip"

if (-not $SkipExport) {
  Write-Host "exporting payload..."
  & python (Join-Path $repo "portable\export_harness.py") --out $zip --teamwork $Teamwork
  if ($LASTEXITCODE -ne 0) { throw "export_harness.py failed" }
} elseif (-not (Test-Path $zip)) {
  throw "dist\appello-harness.zip missing and -SkipExport was set"
}

$csc = Join-Path $env:SystemRoot "Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { $csc = Join-Path $env:SystemRoot "Microsoft.NET\Framework\v4.0.30319\csc.exe" }
if (-not (Test-Path $csc)) { throw "csc.exe not found - .NET Framework 4.x is required to compile the installer" }

$exe = Join-Path $dist "AppelloHarness-Setup-$Version.exe"
$src = Join-Path $repo "installer\AppelloHarness.Installer.cs"
$icon = Join-Path $repo "desktop\appello.ico"
$logoPng = Join-Path $repo "installer\appello-logo.png"
$manifest = Join-Path $repo "installer\app.manifest"
if (-not (Test-Path -LiteralPath $icon)) { throw "installer icon missing: $icon" }
if (-not (Test-Path -LiteralPath $logoPng)) { throw "installer logo PNG missing: $logoPng" }
if (-not (Test-Path -LiteralPath $manifest)) { throw "installer manifest missing: $manifest" }

$vparts = @($Version.Split('.') | ForEach-Object { $_ })
while ($vparts.Count -lt 4) { $vparts += "0" }
$ver4 = ($vparts[0..3] -join '.')
$verSrc = Join-Path $env:TEMP "AppelloHarness.Installer.Version.cs"
$verText = @"
using System.Reflection;
[assembly: AssemblyTitle("Appello Harness Setup")]
[assembly: AssemblyDescription("Appello Harness Windows installer")]
[assembly: AssemblyProduct("Appello Harness")]
[assembly: AssemblyCompany("Appello Harness")]
[assembly: AssemblyFileVersion("$ver4")]
[assembly: AssemblyVersion("$ver4")]
"@
[IO.File]::WriteAllText($verSrc, $verText, (New-Object Text.UTF8Encoding($false)))

Write-Host "compiling installer (embedded payload)..."
$netDir = Split-Path $csc -Parent
& $csc /nologo /target:winexe /optimize+ /out:$exe `
  /r:"$netDir\System.dll" `
  /r:"$netDir\System.Core.dll" `
  /r:"$netDir\System.Drawing.dll" `
  /r:"$netDir\System.Windows.Forms.dll" `
  /r:"$netDir\System.IO.Compression.dll" `
  /r:"$netDir\System.IO.Compression.FileSystem.dll" `
  /resource:"$zip,payload.zip" `
  /resource:"$icon,appello.ico" `
  /resource:"$logoPng,appello.png" `
  /win32icon:"$icon" `
  /win32manifest:"$manifest" `
  $src $verSrc
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $exe)) { throw "csc failed" }

function Write-Sha([string]$file) {
  $h = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant()
  [IO.File]::WriteAllText("$file.sha256", "$h  $(Split-Path $file -Leaf)`n", (New-Object Text.UTF8Encoding($false)))
}

Write-Sha $zip
Write-Sha $exe

Write-Host ""
Write-Host "artifacts:"
foreach ($f in @($zip, $exe)) {
  $item = Get-Item $f
  Write-Host ("  {0}  {1:N1} MB" -f $item.Name, ($item.Length / 1MB))
}
Write-Host "version $Version"
