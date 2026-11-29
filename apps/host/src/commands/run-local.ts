import type { WorkspaceLeases } from '../owner/lease'
import type { DaemonHeadroom } from '../session/headroom'
import { open, unlink } from 'node:fs/promises'
import { setTimeout } from 'node:timers/promises'
import { dirname, join, resolve } from 'node:path'
import { HOST_SIDECARS, type LocalModeFile, hostStateDirectory } from '@phosphor/shared/host-local'
import { errnoIs } from '@phosphor/session-runtime/fs-safety'
import {
  acquireOwnerLock,
  OwnerLockUnavailable,
  type OwnerLock,
} from '@phosphor/session-runtime/owner-lock/owner-lock'
import { OwnerLockBusy, type OwnerLockPorts } from '@phosphor/session-runtime/owner-lock/types'
import { piAgentDir } from '@phosphor/session-runtime/pi/pi-paths'
import { readLocalMode, readSidecar, writeSidecar } from '../config/sidecar'
import { IdentityFailure } from '../control/identity'
import { EnrollmentRefused, type ControlLink, type EnrollmentOffer } from '../control/link'
import type { LanePauses } from '../lanes/pause'
import type { LaneService } from '../lanes/service'
import type { HostStore } from '../lanes/store'
import type { LaneAdapter } from '../api/lanes'
import type { BrainSurfaceBinding } from '../api/brain-adapter'
import type { AppServices } from '../session/app-services'
import { runLogin } from './login'
import type { RunContext } from './run'
import { loadRunConfig, type RunConfig } from './run-state'
import type { RunParts } from './run-teardown'

/** How often a daemon whose owner lock a live Desktop holds tries again. */
export const OWNER_RETRY_MS = 30_000

/** The local-mode marker beside the config, or null for a headless Host. Unusable is a config failure (78). */
export function runLocalMode(context: RunContext): LocalModeFile | null {
  try {
    return readLocalMode(dirname(resolve(context.configPath)), context.uid)
  } catch {
    throw new IdentityFailure(
      'The local service marker is not usable. Run phosphor setup --local again.',
    )
  }
}

/** The local daemon as its owner calls see it. */
export interface LocalDaemon {
  leases?(): WorkspaceLeases | undefined
  readonly mode: LocalModeFile
  /** `owner-standby.json` holds the daemon back: no owner lock, lanes, routines, heartbeat or TCP API. */
  standby(): boolean
  /** Removes the standby marker durably; run then takes the owner lock and starts its lanes. */
  leaveStandby(): Promise<void>
  /**
   * `machine.owner release`, refused while a lane runs: writes the standby
   * marker durably. True when it did; false when already in standby.
   */
  release(): Promise<boolean>
  /**
   * After a release's answer: run drains and exits 75, so launchd or systemd
   * starts it again in standby, without the owner lock.
   */
  restartInStandby(): void
  /** Null in standby and during start-up. */
  link(): ControlLink | null
  /** `machine.enroll begin`: refused in standby (N13) and while enrolled. */
  beginEnrollment(): Promise<EnrollmentOffer>
  cancelEnrollment(): Promise<void>
}

/** The machine's lanes once they start: their service and the one lane adapter both listeners share. */
export interface LocalSocketLanes {
  service: LaneService
  adapter: LaneAdapter
  /** The TCP listener's connections, so `connectionsPerClient` holds across both listeners. */
  peers(): Iterable<{ clientId(): string | undefined }>
  /** The service pause `machine.pause` drives, while lanes run. */
  pauses?: LanePauses
  /** The Host's Brain surface, the same binding the TCP API serves; absent: no Brain. */
  brain?: BrainSurfaceBinding
}

/** The owner socket as run drives it. */
export interface LocalSocket {
  readonly appServices?: AppServices
  headroom?: DaemonHeadroom
  stop(): Promise<void>
  /**
   * Starts serving lanes, ops and the machine guard beside the owner calls.
   * Stopping it closes the lane connections and serves owner calls only again.
   */
  serveLanes?(lanes: LocalSocketLanes): { stop(): Promise<void> }
  /** The socket's connections, counted by the TCP listener's per-client admission. */
  connections?(): Iterable<{ clientId(): string | undefined }>
}

/**
 * Where D3's owner socket starts: in local mode once the state store is open,
 * standby included, before the owner lock and lanes. Stopped after teardown
 * has closed everything else.
 */
export type StartLocalSocket = (
  daemon: LocalDaemon,
  store: HostStore,
) => LocalSocket | Promise<LocalSocket>

export interface LocalDaemonPorts {
  leases?: LocalDaemon['leases']
  ownerLock?: OwnerLockPorts
  /** Ordinary lanes with a live pi process; a release waits for none. */
  liveLanes?(): number
  /** Brain Agent's reserved lanes mid-turn; a release waits for none. An idle one stops in the restart. */
  busyReservedLanes?(): number
  /**
   * Stops new work the moment a release is accepted, before its standby write yields: no lane
   * starts and a running pi takes reads and interrupts only. Returns the fence's lift.
   */
  fenceRelease?(): () => void
  /** Once the owner lock is held, release waits for startup to finish and any runtime to be ready. */
  runtimeReady?(): boolean
}

/** A release's view of run's runtime, as `run` wires it. */
export function runtimeReleasePorts(
  parts: Pick<RunParts, 'runtime'>,
  machineStarted: () => boolean,
): Pick<LocalDaemonPorts, 'liveLanes' | 'busyReservedLanes' | 'fenceRelease' | 'runtimeReady'> {
  return {
    liveLanes: () => parts.runtime?.liveLanes() ?? 0,
    busyReservedLanes: () => parts.runtime?.busyReservedLanes() ?? 0,
    fenceRelease: () => parts.runtime?.life.fenceRelease() ?? (() => {}),
    runtimeReady: () => machineStarted() && (parts.runtime?.life.state() ?? 'ready') === 'ready',
  }
}

/** `machine.owner release` while lanes run. */
export class ReleaseRefused extends Error {}

export const RELEASE_NOT_READY =
  'This service is starting or stopping its lanes. Try again shortly.'
export const RELEASE_FAILED_RESTARTING =
  'The release could not finish. This service restarts to recover; check its standby state before trying again.'

/** Runs `step` before the release run already has, which always runs too. */
function releaseFirst(parts: RunParts, step: () => Promise<void>) {
  const later = parts.release
  parts.release = async () => {
    try {
      await step()
    } finally {
      await later?.()
    }
  }
}

function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    const abort = () => reject(signal.reason as Error)
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  })
}

/** In-process `phosphor login`: its pending key, code and poll; the code goes to `offer`. */
function enrollInProcess(context: RunContext) {
  return (signal: AbortSignal, offer: (offer: EnrollmentOffer) => void) => {
    const now = context.now ?? Date.now
    return runLogin({
      ...context,
      signal: context.signal ? AbortSignal.any([signal, context.signal]) : signal,
      print: () => {},
      enrollment: (code) =>
        offer({
          userCode: code.userCode,
          fingerprint: code.fingerprint,
          expiresAt: new Date(now() + code.expiresInMs).toISOString(),
        }),
    })
  }
}

/** Removes the standby marker, then syncs its folder so the removal survives a crash. */
async function removeStandby(state: string) {
  await unlink(join(state, HOST_SIDECARS.standby)).catch((error: unknown) => {
    if (!errnoIs(error, 'ENOENT')) throw error
  })
  await syncFolder(state)
}

/** Writes the standby marker, then syncs its folder so it survives a crash. */
async function writeStandby(state: string, uid: number | undefined) {
  writeSidecar(state, HOST_SIDECARS.standby, { version: 1 }, { uid, known: [] })
  await syncFolder(state)
}

/**
 * A failed standby write leaves this daemon owning its lanes only once no marker remains: then
 * work may start again and the write's error is the answer. A marker it cannot prove removed keeps
 * the fence, refuses with a fixed message and asks for the restart, whose drain stops every pi
 * before the owner lock frees.
 */
async function afterFailedRelease(
  state: string,
  lift: (() => void) | undefined,
  owning: Pick<Owning, 'standby' | 'log' | 'restart'>,
  error: unknown,
): Promise<never> {
  const removed = await removeStandby(state).then(
    () => true,
    () => false,
  )
  if (removed && !owning.standby()) {
    lift?.()
    owning.log('owner.release_failed', { fenced: false })
    throw error
  }
  owning.log('owner.release_failed', { fenced: true })
  // After this refusal is answered, as a release's success is.
  setImmediate(owning.restart)
  throw new ReleaseRefused(RELEASE_FAILED_RESTARTING)
}

async function syncFolder(state: string) {
  const folder = await open(state, 'r')
  try {
    await folder.sync()
  } finally {
    await folder.close()
  }
}

interface Owning {
  standby(): boolean
  /** The owner lock is held: from then on a release waits for the runtime to be ready. */
  locked: boolean
  /** Asks run to drain and exit 75, the restart a release's answer leads to. */
  restart(): void
  /** Resolves once `leaveStandby` has run. */
  left(): Promise<void>
  log(event: string, fields?: Record<string, unknown>): void
}

/** Waits out standby, then takes the owner lock as `daemon`, retrying while a live holder has it. */
async function acquireWhenOwning(
  context: RunContext,
  owning: Owning,
  ports: LocalDaemonPorts,
  signal: AbortSignal,
): Promise<OwnerLock> {
  const wait = context.wait ?? ((ms, signal) => setTimeout(ms, undefined, { signal }))
  let busyLogged = false
  for (;;) {
    signal.throwIfAborted()
    if (owning.standby()) {
      owning.log('owner.standby')
      await Promise.race([owning.left(), aborted(signal)])
      continue
    }
    try {
      return await acquireOwnerLock(
        piAgentDir(context.env, context.home),
        'daemon',
        ports.ownerLock,
        { program: 'phosphor run', uid: context.uid },
      )
    } catch (error) {
      const busy =
        error instanceof OwnerLockBusy ||
        (error instanceof OwnerLockUnavailable && error.reason === 'contended')
      if (!busy)
        throw new IdentityFailure(error instanceof Error ? error.message : 'Owner lock failed.')
      if (!busyLogged)
        owning.log(
          'owner.busy',
          error instanceof OwnerLockBusy ? { holder: error.holder.owner } : {},
        )
      busyLogged = true
      await wait(OWNER_RETRY_MS, signal)
    }
  }
}

/** `machine.owner release`: refuses while lanes work, else fences new work and writes the marker. */
async function releaseOwner(
  context: RunContext,
  state: string,
  owning: Owning,
  ports: LocalDaemonPorts,
): Promise<boolean> {
  if (owning.standby()) return false
  if (owning.locked && ports.runtimeReady && !ports.runtimeReady())
    throw new ReleaseRefused(RELEASE_NOT_READY)
  const live = ports.liveLanes?.() ?? 0
  if (live > 0)
    throw new ReleaseRefused(
      `Stop this machine's ${live} running ${live === 1 ? 'lane' : 'lanes'} first.`,
    )
  if ((ports.busyReservedLanes?.() ?? 0) > 0)
    throw new ReleaseRefused('Brain Agent is working. Try again when its turn ends.')
  // Synchronously after the checks: nothing may start between them and the restart's drain.
  const lift = ports.fenceRelease?.()
  try {
    await writeStandby(state, context.uid)
  } catch (error) {
    await afterFailedRelease(state, lift, owning, error)
  }
  owning.log('owner.standby_entered')
  return true
}

export function createLocalDaemon(
  context: RunContext,
  mode: LocalModeFile,
  ports: LocalDaemonPorts = {},
) {
  const state = hostStateDirectory(context.env, context.home)
  let link: ControlLink | null = null
  let leave: () => void = () => {}
  let restart: () => void = () => {}
  const restartRequested = new Promise<void>((resolve) => (restart = resolve))
  const owning: Owning = {
    // A marker this Host cannot read still holds it back: never acquire while one exists.
    standby: () =>
      readSidecar(state, HOST_SIDECARS.standby, (raw) => raw, { uid: context.uid }).state !==
      'missing',
    locked: false,
    restart: () => restart(),
    left: () => new Promise<void>((resolve) => (leave = resolve)),
    log: (event, fields = {}) => context.log?.('host', event, fields),
  }
  const daemon: LocalDaemon = {
    leases: ports.leases,
    mode,
    standby: owning.standby,
    async leaveStandby() {
      await removeStandby(state)
      owning.log('owner.standby_left')
      leave()
    },
    release: () => releaseOwner(context, state, owning, ports),
    restartInStandby: owning.restart,
    link: () => link,
    async beginEnrollment() {
      if (owning.standby()) throw new EnrollmentRefused('standby')
      if (!link) throw new EnrollmentRefused('starting')
      return link.beginEnrollment()
    },
    cancelEnrollment: async () => link?.cancelEnrollment(),
  }
  return {
    daemon,
    /** Resolves once a release asked run to exit for a restart in standby. */
    restartRequested,
    enroll: enrollInProcess(context),
    /**
     * Starts the socket seam, then holds start-up until this daemon owns the
     * machine's lanes. A migration commits during standby, so leaving it
     * re-reads the config and the store's folders before the lanes start.
     */
    async own(
      parts: RunParts,
      store: HostStore,
      config: RunConfig,
      signal: AbortSignal,
    ): Promise<{ socket: LocalSocket | undefined; config: RunConfig }> {
      const socket = await context.startLocalSocket?.(daemon, store)
      if (socket) releaseFirst(parts, () => socket.stop())
      const waited = owning.standby()
      const lock = await acquireWhenOwning(context, owning, ports, signal)
      releaseFirst(parts, () => lock.release())
      owning.locked = true
      owning.log('owner.acquired')
      if (!waited) return { socket, config }
      const reloaded = await loadRunConfig(context, signal)
      return { socket, config: reloaded }
    },
    attach(started: ControlLink) {
      link = started
    },
  }
}

export type LocalRun = ReturnType<typeof createLocalDaemon>
