import { registerTailscaleHandlers } from './ipc/tailscale-handlers'
import { registerHostsHandlers } from './ipc/hosts-handlers'
import { registerPiSessionHandlers } from './ipc/pi-session-handlers'
import { registerAppHandlers, registerDebugLogHandlers } from './ipc/app-handlers'
import { registerArtifactsHandlers } from './ipc/artifacts-handlers'
import { registerClipboardHandlers } from './ipc/clipboard-handlers'
import { registerPiConfigHandlers } from './ipc/pi-config-handlers'
import { registerPiAuthHandlers } from './ipc/pi-auth-handlers'
import { registerClaudeAuthHandlers } from './ipc/claude-auth-handlers'
import { registerSessionsHandlers } from './ipc/sessions-handlers'
import { registerGitHandlers } from './ipc/git-handlers'
import { registerFsHandlers } from './ipc/fs-handlers'
import { registerPtyHandlers } from './ipc/pty-handlers'
import { registerMcpHandlers } from './ipc/mcp-handlers'
import { registerPackagesHandlers } from './ipc/packages-handlers'
import { registerUpdateHandlers } from './ipc/updates-handlers'
import { registerSkillsHandlers } from './ipc/skills-handlers'
import { registerMaintenanceHandlers } from './ipc/maintenance-handlers'
import { registerOptimizationHandlers } from './ipc/optimization-handlers'
import { registerRoutinesHandlers } from './ipc/routines-handlers'
import { registerFeedbackHandlers } from './ipc/feedback-handlers'
import { registerControlHandlers } from './ipc/control-handlers'
import { registerAccountHandlers } from './ipc/account-handlers'
import { registerVoiceHandlers } from './ipc/voice-handlers'
import { registerWritingHandlers } from './ipc/writing-handlers'
import { registerBrainHandlers, registerServiceLaneSessionHandler } from './ipc/brain-handlers'
import { registerOpsHandlers } from './ipc/ops-handlers'
import { registerLocalMachineHandlers } from './ipc/local-machine-handlers'
import { brainService, installBrainRecall } from './brain/runtime'
import { desktopBrainApp } from './brain/app-service'

/**
 * Register every IPC invoke handler, grouped by domain.
 *
 * Called once from main.ts on `app.whenReady()`. Each registrar owns one
 * channel prefix, so a new handler has exactly one obvious home.
 */
export function registerIpcHandlers(): void {
  registerPiSessionHandlers()
  registerAppHandlers()
  registerLocalMachineHandlers()
  registerDebugLogHandlers()
  registerArtifactsHandlers()
  registerClipboardHandlers()
  registerPiConfigHandlers()
  registerPiAuthHandlers()
  registerClaudeAuthHandlers()
  registerSessionsHandlers()
  registerGitHandlers()
  registerFsHandlers()
  registerPtyHandlers()
  registerMcpHandlers()
  registerPackagesHandlers()
  registerUpdateHandlers()
  registerSkillsHandlers()
  registerMaintenanceHandlers()
  registerOptimizationHandlers()
  registerRoutinesHandlers()
  registerFeedbackHandlers()
  registerAccountHandlers()
  registerControlHandlers()
  registerHostsHandlers()
  registerTailscaleHandlers()
  registerVoiceHandlers()
  registerWritingHandlers()
  installBrainRecall()
  registerBrainHandlers(brainService)
  registerServiceLaneSessionHandler((laneId) => desktopBrainApp.serviceLane(laneId))
  registerOpsHandlers()
}
