#!/usr/bin/env bash
set -euo pipefail
export JAVA_HOME="${JAVA_HOME:-$(ls -d "$HOME"/.local/jdk/jdk-21* | head -1)}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/.local/android-sdk}"
npm run build:mobile
npx cap sync android
(cd android && ./gradlew assembleDebug)
mkdir -p release
cp android/app/build/outputs/apk/debug/app-debug.apk release/linha-0.3.0-debug.apk
