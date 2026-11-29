#!/usr/bin/env python3
"""Check the QA-only composition seam without Gradle or an Android device."""
from os import environ
from pathlib import Path
from shutil import copy, copytree
from subprocess import run
from tempfile import TemporaryDirectory
import unittest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent


class StageTest(unittest.TestCase):
    def test_replaces_the_real_fetch_port_in_a_disposable_copy(self):
        with TemporaryDirectory() as scratch:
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
                         env={**environ, 'GIT_DIR': gitdir})
            self.assertEqual(result.returncode, 0, result.stderr)
            staged_index = (app / 'src/native/index.ts').read_text()
            self.assertIn('fetch: peer.fetch', staged_index)
            self.assertNotIn('fetch: expoFetch', staged_index)


if __name__ == '__main__':
    unittest.main()
