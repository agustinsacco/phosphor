#!/usr/bin/env bash
# Generate Android from the committed mobile and realm sources, in a short private path (CMake).
set -euo pipefail
umask 077
root=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
stage=${1:?usage: prepare-android.sh /absolute/path/to/empty-stage}
[[ "$stage" == /* && -d "$stage" && -z "$(ls -A "$stage")" ]]
export CI=1 EXPO_NO_TELEMETRY=1 NODE_ENV=production

echo "Staging Android sources from $(git -C "$root" rev-parse HEAD)"
git -C "$root" archive HEAD apps/mobile libs/shared libs/host-client libs/remote-api \
  libs/client-ui libs/pi-extensions tools/vite tsconfig.base.json | tar -x -C "$stage"
cd "$stage/apps/mobile"
# Use the root install only for Vite. Metro resolves dependencies from the app's own install.
echo 'Building packaged WebView realm'
ln -s "$root/node_modules" "$stage/node_modules"
npm run build:webview
test -s webview/dist/index.html
rm "$stage/node_modules"

echo 'Installing Expo and generating Android project'
npm ci --include=dev --no-audit --no-fund
if [[ -n ${MOBILE_VERSION:-} || -n ${MOBILE_VERSION_CODE:-} ]]; then
  node <<'JS'
const fs = require('node:fs')
const { MOBILE_VERSION: version, MOBILE_VERSION_CODE: code } = process.env
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version ?? '') ||
    !/^[1-9]\d*$/.test(code ?? '') || Number(code) > 2_100_000_000) {
  throw new Error('Invalid Android release version or versionCode')
}
const config = JSON.parse(fs.readFileSync('app.json', 'utf8'))
config.expo.version = version
config.expo.android.versionCode = Number(code)
fs.writeFileSync('app.json', JSON.stringify(config, null, 2) + '\n')
JS
fi
# The explicit path makes a missing realm an error, not an unavailable page in the APK.
PHOSPHOR_REALM_DIST=webview/dist node_modules/.bin/expo prebuild --platform android --clean --no-install
# R8 runs on this release variant; the Expo template's 2 GiB heap can spend
# minutes in GC on the production bundle. Set this only in the staged build.
printf '\norg.gradle.jvmargs=-Xmx4g -XX:MaxMetaspaceSize=1g\norg.gradle.workers.max=2\n' >> android/gradle.properties
