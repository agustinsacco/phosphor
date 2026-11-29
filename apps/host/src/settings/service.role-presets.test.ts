import { afterEach, expect, it } from 'vitest'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  removeSettingsFixtures,
  settingsServiceFixture,
} from './__fixtures__/settings-service.fixture'

afterEach(removeSettingsFixtures)

it('saves role presets only against the reviewed machine revision', async () => {
  const f = await settingsServiceFixture()
  const path = join(f.agentDir, 'settings.json')
  await writeFile(path, JSON.stringify({ subagents: { modelScope: { enforce: true } } }), {
    mode: 0o600,
  })
  const before = await f.read('resources')
  expect(before.resources?.rolePresets).toBe(true)
  const change = { type: 'subagents.preset', preset: { role: 'oracle', thinking: 'high' } } as const
  expect((await f.patch('resources', change, before.revision)).ok).toBe(true)
  const saved = JSON.parse(await readFile(path, 'utf8'))
  expect(saved.subagents).toMatchObject({
    modelScope: { enforce: true },
    agentOverridesByProvider: {
      'pi-claude-cli': { oracle: { model: 'pi-claude-cli/claude-fable-5-2', thinking: 'high' } },
      'openai-codex': { oracle: { model: 'openai-codex/gpt-6.2-astra', thinking: 'high' } },
    },
  })
  expect((await f.patch('resources', change, before.revision)).ok).toBe(false)
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(saved)
})
