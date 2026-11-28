#!/usr/bin/env bash
# Compila o APK do InstantBR (release assinado + debug).
# Uso: npm run apk   (ou ./scripts/build-apk.sh)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# JDK 17 (o Gradle 8.2 não aceita o JDK 24 do sistema) e SDK Android.
export JAVA_HOME="${JAVA_HOME:-/usr/lib/jvm/java-17-openjdk-amd64}"
export ANDROID_HOME="${ANDROID_HOME:-/opt/android-sdk}"

echo "==> 1/3 frontend"
npm run build

echo "==> 2/3 capacitor sync"
npx cap sync android

echo "==> 3/3 gradle"
(cd android && ./gradlew assembleRelease assembleDebug --no-daemon)

mkdir -p dist-android
cp android/app/build/outputs/apk/release/app-release.apk dist-android/InstantBR-1.0.0.apk
cp android/app/build/outputs/apk/debug/app-debug.apk dist-android/InstantBR-1.0.0-debug.apk

echo
echo "APKs prontos em dist-android/:"
ls -la dist-android/
