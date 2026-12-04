import type { ContextFilePrefs } from './context-files'
import type { AgentDirectivePrefs, ClaudeRoutingMode, ClaudeUsageSnapshot } from './models'
import type { GlobalInstructions } from './global-instructions'
import type { ThinkingLevel } from './rpc'
import type { MachineAgentBehavior } from './machine-agent-behavior'
import type { RolePreset } from './subagent-presets'
import type { WebAccessKey } from './web-access'
import { machineRecord, type MachineClaude, type MachineProvider } from './host-protocol-machine'
import { MCP_SERVER_NAME, type McpExposure, type McpServerConfig } from './mcp'
import { text, keys, repositoryId } from './machine-settings-fields'
import { validSettingsChange } from './machine-settings-change'
export { isMachineAccountId } from './machine-settings-fields'

export const MACHINE_SETTINGS_SECTIONS = [
  'providers',
  'connectors',
  'agent',
  'resources',
  'advanced',
  'instructions',
] as const
export type MachineSettingsSection = (typeof MACHINE_SETTINGS_SECTIONS)[number]
export interface MachineAccount {
  id: string
  label: string
  email?: string
  plan?: string
  organization?: string
  loggedIn: boolean | null
  cooldownUntil: number | null
  usage: ClaudeUsageSnapshot | null
  lanes: { id: string; title: string; active: boolean }[]
}
export interface MachineAgentDefaults extends MachineAgentBehavior {
  defaultProvider?: string
  defaultModel?: string
  defaultThinkingLevel?: ThinkingLevel
  contextFiles?: ContextFilePrefs
  contextBudget: string
  autoNameLanes: boolean
  /**
   * The Host reads `autoNameLanes` at each lane's first prompt. Absent from
   * Hosts that bind it at boot, where a change needs a service restart.
   */
  namingLive?: true
  /** The generated blocks the Host appends at lane start. Absent from Hosts that predate them. */
  agentDirectives?: AgentDirectivePrefs
  /**
   * New lanes run at a lower CPU priority (nice 10), and everything they start
   * inherits it, so a busy lane cannot starve the desktop. Read at each lane
   * start. Absent from Hosts that predate it.
   */
  lowPriorityLanes?: boolean
}
/** Each key may be `null`: the Host deletes it, so it inherits again. */
type Clearable<T> = { [K in keyof T]?: T[K] | null }
/**
 * Only the keys sent change; nested groups and directive switches merge into
 * the Host's own. `null` clears a key or nested field, on a Host whose read
 * carries `agentClearSupported`; older Hosts refuse it.
 */
export type MachineAgentPatch = Clearable<
  Omit<MachineAgentDefaults, 'agentDirectives' | 'compaction' | 'retry' | 'namingLive'>
> & {
  compaction?: Clearable<NonNullable<MachineAgentBehavior['compaction']>> | null
  retry?: Clearable<NonNullable<MachineAgentBehavior['retry']>> | null
  agentDirectives?: Partial<AgentDirectivePrefs> | null
}
export type MachineSettings = {
  section: MachineSettingsSection
  revision: string
  /** Explicit Host-owned registered folder id, never a client path. */
  repositoryId?: string
  providers?: {
    providers: MachineProvider[]
    claude: MachineClaude
    accounts: MachineAccount[]
    mode: ClaudeRoutingMode
    pinnedId?: string
    authenticating: boolean
    /** `lane.create` honours `claudeAccountId`. Absent from Hosts that predate it. */
    startAccount?: true
  }
  connectors?: {
    servers: {
      name: string
      scope: 'global' | 'project'
      transport: 'https' | 'stdio'
      enabled: boolean
      exposure: string
      state?: string
      tools?: number
      /** pi signs in to it with MCP OAuth (`mcpUsesOAuth`). Older Hosts leave it out. */
      oauth?: boolean
      /** A global server the folder's file overrides (enabled, exposure). Older Hosts leave it out. */
      overridden?: true
    }[]
    checkedAt?: number
    inactiveNames?: string[]
    trusted: boolean | null
    legacy: boolean
    malformed: boolean
  }
  projectTrusted?: boolean
  agentBehaviorSupported?: boolean
  /** `agent.patch` accepts `null` to clear a key. Absent from Hosts that predate it. */
  agentClearSupported?: true
  agent?: MachineAgentDefaults
  resources?: {
    packages: {
      spec: string
      name: string
      version?: string
      installed: boolean
      scope: string
      filtered?: boolean
      contents?: { extensions: number; skills: number; prompts: number; themes: number }
    }[]
    /**
     * pi-web-access's provider keys in the Host's `web-search.json`: which are
     * configured, by name. Values never leave the Host. Absent from Hosts that predate it.
     */
    rolePresets?: true
    webAccess?: { configured: WebAccessKey[]; exists: boolean; malformed: boolean }
  }
  /** pi's global context file in the Host's agent directory; `revision` is the file's. */
  instructions?: GlobalInstructions
  advanced?: {
    platform: string
    hostVersion: string
    configPath: string
    piAgentDir: string
    path: string[]
    environment: { name: string; available: boolean; passed: boolean }[]
    /**
     * The pi the Host runs: its version, where it is installed and its agent
     * folder. Absent from Hosts that predate it.
     */
    pi?: { version?: string; path: string; agentDir: string }
  }
}
export type MachineSettingsChange =
  | { type: 'subagents.preset'; preset: RolePreset }
  | { type: 'claude.routing'; mode: ClaudeRoutingMode; pinnedId?: string }
  | { type: 'claude.remove'; accountId: string }
  | { type: 'claude.reorder'; ids: string[] }
  | { type: 'claude.refreshUsage' }
  | { type: 'claude.usage'; accountId: string }
  | { type: 'agent.patch'; patch: MachineAgentPatch }
  | { type: 'mcp.upsert'; name: string; config: McpServerConfig; approveCode?: true }
  | { type: 'mcp.remove'; name: string }
  | { type: 'mcp.expose'; name: string; exposure: McpExposure; transport: 'stdio' | 'https' }
  | { type: 'mcp.enabled'; name: string; enabled: boolean }
  | { type: 'instructions.write'; content: string }
  /** Set one Web access key (`resources`, machine-wide), or clear it with `null`. */
  | { type: 'webAccess.key'; key: WebAccessKey; value: string | null }
export interface MachineSettingsPatch {
  section: MachineSettingsSection
  repositoryId?: string
  revision: string
  change: MachineSettingsChange
}
export function parseSettingsRead(
  v: unknown,
): { section: MachineSettingsSection; repositoryId?: string } | null {
  if (
    !machineRecord(v) ||
    !keys(v, ['section', 'repositoryId']) ||
    !MACHINE_SETTINGS_SECTIONS.includes(v.section as MachineSettingsSection) ||
    (v.repositoryId !== undefined &&
      (!repositoryId(v.repositoryId) ||
        !['connectors', 'agent', 'resources'].includes(String(v.section))))
  )
    return null
  return {
    section: v.section as MachineSettingsSection,
    ...(v.repositoryId ? { repositoryId: v.repositoryId as string } : {}),
  }
}
export function parseSettingsPatch(v: unknown): MachineSettingsPatch | null {
  if (
    !machineRecord(v) ||
    !keys(v, ['section', 'repositoryId', 'revision', 'change']) ||
    !text(v.revision, 64) ||
    !/^[a-f0-9]{64}$/.test(v.revision) ||
    !machineRecord(v.change)
  )
    return null
  const read = parseSettingsRead({ section: v.section, repositoryId: v.repositoryId })
  if (!read) return null
  const c = v.change
  const valid = validSettingsChange(c, read)
  return valid
    ? { ...read, revision: v.revision, change: c as unknown as MachineSettingsChange }
    : null
}

export const MACHINE_TASKS = [
  'claude.installProvider',
  'claude.installCli',
  'package.install',
  'package.update',
  'package.remove',
  'mcp.login',
  'mcp.logout',
  /** `pi auth logout <provider>`: removes the sign-in `/login` stored on the Host. */
  'provider.logout',
  'folder.trust',
  /** The Host's own signed `phosphor update`: no version, folder or argument from the caller. */
  'host.update',
] as const
export interface MachineTaskOp {
  type: 'machine.task'
  task: (typeof MACHINE_TASKS)[number]
  name?: string
  repositoryId?: string
}
/** The only package source syntax accepted by guided administration or read back to clients. */
export function isMachinePackageSpec(value: unknown): value is string {
  return (
    text(value, 256) &&
    /^npm:(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:@[a-zA-Z0-9._~^+-]+)?$/.test(value)
  )
}

export function parseMachineTask(v: unknown): MachineTaskOp | null {
  if (
    !machineRecord(v) ||
    !keys(v, ['type', 'task', 'name', 'repositoryId']) ||
    v.type !== 'machine.task' ||
    !MACHINE_TASKS.includes(v.task as MachineTaskOp['task']) ||
    (v.repositoryId !== undefined && !repositoryId(v.repositoryId))
  )
    return null
  const task = v.task as MachineTaskOp['task']
  if (task.startsWith('package.') && !isMachinePackageSpec(v.name)) return null
  if (
    task.startsWith('mcp.') &&
    (!text(v.name, 64) || !MCP_SERVER_NAME.test(v.name) || v.name.startsWith('-'))
  )
    return null
  if (task === 'provider.logout' && !(text(v.name, 64) && /^[a-z0-9][a-z0-9._-]*$/.test(v.name)))
    return null
  if (task === 'folder.trust' && !v.repositoryId) return null
  if (v.repositoryId !== undefined && !task.startsWith('mcp.') && task !== 'folder.trust')
    return null
  if (
    v.name !== undefined &&
    !task.startsWith('mcp.') &&
    !task.startsWith('package.') &&
    task !== 'provider.logout'
  )
    return null
  return {
    type: 'machine.task',
    task,
    ...(v.name ? { name: v.name as string } : {}),
    ...(v.repositoryId ? { repositoryId: v.repositoryId as string } : {}),
  }
}
