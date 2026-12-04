/** Provider-scoped pi-subagents role defaults. Do not change authorization,
 * context inheritance, tools, role enablement or thinking ceilings. */
export const SUBAGENT_PRESETS = {
  worker: {
    label: 'Implementation',
    claude: 'claude-opus-5-5',
    codex: 'gpt-6.2-sol',
    thinking: 'medium',
  },
  oracle: {
    label: 'Deep reasoning',
    claude: 'claude-fable-5-2',
    codex: 'gpt-6.2-astra',
    thinking: 'high',
  },
  scout: { label: 'Recon', claude: 'inherit', codex: 'inherit', thinking: 'low' },
} as const
export type PresetRole = keyof typeof SUBAGENT_PRESETS
export interface RolePreset {
  role: PresetRole
  thinking: 'low' | 'medium' | 'high'
}
export function validRolePreset(v: unknown): v is RolePreset {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const p = v as Partial<RolePreset>
  return (
    Object.keys(p).length === 2 &&
    typeof p.role === 'string' &&
    Object.hasOwn(SUBAGENT_PRESETS, p.role) &&
    (p.thinking === 'low' || p.thinking === 'medium' || p.thinking === 'high')
  )
}
