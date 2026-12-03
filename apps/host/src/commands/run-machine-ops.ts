import { piSessionsRoot } from '@phosphor/session-runtime/pi/pi-paths'
import { dirname, resolve } from 'node:path'
import { isWithinFolder } from '@phosphor/shared/paths'
import { createHostSandboxes } from '../features/sandboxes'
import { ownerTrash } from '../lanes/delete-target'
import { transcriptTrash } from '../lanes/delete'
import type { createRuntimeLanes } from '../lanes/runtime-host'
import type { LaneService } from '../lanes/service'
import type { HostMachine } from '../session/runtime'
import { daemonLanePorts } from '../ops/lane-ports'
import { startRunOps } from '../ops/service'
import type { MachineExecPorts } from '../ops/handlers/machine-exec'
import type { RunContext } from './run'
import { publishRoute } from './tailscale-publish'
import type { createRunAdministration } from './run-administration'
import type { createMachineCommands, HostLog, RunMachinePorts } from './run-machine'
import type { StartedRuntime } from './run-machine-runtime'
import type { RunParts } from './run-teardown'

/** Owner-authorized lane maintenance uses the same archive, stop, resume and delete services. */
export function laneManagement(
  administration: Pick<ReturnType<typeof createRunAdministration>, 'archives' | 'deleteLane'>,
  binding: ReturnType<typeof createRuntimeLanes>,
  parts: RunParts,
) {
  return {
    archives: administration.archives,
    deleteLane: administration.deleteLane,
    stopLane: binding.stopLane,
    resumeLane: binding.resumeLane,
    admitsResume(id: string) {
      const pauses = parts.services?.pauses
      const op = { type: 'lane.resume' } as const
      if (pauses?.admits(op) === false) return false
      pauses?.continued(id, op)
      return true
    },
  }
}

/** P2's sandboxes over the started lanes; their records share the folder service's queue. */
function runSandboxes(
  context: RunContext,
  ports: RunMachinePorts,
  started: StartedRuntime & Pick<ReturnType<typeof createMachineCommands>, 'resources'>,
) {
  const { runtime, live } = started
  return createHostSandboxes({
    ...context,
    local: !!ports.local,
    configPath: ports.config.path,
    stateDirectory: ports.stateDirectory,
    store: ports.store,
    leases: started.leases,
    live: (path) => runtime.list().some((s) => isWithinFolder(s.workspacePath, path)),
    trashItem: (file, owner) =>
      (
        ownerTrash(!!ports.local && owner, context.platform, context.trashRunner) ??
        transcriptTrash(ports.stateDirectory).move
      )(file),
    resourceChanged: live.lanesTopic.resourceChanged,
    changed: (roots) => {
      runtime.replaceRoots(roots)
      live.lanesTopic.repositoriesChanged()
    },
    serialize: (work) => started.resources.repositories.serialize(work),
  })
}

/** `machine.reach` publishes only the listener this Host has bound, at its actual port. */
function reachBoundPort(context: RunContext, parts: RunParts) {
  if (!parts.api)
    return Promise.resolve({
      exitCode: 69,
      message: 'This machine is not listening for other devices yet. Try again in a moment.',
      state: 'unknown' as const,
      endpoint: null,
      retry: true as const,
    })
  return parts.api.publish((port, open) => publishRoute(context, port, open))
}

/** `machine.exec` runs in the lane environment and never names this Host's own folders. */
function machineExecPorts(
  context: RunContext,
  ports: RunMachinePorts,
  started: { machine: Omit<HostMachine, 'log'>; log: HostLog },
): MachineExecPorts {
  const { machine, log } = started
  return {
    environment: () =>
      machine.shellEnvironment?.current() ?? { env: machine.env, secrets: machine.secrets ?? [] },
    hide: log.hide,
    privateFolders: [dirname(resolve(context.configPath)), ports.stateDirectory],
  }
}

/** Agent control over the started lane service, before routines can start a lane. */
export async function bindRunOps(
  context: RunContext,
  parts: RunParts,
  ports: RunMachinePorts,
  started: StartedRuntime &
    Pick<
      ReturnType<typeof createMachineCommands>,
      'management' | 'settingsOps' | 'resources' | 'laneCommand' | 'writes'
    > & {
      machine: Omit<HostMachine, 'log'>
      log: HostLog
      lanes: LaneService
    },
) {
  const { ops } = ports
  if (!ops) return
  const { runtime, live } = started
  parts.ops = await startRunOps({
    ...started.resources,
    workspaceLeases: started.leases,
    appServices: parts.services?.appServices,
    brainRecall: parts.brain?.recall ?? null,
    sandboxes: runSandboxes(context, ports, started),
    ...daemonLanePorts({
      runtime,
      laneCommand: started.laneCommand,
      live,
      endings: started.opsLanes.endings,
      pauses: () => parts.services?.pauses,
      env: started.machine.env,
      releaseEnv: context.env,
      home: context.home,
      platform: context.platform,
      stateDirectory: ports.stateDirectory,
      uid: context.uid,
      log: started.log.write,
    }),
    ...(started.writes ? { writes: started.writes } : {}),
    slot: ops.slot,
    sessionsRoot: piSessionsRoot(context.env, context.home),
    stateDirectory: ports.stateDirectory,
    configDirectory: dirname(resolve(context.configPath)),
    uid: context.uid,
    store: ports.store,
    lanes: started.lanes,
    management: started.management,
    settingsOps: { ...started.settingsOps, headroom: ports.headroom?.handlers },
    live,
    command: started.laneCommand,
    shellEnvironment: started.machine.shellEnvironment ?? null,
    machineExec: machineExecPorts(context, ports, started),
    ...(ports.local ? { reach: () => reachBoundPort(context, parts) } : {}),
    machineHealth: () => ({
      pi: started.machine.pi ? 'ready' : 'unavailable',
      control: !ops.enrolled.current
        ? 'not-enrolled'
        : ops.enrolled.current.authority.snapshot()
          ? 'last-heartbeat-accepted'
          : 'not-ready',
    }),
    editing: {
      runtime,
      sessionsRoot: piSessionsRoot(context.env, context.home),
      log: started.log.write,
      announce: (laneId) => {
        const summary = live.summaryFor(laneId)
        if (summary) live.lanesTopic.delta([summary])
      },
    },
    enrolledId: () => ops.enrolled.current?.identity.hostId ?? null,
    remote: ops.remote,
    directory: ops.directory,
    unattended: started.opsLanes.unattended,
    log: started.log.write,
    now: context.now,
  })
}
