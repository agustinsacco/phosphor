#!/usr/bin/env bash
# Verify app identity, isolation and exact JS revision *inside* the APK before trusting it.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd -P); state=$("$here/device.sh" state)
apk=$state/stage/apps/mobile/android/app/build/outputs/apk/release/app-release.apk
aapt=$state/sdk/build-tools/37.0.0/aapt
badging=$("$aapt" dump badging "$apk"); perms=$("$aapt" dump permissions "$apk")
[[ $badging == "package: name='works.phosphor.mobile.qa'"* && $perms != *android.permission.INTERNET* ]] || { echo 'Wrong app or network permission present' >&2; exit 1; }
source=$(git -C "$here" rev-parse HEAD)
python3 - "$apk" "$source" <<'PY'
import sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as apk:
    if ('Phosphor QA ' + sys.argv[2]).encode() not in apk.read('assets/index.android.bundle'):
        sys.exit('Stale or missing QA revision in embedded JS')
PY
cp "$apk" "$state/qa.apk"; printf '%s\n' "$source" >"$state/qa.commit"
printf 'Verified offline QA APK: '; shasum -a 256 "$state/qa.apk" | cut -d' ' -f1
