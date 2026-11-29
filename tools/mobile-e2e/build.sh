#!/usr/bin/env bash
# Build from the current committed tree only, in a short private path (CMake).
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd -P); root=$(cd "$here/../.." && pwd -P)
state=$("$here/device.sh" state); stage=$state/stage
"$here/device.sh" prepare
export ANDROID_HOME=$state/sdk ANDROID_SDK_ROOT=$state/sdk ANDROID_USER_HOME=$state/user
export CI=1 EXPO_NO_TELEMETRY=1 NODE_ENV=production
# Non-interactive: only licenses already present in the installed SDK are usable.
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$ANDROID_HOME" \
  'platforms;android-37.0' 'build-tools;37.0.0' 'ndk;27.1.12297006' 'cmake;3.22.1' </dev/null
for dir in platforms/android-37.0 build-tools/37.0.0 ndk/27.1.12297006 cmake/3.22.1; do
  [[ -d $ANDROID_HOME/$dir ]] || { echo "Missing $dir; check existing SDK licenses." >&2; exit 1; }
done
mkdir -p "$stage"
git -C "$root" archive HEAD apps/mobile libs/shared libs/host-client | tar -x -C "$stage"
cd "$stage/apps/mobile"
python3 "$here/stage.py"
# qa-only source/config must never be used by the checkout's real build.
npm ci --include=dev --no-audit --no-fund
node_modules/.bin/tsc --types node --noEmit -p tsconfig.json
node_modules/.bin/expo prebuild --platform android --clean --no-install
cd android
./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a --max-workers=2 --console=plain </dev/null
apk=app/build/outputs/apk/release/app-release.apk
aapt=$ANDROID_HOME/build-tools/37.0.0/aapt
"$aapt" dump badging "$apk" | grep "^package: name='works.phosphor.mobile.qa'" >/dev/null
perms=$("$aapt" dump permissions "$apk")
if [[ $perms == *android.permission.INTERNET* ]]; then echo 'Refusing network-capable QA APK' >&2; exit 1; fi
cp "$apk" "$state/qa.apk"
git -C "$root" rev-parse HEAD >"$state/qa.commit"
