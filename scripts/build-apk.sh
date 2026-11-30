#!/usr/bin/env bash
set -euo pipefail

# Um JAVA_HOME herdado pode estar inválido (ex.: caminho de outra máquina).
if [ -z "${JAVA_HOME:-}" ] || [ ! -x "${JAVA_HOME}/bin/java" ]; then
  unset JAVA_HOME
  if CANDIDATE="$(ls -d "$HOME"/.local/jdk/jdk-21*/ 2>/dev/null | head -1)"; then
    if [ -n "$CANDIDATE" ]; then
      export JAVA_HOME="${CANDIDATE%/}"
    fi
  fi
fi

if [ -z "${JAVA_HOME:-}" ] || [ ! -x "${JAVA_HOME}/bin/java" ]; then
  echo "erro: JDK 21 não encontrado. Defina JAVA_HOME com um JDK 21 válido ou instale o JDK 21 (veja docs/android-setup.md)." >&2
  exit 1
fi

export ANDROID_HOME="${ANDROID_HOME:-$HOME/.local/android-sdk}"
npm run build:mobile
npx cap sync android
(cd android && ./gradlew testDebugUnitTest assembleDebug)
mkdir -p release
cp android/app/build/outputs/apk/debug/app-debug.apk release/linha-0.3.0-debug.apk
