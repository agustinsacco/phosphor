#!/usr/bin/env python3
"""Drive ONLY the separately identified, network-incapable QA APK; no coordinates in scenarios.

The app is the WebView realm over the native broker: UIAutomator reads the page through the
WebView's accessibility tree, and the native review and alerts as ordinary views."""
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
EMPTY_HOME = 'No lanes yet. Start one with New lane.'
# The broker's refusal of a Host call while the phone is offline (src/bridge/realm-link.ts).
NOT_SENT = 'Not sent: the phone was offline or in the background.'
WEBVIEW = 'android.webkit.WebView'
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


def labels(node):
    return node['text'], node['content-desc'], node['resource-id']


def match(label, *, gone=False, prefix=False, contains=False, native=False, timeout=45):
    """A node by its visible or accessibility label. `native` needs a window with no WebView:
    the trusted review is a system modal above the realm, never part of the page."""
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        nodes = tree()
        hits = [n for n in nodes if any(v == label or (prefix and v.startswith(label))
                                        or (contains and label in v) for v in labels(n))]
        if native and any(n['class'] == WEBVIEW for n in nodes):
            hits = []
        if gone and nodes and not hits:
            return None
        if not gone and hits:
            return next((n for n in hits if n['clickable'] == 'true'), hits[0])
        time.sleep(.4)
    raise AssertionError(f"{label}: {'still visible' if gone else 'not visible'}")


def count(label, n, timeout=45):
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        if sum(label in labels(node) for node in tree()) == n:
            return
        time.sleep(.4)
    raise AssertionError(f'{label}: not shown {n} times')


def tap(label, **how):
    node = match(label, **how)
    if node['enabled'] != 'true':
        raise AssertionError(f'{label}: disabled')
    x, y, r, b = map(int, re.findall(r'\d+', node['bounds']))
    shell('input', 'tap', (x + r) // 2, (y + b) // 2)


def type_into_field(text):
    """The realm's one text field on screen (its placeholder is not exposed as a label)."""
    field = next((n for n in tree() if n['class'] == 'android.widget.EditText'), None)
    if not field:
        raise AssertionError('No text field')
    x, y, r, b = map(int, re.findall(r'\d+', field['bounds']))
    shell('input', 'tap', (x + r) // 2, (y + b) // 2)
    shell('input', 'text', text)


def keyboard(shown, message, timeout=10):
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        state = shell('dumpsys', 'input_method')
        # The IME's own mIsInputViewShown outlives a hide; only mInputShown says it is gone.
        visible = re.search(r'mInputShown=true|mIsInputViewShown=true', state)
        if (bool(visible) if shown else 'mInputShown=true' not in state):
            return
        time.sleep(.4)
    raise AssertionError(message)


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


def network_back(timeout=30):
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        if 'Active default network: none' not in shell('dumpsys', 'connectivity'):
            return
        time.sleep(.4)
    raise AssertionError('Network did not return')


def offline_create_is_not_sent():
    """Offline, the broker sends nothing to the Host: the page is told, and the lane never exists
    (Home later lists exactly one). Back online, the next create dials a fresh Host session."""
    try:
        airplane(True)
        # The native lifecycle hears the network drop asynchronously; give it a moment.
        time.sleep(3)
        type_into_field('Offline%slane')
        back()
        keyboard(False, 'Back did not dismiss keyboard')
        tap('Start lane')
        match(NOT_SENT, contains=True)
        shot('offline-not-sent')
    finally:
        airplane(False)
    network_back()
    back()
    match('Start lane')


def back():
    shell('input', 'keyevent', 'KEYCODE_BACK')


def left_app(timeout=15):
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        if not tree():
            return
        time.sleep(.4)
    raise AssertionError('Back at Home did not leave the app')


def sign_in():
    """INERT QA peer, fake PKCE callback; no browser or credentials. A page loaded after
    sign-out may publish no accessibility tree on Android WebView until it changes: then nothing
    but the WebView carries a label, and the page's one control is reached by keyboard focus."""
    try:
        tap('Sign in with GitHub', timeout=20)
    except AssertionError:
        if any(n['class'] != WEBVIEW and (n['text'] or n['content-desc']) for n in tree()):
            raise
        note('sign-in-by-keyboard')
        shell('input', 'keyevent', 'KEYCODE_TAB')
        shell('input', 'keyevent', 'KEYCODE_ENTER')


def sign_out(cold=False):
    tap('Settings')
    tap('Phosphor account')
    tap('Sign out')
    match('Sign out', gone=True)
    # Staying warm keeps the QA peer, which alternates its two accounts per sign-in; a cold
    # start shows the persisted signed-out state.
    if cold:
        launch(cold=True)
        match('Sign in with GitHub')


def approval_reaches_native_review():
    # The lane's dialog is the page's; its Approve only asks native code for a review.
    match('Scripted question')
    shot('realm-dialog')
    tap('Approve')
    # The trusted review is a system modal: no WebView in the window, the Host's own words.
    match('Scripted question', native=True)
    match('Approve', native=True)
    shot('native-review')
    tap('Approve', native=True)
    # A fresh AVD has no strong biometric. Never weaken or replace the real approval gate.
    match('Biometric enrollment required')
    shot('approval-refused')
    tap('OK')
    # Nothing was sent: the dialog is still pending in the lane.
    match('Scripted question')
    tap('Not now', prefix=True)
    match('Scripted question', gone=True)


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
    sign_in()
    match(EMPTY_HOME)
    shot('home')
    launch(cold=True)
    match(EMPTY_HOME)
    shot('cold-restored')
    tap('New lane')
    match('Start lane')
    offline_create_is_not_sent()
    type_into_field('QA%slane')
    keyboard(True, 'Keyboard did not appear')
    shot('keyboard')
    back()
    keyboard(False, 'Back did not dismiss keyboard')
    match('Start lane')
    tap('Start lane')
    approval_reaches_native_review()
    match('Scripted reply')
    shot('lane')
    type_into_field('Second%sprompt')
    back()
    keyboard(False, 'Back did not dismiss keyboard')
    tap('Send message')
    match('Second prompt')
    count('Scripted reply', 2)
    shot('lane-reply')
    # Android Back walks the page history (lane, then New lane), then Home leaves the app.
    back()
    match('Start lane')
    back()
    match('RECENT · 1')
    shot('home-with-lane')
    back()
    left_app()
    note('back-left-app')
    # Back finished the activity: the app composes a new runtime, and with it the QA peer's
    # in-process fake Host starts empty (a real Host keeps its lanes). Still signed in.
    launch()
    match(EMPTY_HOME)
    sign_out()
    sign_in()
    tap('Machines')
    match('Second QA machine', prefix=True)
    match('QA machine', prefix=True, gone=True)
    shot('second-account-isolated')
    sign_out(cold=True)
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
