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
$rewriteFuncs = $ast.FindAll({
  param($node)
  $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
    ($node.Name -eq "PathForms" -or $node.Name -eq "Rewrite-Placeholders")
}, $true)
foreach ($func in $rewriteFuncs) { Invoke-Expression $func.Extent.Text }
$textExt = @('.json', '.ts', '.js', '.mjs', '.cjs', '.html', '.md', '.bat', '.cmd', '.ps1', '.xml', '.java', '.txt', '.yaml', '.yml', '.css', '.svg', '.properties')
function Build-Map([string]$remoteDir) {
  $map = @{ "{{USER}}" = "testuser" }
  foreach ($pair in @(@("HOME", $base), @("REMOTE", $remoteDir), @("PI_ENV", $base))) {
    $f = PathForms $pair[1]
    $map["{{$($pair[0])_WIN}}"] = $f.WIN
    $map["{{$($pair[0])_FWD}}"] = $f.FWD
    $map["{{$($pair[0])_JSON}}"] = $f.JSON
  }
  return $map
}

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

  # Placeholder rewrite scenarios: fresh install and upgrade. Machine paths are
  # only placeholders inside the exported zip; the shipped extension resolves its
  # web folder at runtime (package-relative, then ~/pi-remote/web). Verify the
  # rewrite machinery and that no machine username survives in the payload.
  $repoExtension = Join-Path $RepoRoot "product\extensions\pi-remote.ts"
  $repoText = [IO.File]::ReadAllText($repoExtension)
  if ($repoText.Contains("oltim")) { throw "shipped extension still carries a machine username" }
  if (-not $repoText.Contains('join(homedir(), "pi-remote", "web")')) { throw "shipped extension no longer resolves the standard web folder at runtime" }

  # Fresh install: repo extension copied into a new agent dir plus a probe file
  # carrying placeholders; Rewrite-Placeholders must fill them with live paths.
  $freshRemote = Join-Path $base "fresh-remote"
  $freshAgent = Join-Path $base "fresh-agent"
  New-Item -ItemType Directory -Force -Path (Join-Path $freshRemote "web"), (Join-Path $freshAgent "extensions") | Out-Null
  [IO.File]::WriteAllText((Join-Path $freshRemote "web\index.html"), "WEB-UI")
  Copy-Item $repoExtension (Join-Path $freshAgent "extensions\pi-remote.ts")
  [IO.File]::WriteAllText((Join-Path $freshAgent "extensions\placeholder-probe.ts"), 'web = "{{REMOTE_FWD}}/web"; home = "{{HOME_WIN}}"')
  $map = Build-Map $freshRemote
  $null = Rewrite-Placeholders $freshAgent
  $probe = [IO.File]::ReadAllText((Join-Path $freshAgent "extensions\placeholder-probe.ts"))
  $freshWeb = $freshRemote.Replace('\', '/') + "/web"
  if ($probe -notlike "*$freshWeb*") { throw "fresh install rewrite did not fill REMOTE_FWD ($freshWeb)" }
  if ($probe -notlike "*$base*") { throw "fresh install rewrite did not fill HOME_WIN" }
  if ($probe -like "*{{REMOTE*") { throw "placeholder survived the fresh-install rewrite" }

  # Upgrade: an older installed extension (with a stale machine path) is
  # refreshed by Copy-Section and rewritten; the stale literal must be gone.
  $upRemote = Join-Path $base "up-remote"
  $upAgent = Join-Path $base "up-agent"
  New-Item -ItemType Directory -Force -Path (Join-Path $upRemote "web"), (Join-Path $upAgent "extensions") | Out-Null
  [IO.File]::WriteAllText((Join-Path $upRemote "web\index.html"), "WEB-UI")
  [IO.File]::WriteAllText((Join-Path $upAgent "extensions\pi-remote.ts"), "old copy: C:/Users/someone/pi-remote/web and {{REMOTE_FWD}}/web")
  $map = Build-Map $upRemote
  $null = Copy-Section (Join-Path $RepoRoot "product\extensions") (Join-Path $upAgent "extensions") @()
  $null = Rewrite-Placeholders $upAgent
  $upText = [IO.File]::ReadAllText((Join-Path $upAgent "extensions\pi-remote.ts"))
  if ($upText.Contains("someone/pi-remote")) { throw "upgrade kept a stale machine path" }
  if (-not $upText.Contains('join(homedir(), "pi-remote", "web")')) { throw "upgrade did not refresh the extension to the runtime-resolved form" }

  Write-Output "installer copy regression: OK"
}
finally {
  if (Test-Path -LiteralPath $base) { Remove-Item -LiteralPath $base -Recurse -Force }
}
