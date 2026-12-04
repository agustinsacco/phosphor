import { validRolePreset } from './subagent-presets'
import { isContextFilePrefs } from './context-files'
import { machineRecord } from './host-protocol-machine'
import { isMcpExposure, MCP_SERVER_NAME } from './mcp'
import { isValidContextBudgetValue } from './context-budget'
import { text, keys, isMachineAccountId } from './machine-settings-fields'
import { validMcpConfig } from './machine-settings-mcp'
import { mcpSecretProblem } from './mcp-write-policy'
import type { MachineSettingsPatch } from './machine-settings'
import { AGENT_BEHAVIOR_KEYS, validAgentBehaviorPatch } from './machine-agent-behavior'
import { AGENT_DIRECTIVE_KEYS } from './models/directives'
import { isGlobalInstructionsText } from './global-instructions'
import { isWebAccessKey, isWebAccessKeyValue } from './web-access'

type Scope = Pick<MachineSettingsPatch, 'section' | 'repositoryId'>

function validClaudeChange(c: Record<string, unknown>, read: Scope): boolean {
  let valid = false
  switch (c.type) {
    case 'claude.routing':
      valid =
        read.section === 'providers' &&
        keys(c, ['type', 'mode', 'pinnedId']) &&
        ['specific', 'ordered', 'round-robin'].includes(String(c.mode)) &&
        (c.pinnedId === undefined || isMachineAccountId(c.pinnedId))
      break
    case 'claude.remove':
      valid =
        read.section === 'providers' &&
        keys(c, ['type', 'accountId']) &&
        isMachineAccountId(c.accountId)
      break
    case 'claude.reorder':
      valid =
        read.section === 'providers' &&
        keys(c, ['type', 'ids']) &&
        Array.isArray(c.ids) &&
        c.ids.length <= 16 &&
        c.ids.every(isMachineAccountId) &&
        new Set(c.ids).size === c.ids.length
      break
    case 'claude.usage':
      valid =
        read.section === 'providers' &&
        keys(c, ['type', 'accountId']) &&
        isMachineAccountId(c.accountId)
      break
    case 'claude.refreshUsage':
      valid = read.section === 'providers' && keys(c, ['type'])
      break
  }
  return valid
}

function validAgentPatch(c: Record<string, unknown>, read: Scope): boolean {
  if (
    c.type !== 'agent.patch' ||
    read.section !== 'agent' ||
    !keys(c, ['type', 'patch']) ||
    !machineRecord(c.patch) ||
    !keys(c.patch, [
      'defaultProvider',
      'defaultModel',
      'defaultThinkingLevel',
      'contextBudget',
      'contextFiles',
      'autoNameLanes',
      'lowPriorityLanes',
      'agentDirectives',
      ...AGENT_BEHAVIOR_KEYS,
    ])
  )
    return false
  const p = c.patch
  // `null` clears a key (agentClearSupported); a Host deletes it, never writing null.
  const valid = Object.entries(p).every(([key, value]) =>
    AGENT_BEHAVIOR_KEYS.includes(key as (typeof AGENT_BEHAVIOR_KEYS)[number])
      ? validAgentBehaviorPatch(key, value)
      : value === null
        ? true
        : key === 'contextFiles'
          ? isContextFilePrefs(value)
          : key === 'contextBudget'
            ? typeof value === 'string' && (value === '' || isValidContextBudgetValue(value))
            : key === 'autoNameLanes' || key === 'lowPriorityLanes'
              ? typeof value === 'boolean'
              : key === 'agentDirectives'
                ? validDirectives(value)
                : key === 'defaultThinkingLevel'
                  ? ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(
                      String(value),
                    )
                  : text(value, 200),
  )
  return (
    valid &&
    !(
      read.repositoryId &&
      ('contextFiles' in p ||
        'contextBudget' in p ||
        'autoNameLanes' in p ||
        'lowPriorityLanes' in p ||
        'agentDirectives' in p)
    )
  )
}

/** Some of the generated blocks, each on or off. */
function validDirectives(value: unknown): boolean {
  return (
    machineRecord(value) &&
    keys(value, [...AGENT_DIRECTIVE_KEYS]) &&
    Object.values(value).every((on) => typeof on === 'boolean')
  )
}

function validInstructionsChange(c: Record<string, unknown>, read: Scope): boolean {
  return (
    c.type === 'instructions.write' &&
    read.section === 'instructions' &&
    !read.repositoryId &&
    keys(c, ['type', 'content']) &&
    isGlobalInstructionsText(c.content)
  )
}

export function validConnectorChange(
  c: Record<string, unknown>,
  read: Scope,
  source: 'settings' | 'admitted-op' = 'settings',
): boolean {
  let valid = false
  switch (c.type) {
    case 'mcp.remove':
      valid =
        read.section === 'connectors' &&
        keys(c, ['type', 'name']) &&
        typeof c.name === 'string' &&
        MCP_SERVER_NAME.test(c.name) &&
        c.name.length <= 64
      break
    case 'mcp.expose':
      return (
        source === 'admitted-op' &&
        read.section === 'connectors' &&
        keys(c, ['type', 'name', 'exposure', 'transport']) &&
        text(c.name, 64) &&
        MCP_SERVER_NAME.test(c.name) &&
        isMcpExposure(c.exposure) &&
        (c.transport === 'https' || c.transport === 'stdio')
      )
    case 'mcp.enabled':
      valid =
        read.section === 'connectors' &&
        keys(c, ['type', 'name', 'enabled']) &&
        typeof c.name === 'string' &&
        MCP_SERVER_NAME.test(c.name) &&
        c.name.length <= 64 &&
        typeof c.enabled === 'boolean'
      break
    case 'mcp.upsert':
      valid =
        read.section === 'connectors' &&
        keys(c, ['type', 'name', 'config', 'approveCode']) &&
        text(c.name, 64) &&
        MCP_SERVER_NAME.test(c.name) &&
        !c.name.startsWith('-') &&
        validMcpConfig(c.config) &&
        !mcpSecretProblem(c.config, read.repositoryId ? 'project' : 'global') &&
        (source === 'admitted-op'
          ? !Object.hasOwn(c, 'approveCode')
          : (c.approveCode === undefined || c.approveCode === true) &&
            (typeof c.config.command !== 'string' || c.approveCode === true))
      break
  }
  return valid
}

/** One key of the Host's own `web-search.json`: machine-wide, never a folder. */
function validWebAccessChange(c: Record<string, unknown>, read: Scope): boolean {
  return (
    c.type === 'webAccess.key' &&
    read.section === 'resources' &&
    !read.repositoryId &&
    keys(c, ['type', 'key', 'value']) &&
    isWebAccessKey(c.key) &&
    (c.value === null || isWebAccessKeyValue(c.value))
  )
}

export function validSettingsChange(c: Record<string, unknown>, read: Scope): boolean {
  return (
    (c.type === 'subagents.preset' &&
      read.section === 'resources' &&
      !read.repositoryId &&
      keys(c, ['type', 'preset']) &&
      validRolePreset(c.preset)) ||
    validClaudeChange(c, read) ||
    validAgentPatch(c, read) ||
    validConnectorChange(c, read) ||
    validInstructionsChange(c, read) ||
    validWebAccessChange(c, read)
  )
}
