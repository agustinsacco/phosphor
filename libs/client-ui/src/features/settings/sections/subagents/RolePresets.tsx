import { useState } from 'react'
import { Button, Row } from '@/components/form'
import { errorText } from '@phosphor/shared/errors'
import {
  SUBAGENT_PRESETS,
  type PresetRole,
  type RolePreset,
} from '@phosphor/shared/subagent-presets'
import { useHostSection } from '../../machine/HostSection'

export function HostRolePresets() {
  const { settings, repositoryId } = useHostSection()
  if (repositoryId || !settings.data?.resources?.rolePresets)
    return (
      <p className="text-text-secondary">
        Open machine-wide Settings on a Host with role preset support.
      </p>
    )
  return (
    <RolePresets
      save={async (preset) => {
        if (!(await settings.change({ type: 'subagents.preset', preset })))
          throw new Error('Preset not saved. Check settings access and retry.')
      }}
    />
  )
}

export function RolePresets({ save }: { save: (preset: RolePreset) => Promise<void> }) {
  const [role, setRole] = useState<PresetRole>('worker')
  const [thinking, setThinking] = useState<RolePreset['thinking']>('medium')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const preset = SUBAGENT_PRESETS[role]
  async function apply() {
    setBusy(true)
    try {
      await save({ role, thinking })
      setMessage('Saved. New lanes use this preset unless a higher-priority override applies.')
    } catch (error) {
      setMessage(errorText(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <fieldset disabled={busy} className="mt-2 space-y-2">
      <Row
        title="Role"
        description="Apply a preset to Claude CLI and Codex parents on this machine."
      >
        <select
          aria-label="Subagent role"
          value={role}
          onChange={(e) => {
            const next = e.target.value as PresetRole
            setRole(next)
            setThinking(SUBAGENT_PRESETS[next].thinking)
            setMessage('')
          }}
        >
          {Object.entries(SUBAGENT_PRESETS).map(([id, p]) => (
            <option key={id} value={id}>
              {p.label} ({id})
            </option>
          ))}
        </select>
      </Row>
      <p className="text-text-secondary">
        Claude: <code>{preset.claude}</code> · Codex: <code>{preset.codex}</code>
      </p>
      <Row
        title="Thinking"
        description="Only model and thinking change. Tool restrictions and thinking ceilings stay in place."
      >
        <select
          aria-label="Subagent thinking"
          value={thinking}
          onChange={(e) => {
            setThinking(e.target.value as RolePreset['thinking'])
            setMessage('')
          }}
        >
          {['low', 'medium', 'high'].map((level) => (
            <option key={level}>{level}</option>
          ))}
        </select>
      </Row>
      <Button onClick={() => void apply()}>Apply role preset</Button>
      <p role="status">{message}</p>
    </fieldset>
  )
}
