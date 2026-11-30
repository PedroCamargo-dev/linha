# Android setup (Linha APK v1)

Toolchain local para buildar o app Capacitor (`app.linha.mobile`, **minSdk 26**, **compileSdk 36**, **targetSdk 36**).

- **JDK 21 (Temurin)** em `~/.local/jdk` — não altera o Java do sistema.
- **Android SDK 36** em `~/.local/android-sdk`.

## JDK 21 (Temurin)

```bash
mkdir -p ~/.local/jdk ~/.local/android-sdk
curl -L "https://api.adoptium.net/v3/binary/latest/21/ga/linux/x64/jdk/hotspot/normal/eclipse" -o /tmp/jdk21.tar.gz
tar -xzf /tmp/jdk21.tar.gz -C ~/.local/jdk
export JAVA_HOME=$(ls -d ~/.local/jdk/jdk-21* | head -1)
export PATH="$JAVA_HOME/bin:$PATH"
java -version   # expect 21.x
```

## Android SDK 36

```bash
curl -L "https://dl.google.com/android/repository/commandlinetools-linux-13114758_latest.zip" -o /tmp/cmdline-tools.zip
unzip -q /tmp/cmdline-tools.zip -d ~/.local/android-sdk/cmdline-tools
mv ~/.local/android-sdk/cmdline-tools/cmdline-tools ~/.local/android-sdk/cmdline-tools/latest
export ANDROID_HOME=~/.local/android-sdk
yes | ~/.local/android-sdk/cmdline-tools/latest/bin/sdkmanager --licenses
~/.local/android-sdk/cmdline-tools/latest/bin/sdkmanager \
  "platform-tools" "platforms;android-36" "build-tools;36.0.0" \
  "emulator" "system-images;android-36;google_apis;x86_64"
```

## `sdk.dir` (local.properties)

```bash
echo "sdk.dir=$HOME/.local/android-sdk" > android/local.properties
```

`android/local.properties` é local (gitignored); o `npm run android:debug` também funciona via `ANDROID_HOME`.

## Build

```bash
export JAVA_HOME=$(ls -d ~/.local/jdk/jdk-21* | head -1)
export ANDROID_HOME=$HOME/.local/android-sdk
npm run android:debug   # dist-mobile + cap sync + ./gradlew assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
npm run android:test    # ./gradlew testDebugUnitTest
```

Para os testes **instrumentados**, use o alvo escopado no app:

```bash
cd android && ./gradlew :app:connectedDebugAndroidTest
```

O comando sem escopo (`./gradlew connectedDebugAndroidTest`) também tenta o
módulo `:capacitor-cordova-android-plugins` e para em um `kotlin-stdlib`
duplicado que já existe nesse módulo gerado; o teste do app em si passa com o
alvo `:app:`.

## Emulador

```bash
echo no | ~/.local/android-sdk/cmdline-tools/latest/bin/avdmanager create avd -n linha \
  -k "system-images;android-36;google_apis;x86_64" -d pixel_6
setsid nohup ~/.local/android-sdk/emulator/emulator -avd linha -no-snapshot \
  -gpu host -no-boot-anim > /tmp/linha-emulator.log 2>&1 < /dev/null &
~/.local/android-sdk/platform-tools/adb wait-for-device
~/.local/android-sdk/platform-tools/adb shell 'while [ "$(getprop sys.boot_completed)" != "1" ]; do sleep 1; done'
~/.local/android-sdk/platform-tools/adb install -r android/app/build/outputs/apk/debug/app-debug.apk
~/.local/android-sdk/platform-tools/adb shell am start -n app.linha.mobile/.MainActivity
```

Se o AVD `linha` já existir, o `avdmanager create avd` falha; reuse o AVD existente e pule a criação.
Audio permanece habilitado no emulador (não passamos `-no-audio`); `-no-boot-anim` só pula a animação de boot.
Nesta máquina, `-gpu swiftshader_indirect` derruba o emulador com SIGSEGV; usamos `-gpu host`.
