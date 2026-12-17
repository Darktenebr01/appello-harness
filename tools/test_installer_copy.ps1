# Regression test for installer/install.ps1 Copy-Section:
# app runtime files must be refreshed on reinstall, while user config files
# (settings.json, auth.json, the bridge token) must be preserved.
param([string]$RepoRoot = (Split-Path $PSScriptRoot -Parent))

$ErrorActionPreference = "Stop"
$installScript = Join-Path $RepoRoot "installer\install.ps1"
$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($installScript, [ref]$tokens, [ref]$errors)
if ($errors) { throw "installer/install.ps1 has parse errors: $($errors[0].Message)" }

$funcs = $ast.FindAll({
  param($node)
  $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
    ($node.Name -eq "LongPath" -or $node.Name -eq "Copy-Section" -or $node.Name -eq "Get-LauncherSetting")
}, $true)
foreach ($func in $funcs) { Invoke-Expression $func.Extent.Text }

$base = Join-Path $env:TEMP ("appello-copy-test-" + [guid]::NewGuid().ToString("N"))
$src = Join-Path $base "src"
$dst = Join-Path $base "dst"
try {
  New-Item -ItemType Directory -Force -Path (Join-Path $src "extensions"), (Join-Path $src "terminal") | Out-Null
  [IO.File]::WriteAllText((Join-Path $src "extensions\pi-remote.ts"), "NEW-EXTENSION")
  [IO.File]::WriteAllText((Join-Path $src "settings.json"), "NEW-SETTINGS")
  [IO.File]::WriteAllText((Join-Path $src "terminal\host-pty.mjs"), "NEW-HELPER")
  New-Item -ItemType Directory -Force -Path (Join-Path $dst "extensions"), (Join-Path $dst "terminal") | Out-Null
  [IO.File]::WriteAllText((Join-Path $dst "extensions\pi-remote.ts"), "OLD-EXTENSION")
  [IO.File]::WriteAllText((Join-Path $dst "settings.json"), "USER-SETTINGS")
  [IO.File]::WriteAllText((Join-Path $dst "terminal\host-pty.mjs"), "OLD-HELPER")

  $preserve = @("auth.json", "pi-remote-token", "settings.json")
  $result = Copy-Section $src $dst $preserve

  $extension = [IO.File]::ReadAllText((Join-Path $dst "extensions\pi-remote.ts"))
  $helper = [IO.File]::ReadAllText((Join-Path $dst "terminal\host-pty.mjs"))
  $settings = [IO.File]::ReadAllText((Join-Path $dst "settings.json"))
  if ($extension -ne "NEW-EXTENSION") { throw "stale extension was kept" }
  if ($helper -ne "NEW-HELPER") { throw "stale terminal helper was kept" }
  if ($settings -ne "USER-SETTINGS") { throw "user settings were overwritten" }
  if ($result.kept -ne 1 -or $result.copied -ne 2) { throw "unexpected copy result: $($result.copied) copied, $($result.kept) kept" }
  $oldLauncher = "set `"LLAMACPP=F:\llm\llamacpp`"`r`nset `"MODELDIR=F:\llm\models\qwen4`"`r`n"
  if ((Get-LauncherSetting $oldLauncher "LLAMACPP") -ne "F:\llm\llamacpp") { throw "old launcher LLAMACPP path was not parsed" }
  if ((Get-LauncherSetting $oldLauncher "MODELDIR") -ne "F:\llm\models\qwen4") { throw "old launcher MODELDIR path was not parsed" }
  $newLauncher = "if not defined LLAMACPP set `"LLAMACPP=C:\models`"`r`n"
  if ((Get-LauncherSetting $newLauncher "LLAMACPP") -ne "C:\models") { throw "new launcher path was not parsed" }
  Write-Output "installer copy regression: OK"
}
finally {
  if (Test-Path -LiteralPath $base) { Remove-Item -LiteralPath $base -Recurse -Force }
}
