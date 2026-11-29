#!/usr/bin/env python3
"""Drive ONLY the separately identified, network-incapable QA APK; no coordinates in scenarios."""
import hashlib
import json
import os
import re
import subprocess
import time
from pathlib import Path
from xml.etree import ElementTree

HERE = Path(__file__).resolve().parent
DEVICE = HERE / 'device.sh'
PKG = 'works.phosphor.mobile.qa'
READY = 'New lane on QA machine'
STATE = Path(subprocess.check_output([DEVICE, 'state'], text=True).strip())
OUT = STATE / 'evidence' / time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())


def adb(*args, binary=False):
    return subprocess.check_output([DEVICE, 'adb', *map(str, args)], text=not binary, timeout=60)


def shell(*args):
    return adb('shell', *args).strip()


def note(event, **fields):
    line = json.dumps(dict(event=event, **fields))
    print(line, flush=True)
    with (OUT / 'steps.jsonl').open('a') as file:
        print(line, file=file)


def tree():
    # Never archive UI dumps or device logs. Select in the expected package only.
    raw = adb('exec-out', 'uiautomator', 'dump', '/dev/tty', binary=True)
    end = b'</hierarchy>'
    if end not in raw:
        return []
    xml = raw[raw.index(b'<?xml'):raw.index(end) + len(end)]
    return [n.attrib for n in ElementTree.fromstring(xml).iter('node') if n.get('package') == PKG]


def match(label, *, gone=False, timeout=45):
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        nodes = tree()
        hits = [n for n in nodes if label in (n['text'], n['content-desc'], n['resource-id'])]
        if gone and nodes and not hits:
            return None
        if not gone and hits:
            return next((n for n in hits if n['clickable'] == 'true'), hits[0])
        time.sleep(.4)
    raise AssertionError(f"{label}: {'still visible' if gone else 'not visible'}")


def tap(label):
    node = match(label)
    if node['enabled'] != 'true':
        raise AssertionError(f'{label}: disabled')
    x, y, r, b = map(int, re.findall(r'\d+', node['bounds']))
    shell('input', 'tap', (x + r) // 2, (y + b) // 2)


def shot(name):
    if not tree():
        raise AssertionError('Not taking screenshot outside the QA activity')
    (OUT / f'{name}.png').write_bytes(adb('exec-out', 'screencap', '-p', binary=True))
    note(name)


def launch(cold=False):
    if cold:
        shell('am', 'force-stop', PKG)
    # Retain shell task state on foreground; no deep links or auth intent extras.
    result = shell('am', 'start', '-W', '-a', 'android.intent.action.MAIN', '-c',
                   'android.intent.category.LAUNCHER', '-n', PKG + '/.MainActivity')
    if 'Status: ok' not in result:
        raise AssertionError('Activity did not launch')
    total = re.search(r'TotalTime:\s*(\d+)', result)
    note('activity-start', cold=cold, androidMs=int(total[1]) if total else None)


def airplane(enabled):
    shell('cmd', 'connectivity', 'airplane-mode', 'enable' if enabled else 'disable')


def run():
    apk = STATE / 'qa.apk'
    commit = (STATE / 'qa.commit').read_text().strip()
    aapt = STATE / 'sdk/build-tools/37.0.0/aapt'
    badging = subprocess.check_output([aapt, 'dump', 'badging', apk], text=True)
    if not badging.startswith(f"package: name='{PKG}'") or 'android.permission.INTERNET' in badging:
        raise AssertionError('Not a network-incapable Phosphor QA APK')
    note('qa-input', commit=commit, apkSha256=hashlib.sha256(apk.read_bytes()).hexdigest(),
         api=shell('getprop', 'ro.build.version.sdk'), abi=shell('getprop', 'ro.product.cpu.abi'))
    adb('install', '-r', apk)
    if shell('pm', 'clear', PKG) != 'Success':
        raise AssertionError('Could not reset QA app')
    launch(cold=True)
    match('Sign in with GitHub')
    shot('cold-signed-out')
    tap('Sign in with GitHub')  # INERT QA peer, fake PKCE callback; no browser/credentials.
    match('Could not verify the machine directory. Refresh to try again.')
    shot('registration-failed')
    tap('Refresh machines')
    tap('Machines')
    match(READY)
    shot('verified-peer')
    launch(cold=True)
    tap('Machines')
    match(READY)
    shot('cold-restored')
    # Assert directory withdrawn while offline, then fresh proof before permitting create.
    try:
        airplane(True)
        match(READY, gone=True)
        shot('offline')
    finally:
        airplane(False)
    match(READY)
    shell('input', 'keyevent', 'KEYCODE_HOME')
    time.sleep(2)
    launch()
    match(READY)
    shot('reconnected')
    tap(READY)
    tap('First message')
    shell('input', 'text', 'QA%slane')
    if not re.search(r'mInputShown=true|mIsInputViewShown=true', shell('dumpsys', 'input_method')):
        raise AssertionError('Keyboard did not appear')
    shot('keyboard')
    shell('input', 'keyevent', 'KEYCODE_BACK')
    match('Create lane')
    if 'mInputShown=true' in shell('dumpsys', 'input_method'):
        raise AssertionError('Back did not dismiss keyboard')
    tap('Create lane')
    match('Scripted reply')
    shot('lane-transcript')
    tap('Review · Continue?')
    match('Scripted question')
    shot('review')
    tap('Approve')
    # Fresh AVD has no authenticator. Never weaken/replace the real local approval gate.
    match('Device confirmation not completed.')
    match('Scripted question')
    shot('approval-refused')
    try:
        airplane(True)
        match('Request no longer pending.')
        match('Approve', gone=True)
        shot('stale-review')
    finally:
        airplane(False)
    # A different connection must not revive the old review's decision button.
    match('Request no longer pending.')
    shell('input', 'keyevent', 'KEYCODE_BACK')
    shell('input', 'keyevent', 'KEYCODE_BACK')
    tap('Settings')
    tap('Sign out')
    tap('Confirm sign out')
    match('Sign in with GitHub')
    tap('Sign in with GitHub')
    tap('Machines')
    match('New lane on Second QA machine')
    match(READY, gone=True)
    shot('second-account-isolated')
    tap('Settings')
    tap('Sign out')
    tap('Confirm sign out')
    match('Sign in with GitHub')
    launch(cold=True)
    match('Sign in with GitHub')
    shot('cold-signed-out-again')
    note('flow-passed')


if __name__ == '__main__':
    os.umask(0o077)
    OUT.mkdir(parents=True)
    try:
        run()
    except Exception as exc:
        # Only our own fixed labels are safe to archive, never a failed command's raw stdout.
        note('flow-failed', reason=str(exc) if isinstance(exc, AssertionError) else type(exc).__name__)
        raise
