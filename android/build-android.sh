#!/usr/bin/env bash
# Linux mirror of build.ps1: aapt2 + javac + d8 + apksigner, no Gradle.
# Used by the CI android job; the local Windows build stays android/build.ps1.
set -euo pipefail
root="$(cd "$(dirname "$0")" && pwd)"
sdk="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
bt="$(ls -d "$sdk"/build-tools/* | sort -V | tail -1)"
platform="$sdk/platforms/android-34/android.jar"
build="$root/build"
minSdk=26
targetSdk=34

test -f "$platform" || { echo "android.jar not found - install platforms;android-34" >&2; exit 1; }
mkdir -p "$build/apk" "$build/dex" "$build/classes"

# 1. compile + link resources
if [ -d "$root/res" ]; then
  "$bt/aapt2" compile --dir "$root/res" -o "$build/res.zip"
  "$bt/aapt2" link "$build/res.zip" --manifest "$root/AndroidManifest.xml" -o "$build/apk/base.apk" \
    -I "$platform" --min-sdk-version "$minSdk" --target-sdk-version "$targetSdk" \
    --version-code 28 --version-name 1.9.10 --auto-add-overlay
else
  "$bt/aapt2" link --manifest "$root/AndroidManifest.xml" -o "$build/apk/base.apk" \
    -I "$platform" --min-sdk-version "$minSdk" --target-sdk-version "$targetSdk" \
    --version-code 28 --version-name 1.9.10 --auto-add-overlay
fi

# 2. compile java
find "$root/src" -name '*.java' > "$build/sources.txt"
"$JAVA_HOME/bin/javac" -source 11 -target 11 -classpath "$platform" -encoding UTF-8 -d "$build/classes" "@$build/sources.txt"

# 3. dex
# shellcheck disable=SC2046
"$bt/d8" --release --min-api "$minSdk" --lib "$platform" --output "$build/dex" $(find "$build/classes" -name '*.class')

# 4. package dex into apk
(cd "$build/dex" && "$JAVA_HOME/bin/jar" uf "$build/apk/base.apk" classes.dex)

# 5. align + sign with debug keystore
"$bt/zipalign" -f 4 "$build/apk/base.apk" "$build/apk/app-aligned.apk"
ks="$root/debug.keystore"
if [ ! -f "$ks" ]; then
  "$JAVA_HOME/bin/keytool" -genkeypair -v -keystore "$ks" -storepass android -keypass android \
    -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Android Debug,O=Android,C=US"
fi
"$bt/apksigner" sign --ks "$ks" --ks-pass pass:android --key-pass pass:android \
  --out "$root/app-debug.apk" "$build/apk/app-aligned.apk"

echo "OK -> $root/app-debug.apk"