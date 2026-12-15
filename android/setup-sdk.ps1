# One-time: download Android cmdline-tools and install platform + build-tools.
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$sdk = "$root/sdk"
New-Item -ItemType Directory -Force -Path $sdk | Out-Null

$toolsZip = "$root/cmdline-tools.zip"
if (!(Test-Path "$sdk/cmdline-tools/latest/bin/sdkmanager.bat")) {
    if (!(Test-Path $toolsZip)) {
        Write-Host "Downloading cmdline-tools..."
        Invoke-WebRequest -Uri "https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip" -OutFile $toolsZip
    }
    Expand-Archive -Path $toolsZip -DestinationPath "$sdk/tmp" -Force
    New-Item -ItemType Directory -Force -Path "$sdk/cmdline-tools" | Out-Null
    if (Test-Path "$sdk/cmdline-tools/latest") { Remove-Item -Recurse -Force "$sdk/cmdline-tools/latest" }
    Move-Item "$sdk/tmp/cmdline-tools" "$sdk/cmdline-tools/latest"
    Remove-Item "$sdk/tmp" -Recurse -Force
}

$env:JAVA_HOME = "C:/Program Files/Android/openjdk/jdk-21.0.8"
Write-Host "Installing platform android-34 + build-tools 34.0.0..."
$yes = "y`n" * 20
$yes | & "$sdk/cmdline-tools/latest/bin/sdkmanager.bat" --sdk_root=$sdk "platforms;android-34" "build-tools;34.0.0"
if ($LASTEXITCODE -ne 0) { throw "sdkmanager failed" }
Write-Host "SDK ready."