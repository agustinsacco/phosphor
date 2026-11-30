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
rm -rf "$stage"
mkdir -p "$stage"
# The WebView realm (E2E_SHELL=web only) also needs the shared UI, the libraries it imports and
# the Vite policy.
git -C "$root" archive HEAD apps/mobile libs/shared libs/host-client libs/remote-api \
  libs/client-ui libs/pi-extensions tools/vite tsconfig.base.json | tar -x -C "$stage"
cd "$stage/apps/mobile"
python3 "$here/stage.py"
shell=$(node -p "require('./app.json').expo.extra.phosphor.shell")
if [[ $shell == web ]]; then
  # Built from the committed sources with the checkout's root install (Vite, React, Tailwind):
  # never from apps/web, never with a second root install, and only for the web shell, so the
  # native build's Metro never sees a node_modules above the app. Built before the app's own
  # install: the realm refuses modules from apps/mobile/node_modules (its React DOM included).
  ln -s "$root/node_modules" "$stage/node_modules"
  npm run build:webview
  [[ -f webview/dist/index.html ]] || { echo "The realm build produced no index.html." >&2; exit 1; }
  rm "$stage/node_modules"
fi
# qa-only source/config must never be used by the checkout's real build.
npm ci --include=dev --no-audit --no-fund
node_modules/.bin/tsc --types node --noEmit -p tsconfig.json
node_modules/.bin/expo prebuild --platform android --clean --no-install
cd android
./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a --max-workers=2 --console=plain </dev/null
"$here/accept-apk.sh"
