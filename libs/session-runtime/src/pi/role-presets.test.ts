import { expect, it } from 'vitest'
import { parseSettingsPatch } from '@phosphor/shared/machine-settings'
import { applyRolePreset } from './agent-settings'

const choice = { role: 'worker', thinking: 'medium' } as const
it('preserves role restrictions and unrelated settings when applying the same-provider pair', () => {
  const original = {
    subagents: {
      maxThinking: 'low',
      agentOverridesByProvider: {
        'github-copilot': { worker: { model: 'custom' } },
        'openai-codex': { worker: { disabled: true, tools: ['read'] } },
      },
    },
  }
  const result = applyRolePreset(original, choice)
  expect(result).toEqual({
    subagents: {
      maxThinking: 'low',
      agentOverridesByProvider: {
        'github-copilot': { worker: { model: 'custom' } },
        'openai-codex': {
          worker: {
            disabled: true,
            tools: ['read'],
            model: 'openai-codex/gpt-6.2-sol',
            thinking: 'medium',
          },
        },
        'pi-claude-cli': { worker: { model: 'pi-claude-cli/claude-opus-5-5', thinking: 'medium' } },
      },
    },
  })
  expect(applyRolePreset(result, choice)).toEqual(result)
  expect(original.subagents.agentOverridesByProvider['openai-codex'].worker).not.toHaveProperty(
    'model',
  )
})
it('refuses to create an explicit override that bypasses the bulk builtin disable', () => {
  expect(() => applyRolePreset({ subagents: { disableBuiltins: true } }, choice)).toThrow(
    'Built-in roles are disabled',
  )
})

it('refuses to overwrite malformed role data', () => {
  expect(() =>
    applyRolePreset(
      { subagents: { agentOverridesByProvider: { 'openai-codex': { worker: false } } } },
      choice,
    ),
  ).toThrow('Nothing was overwritten')
})
it('keeps the machine mutation narrow; no arbitrary role settings, model, tools or folder paths', () => {
  const patch = (preset: unknown, extra = {}) =>
    parseSettingsPatch({
      section: 'resources',
      revision: 'a'.repeat(64),
      change: { type: 'subagents.preset', preset },
      ...extra,
    })
  expect(patch(choice)).toBeTruthy()
  for (const value of [
    { ...choice, tools: ['bash'] },
    { ...choice, role: '__proto__' },
    { ...choice, thinking: 'medium:high' },
    { ...choice, thinking: ['high'] },
    { ...choice, model: 'unrelated' },
    {},
  ])
    expect(patch(value)).toBeNull()
  expect(patch(choice, { section: 'agent' })).toBeNull()
  expect(patch(choice, { repositoryId: 'd188a6d8-f179-4203-8fe8-18937059df95' })).toBeNull()
})
