"""Create the QA composition only inside a private git archive of the app (build.sh).

No runtime/Metro flags in the real app. Reusing the real entry here matters: this
is not another router or a second rendering of the shell with pre-loaded data.
"""
import json
import os
import shutil
from pathlib import Path
from subprocess import check_output

here = Path(__file__).resolve().parent
stage = Path(check_output([here / 'device.sh', 'state'], text=True).strip()) / 'stage'
app = stage / 'apps/mobile'
shared = stage / 'libs/shared'
config = json.loads((app / 'app.json').read_text())
qa = config['expo']
qa.update(name='Phosphor QA', scheme='phosphor-qa')
qa['android'].update(package='works.phosphor.mobile.qa', blockedPermissions=['android.permission.INTERNET'])
# QA tests the WebView shell by default; E2E_SHELL=native keeps the React Native screens runnable.
shell = os.environ.get('E2E_SHELL', 'web')
if shell not in ('web', 'native'):
    raise SystemExit('E2E_SHELL must be web or native')
qa['extra']['phosphor'] = dict(controlUrl='https://control.qa.invalid', nativePush=False, shell=shell,
                             supabase=dict(url='https://auth.qa.invalid', key='sb_publishable_qaonlyfixture'))
(app / 'app.json').write_text(json.dumps(config, indent=2))
# Copy precisely the two model entry points and their implementation (no Jest or conformance suites).
source = shared / 'src/host-protocol-testing'
model = shared / 'src/qa-model'
model.mkdir(exist_ok=True)
for file in ['fake-host.ts', 'loopback.ts', 'loopback-state.ts']:
    shutil.copy2(source / file, model / file)
shutil.copytree(source / 'fake-host', model / 'fake-host', dirs_exist_ok=True, ignore=shutil.ignore_patterns('*.test.ts'))
pkg = json.loads((shared / 'package.json').read_text())
for name in ['fake-host', 'loopback']:
    pkg['exports'][f'./qa-model/{name}'] = f'./src/qa-model/{name}.ts'
(shared / 'package.json').write_text(json.dumps(pkg, indent=2))
# Change only external ports at the actual production composition root. Fail on drift.
native = app / 'src/native'
index = native / 'index.ts'
revision = check_output(['git', '-C', here, 'rev-parse', 'HEAD'], text=True).strip()
text = "import { createQaPeer } from './qa-peer'\n" + index.read_text()
for before, after in [
    ('const connected = networkSignal()', 'const peer = createQaPeer(config)\n  const connected = networkSignal()'),
    ("import { fetch as expoFetch } from 'expo/fetch'\n", ''),
    ('fetch: expoFetch', 'fetch: peer.fetch'),
    ('openAuthSession: openSystemAuthSession', "openAuthSession: async (_url, redirect) => ({ type: 'success', url: `${redirect}&code=qa` })"),
    ('clientLabel: platformClientLabel', f"clientLabel: 'Phosphor QA {revision}'"),
    ('socket: openPlatformSocket', 'socket: peer.socket'),
    ('connected.dispose()', 'connected.dispose()\n      peer.stop()'),
]:
    if text.count(before) != 1:
        raise SystemExit('QA composition seam changed: ' + before)
    text = text.replace(before, after)
index.write_text(text)
shutil.copy2(here / 'qa-peer.ts.in', native / 'qa-peer.ts')
