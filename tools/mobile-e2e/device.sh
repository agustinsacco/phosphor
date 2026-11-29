#!/usr/bin/env bash
# Create/start/stop *this checkout's* headless API 36 emulator; never select by adb -e.
set -euo pipefail
umask 077
root=$(cd "$(dirname "$0")/../.." && pwd -P)
id=$(printf %s "$root" | shasum | cut -c1-10)
name=phosphor-e2e-$id
state=/tmp/$name
if ! mkdir -m 700 "$state" 2>/dev/null; then
  [[ -d "$state" && ! -L "$state" && -O "$state" && $(stat -f %Lp "$state") == 700 ]] || exit 2
fi
sdk=${E2E_INSTALLED_SDK:-${ANDROID_HOME:-$HOME/Library/Android/sdk}}
tools=${E2E_COMMANDLINE_TOOLS:-/opt/homebrew/share/android-commandlinetools/cmdline-tools/latest}
export ANDROID_HOME=$state/sdk ANDROID_SDK_ROOT=$state/sdk ANDROID_USER_HOME=$state/user ANDROID_AVD_HOME=$state/avd
port=${E2E_EMULATOR_PORT:-5584}
[[ $port =~ ^[0-9]{4}$ && $port -ge 5554 && $port -le 5682 && $((port%2)) == 0 ]] || exit 2
serial=emulator-$port
adb=$ANDROID_HOME/platform-tools/adb
owned() { [[ $("$adb" -s "$serial" emu avd name 2>/dev/null | tr -d '\r' | head -1) == "$name" ]]; }
require_owned() { owned || { echo "Refusing: $serial is not $name" >&2; exit 1; }; }
prepare() {
  local dst=$ANDROID_HOME/cmdline-tools/latest
  mkdir -p "$dst" "$ANDROID_AVD_HOME" "$ANDROID_USER_HOME"
  # avdmanager derives its SDK root from the *physical* location of bin/avdmanager.
  # A symlink to the Homebrew executable (or ANDROID_HOME alone) is insufficient.
  if [[ ! -x $dst/bin/avdmanager ]]; then
    cp -R "$tools/bin" "$tools/source.properties" "$dst/"; ln -s "$tools/lib" "$dst/lib"
  fi
  for d in system-images emulator platform-tools; do
    [[ -d $sdk/$d ]] || { echo "Missing $sdk/$d" >&2; exit 2; }
    [[ -d $ANDROID_HOME/$d ]] || ln -s "$sdk/$d" "$ANDROID_HOME/$d"
  done
  # Newly downloaded build prerequisites live only in the overlay. Reuse existing consents.
  [[ -d $ANDROID_HOME/licenses ]] || cp -R "$sdk/licenses" "$ANDROID_HOME/"
  if [[ ! -f $ANDROID_AVD_HOME/$name.ini ]]; then
    echo no | "$dst/bin/avdmanager" create avd -n "$name" -k 'system-images;android-36;google_apis;arm64-v8a' -d pixel_6
    [[ -s $ANDROID_AVD_HOME/$name.avd/config.ini ]]
  fi
}
case "${1:-}" in
  state) echo "$state" ;;
  prepare) prepare ;;
  start)
    prepare
    if ! owned; then
      for p in "$port" "$((port+1))"; do
        if lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null; then echo "Port $p in use" >&2; exit 1; fi
      done
      "$adb" start-server
      nohup "$ANDROID_HOME/emulator/emulator" -avd "$name" -port "$port" -no-window -noaudio -no-metrics -no-snapshot -no-boot-anim -gpu swiftshader_indirect -camera-front none -camera-back none > "$state/emulator.raw" 2>&1 </dev/null &
    fi
    for ((n=0; n<180; n++)); do
      if owned && [[ $("$adb" -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r') == 1 ]]; then
        "$adb" -s "$serial" shell wm dismiss-keyguard
        echo "Booted $name ($serial)"; exit 0
      fi
      sleep 2
    done
    echo "Device did not boot; inspect private $state/emulator.raw" >&2; exit 1 ;;
  stop) require_owned; "$adb" -s "$serial" emu kill ;;
  adb) require_owned; shift; exec "$adb" -s "$serial" "$@" ;;
  *) echo 'Usage: device.sh {prepare|start|stop|state|adb ...}' >&2; exit 2 ;;
esac
