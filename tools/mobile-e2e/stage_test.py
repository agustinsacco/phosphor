#!/usr/bin/env python3
"""Check the QA-only composition seam without Gradle or an Android device."""
import json
from os import environ
from pathlib import Path
from shutil import copy, copytree
from subprocess import run
from tempfile import TemporaryDirectory
import unittest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent


class StageTest(unittest.TestCase):
    def stage(self, scratch, env=None):
        tools = Path(scratch)
        stage = tools / 'stage'
        app = stage / 'apps/mobile'
        (app / 'src/native').mkdir(parents=True)
        copy(ROOT / 'apps/mobile/app.json', app / 'app.json')
        copy(ROOT / 'apps/mobile/src/native/index.ts', app / 'src/native/index.ts')
        shared = stage / 'libs/shared'
        copytree(ROOT / 'libs/shared/src/host-protocol-testing', shared / 'src/host-protocol-testing')
        copy(ROOT / 'libs/shared/package.json', shared / 'package.json')
        for file in ('stage.py', 'qa-peer.ts.in'):
            copy(HERE / file, tools / file)
        device = tools / 'device.sh'
        device.write_text('#!/bin/sh\ncd "$(dirname "$0")" && pwd -P\n')
        device.chmod(0o700)
        gitdir = run(['git', '-C', str(ROOT), 'rev-parse', '--absolute-git-dir'],
                     check=True, capture_output=True, text=True).stdout.strip()
        result = run(['python3', str(tools / 'stage.py')], capture_output=True, text=True,
                     env={**environ, 'GIT_DIR': gitdir, **(env or {})})
        return result, app

    def test_replaces_the_real_fetch_port_in_a_disposable_copy(self):
        with TemporaryDirectory() as scratch:
            result, app = self.stage(scratch)
            self.assertEqual(result.returncode, 0, result.stderr)
            staged_index = (app / 'src/native/index.ts').read_text()
            self.assertIn('fetch: peer.fetch', staged_index)
            self.assertNotIn('fetch: expoFetch', staged_index)

    def test_qa_uses_the_web_shell_unless_asked_for_native(self):
        for env, shell in (({}, 'web'), ({'E2E_SHELL': 'native'}, 'native')):
            with TemporaryDirectory() as scratch:
                result, app = self.stage(scratch, env)
                self.assertEqual(result.returncode, 0, result.stderr)
                config = json.loads((app / 'app.json').read_text())
                self.assertEqual(config['expo']['extra']['phosphor']['shell'], shell)
        with TemporaryDirectory() as scratch:
            result, _ = self.stage(scratch, {'E2E_SHELL': 'WEB'})
            self.assertNotEqual(result.returncode, 0)


if __name__ == '__main__':
    unittest.main()
