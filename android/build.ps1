# Builds app-debug.apk without Gradle: aapt2 + javac + d8 + apksigner.
# Requires: Android SDK at android/sdk (installed by setup-sdk.ps1) and JDK 21.
$ErrorActionPreference = "Continue"
$root = $PSScriptRoot
$jdk = "C:/Program Files/Android/openjdk/jdk-21.0.8"
$env:JAVA_HOME = $jdk
$env:PATH = "$jdk/bin;$env:PATH"
$sdk = "$root/sdk"
$build = "$root/build"
$platform = "$sdk/platforms/android-34/android.jar"
# targetSdk goes in the manifest as android:targetSdkVersion; minSdk via --min-sdk-version (d8 uses --min-api)
$targetSdk = 34
$minSdk = 26
$bt = Get-ChildItem "$sdk/build-tools" | Sort-Object Name -Descending | Select-Object -First 1
$aapt2 = "$($bt.FullName)/aapt2.exe"
$d8 = "$($bt.FullName)/d8.bat"
$zipalign = "$($bt.FullName)/zipalign.exe"
$apksigner = "$($bt.FullName)/apksigner.bat"

if (!(Test-Path $platform)) { throw "android.jar not found - run setup-sdk.ps1 first" }
if (!(Test-Path "$build/apk")) { New-Item -ItemType Directory -Force -Path "$build/apk", "$build/dex", "$build/classes" | Out-Null }

# 1. compile + link resources
if (Test-Path "$root/res") {
    & $aapt2 compile --dir "$root/res" -o "$build/res.zip" 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }
    & $aapt2 link "$build/res.zip" --manifest "$root/AndroidManifest.xml" -o "$build/apk/base.apk" -I $platform --min-sdk-version $minSdk --target-sdk-version $targetSdk --version-code 29 --version-name 1.9.11 --auto-add-overlay 2>&1 | Out-Null
} else {
    & $aapt2 link --manifest "$root/AndroidManifest.xml" -o "$build/apk/base.apk" -I $platform --min-sdk-version $minSdk --target-sdk-version $targetSdk --version-code 29 --version-name 1.9.11 --auto-add-overlay 2>&1 | Out-Null
}
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

# 2. compile java
Get-ChildItem -Recurse "$root/src" -Filter *.java | ForEach-Object { '"' + ($_.FullName -replace '\\','/') + '"' } | Set-Content "$build/sources.txt" -Encoding ASCII
& "$jdk/bin/javac.exe" -source 11 -target 11 -classpath $platform -encoding UTF-8 -d "$build/classes" "@$build/sources.txt" 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

# 3. dex
$classFiles = @(Get-ChildItem -Recurse "$build/classes" -Filter *.class | ForEach-Object { $_.FullName })
& $d8 --release --min-api $minSdk --lib $platform --output "$build/dex" @classFiles 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

# 4. package dex into apk
Push-Location "$build/dex"
& "$jdk/bin/jar.exe" uf "$build/apk/base.apk" classes.dex
Pop-Location

# 5. align + sign with debug keystore
& $zipalign -f 4 "$build/apk/base.apk" "$build/apk/app-aligned.apk" 2>&1 | Out-Null
$ks = "$root/debug.keystore"
if (!(Test-Path $ks)) {
    & "$jdk/bin/keytool.exe" -genkeypair -v -keystore $ks -storepass android -keypass android `
        -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 `
        -dname "CN=Android Debug,O=Android,C=US" | Out-Null
}
& $apksigner sign --ks $ks --ks-pass pass:android --key-pass pass:android `
    --out "$root/app-debug.apk" "$build/apk/app-aligned.apk" 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { throw "apksigner failed" }

Write-Host "OK -> $root/app-debug.apk"
