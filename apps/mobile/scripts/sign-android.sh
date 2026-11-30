#!/usr/bin/env bash
# Run in the generated Android project. This path must never use debug signing.
set -euo pipefail
umask 077
export LC_ALL=C
for name in ANDROID_KEYSTORE_BASE64 ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_ALIAS ANDROID_KEY_PASSWORD; do
  [[ -n ${!name:-} ]] || { echo "::error::Missing Android signing secret $name"; exit 1; }
done
ANDROID_KEYSTORE_PATH=$(mktemp "$RUNNER_TEMP/phosphor-key.XXXXXX")
export ANDROID_KEYSTORE_PATH
trap 'rm -f "$ANDROID_KEYSTORE_PATH"' EXIT
printf '%s' "$ANDROID_KEYSTORE_BASE64" | base64 --decode > "$ANDROID_KEYSTORE_PATH"
unset ANDROID_KEYSTORE_BASE64
key_digest() {
  keytool -exportcert -keystore "$1" -storepass:env "$2" -alias "$3" | sha256sum | cut -d ' ' -f 1
}
if ! expected=$(key_digest "$ANDROID_KEYSTORE_PATH" ANDROID_KEYSTORE_PASSWORD "$ANDROID_KEY_ALIAS" 2>/dev/null); then
  echo '::error::Cannot read the Android release certificate'; exit 1
fi
DEBUG_STORE_PASSWORD=android
export DEBUG_STORE_PASSWORD
debug=$(key_digest app/debug.keystore DEBUG_STORE_PASSWORD androiddebugkey)
[[ "$expected" != "$debug" ]] || { echo '::error::Refusing to publish a debug-signed build'; exit 1; }

./gradlew :app:assembleRelease :app:bundleRelease -PreactNativeArchitectures=arm64-v8a \
  --no-configuration-cache --no-build-cache --no-daemon --console=plain </dev/null
unset ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_ALIAS ANDROID_KEY_PASSWORD
apk=app/build/outputs/apk/release/app-release.apk
aab=app/build/outputs/bundle/release/app-release.aab
signature=$("$ANDROID_HOME/build-tools/37.0.0/apksigner" verify --verbose --print-certs "$apk")
grep -qx 'Number of signers: 1' <<< "$signature"
# New SDK tools label the certificate by scheme (e.g. "V2 Signer"), not just by number.
actual=$(sed -nE 's/^(V[0-9.]+ Signer( #[0-9]+)?|Signer #[0-9]+):? certificate SHA-256 digest: ([0-9a-f]+)$/\3/p' \
  <<< "$signature" | sort -u)
[[ "$actual" == "$expected" ]] || { echo '::error::APK certificate does not match the release key'; exit 1; }
echo "APK certificate SHA-256: $actual"
verification=$(jarsigner -verify "$aab")
grep -qx 'jar verified\.' <<< "$verification"
actual=$(keytool -printcert -jarfile "$aab" | awk '/SHA256:/ { gsub(":", "", $2); print tolower($2) }')
[[ "$actual" == "$expected" ]] || { echo '::error::AAB certificate does not match the release key'; exit 1; }

mkdir -p "$RUNNER_TEMP/mobile-assets"
cp "$apk" "$RUNNER_TEMP/mobile-assets/Phosphor-$MOBILE_VERSION.apk"
cp "$aab" "$RUNNER_TEMP/mobile-assets/Phosphor-$MOBILE_VERSION.aab"
cd "$RUNNER_TEMP/mobile-assets"
sha256sum "Phosphor-$MOBILE_VERSION.apk" "Phosphor-$MOBILE_VERSION.aab" > checksums.txt
