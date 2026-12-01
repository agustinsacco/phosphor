import type { IpcInvokeMap, LocalMachineStatus, PhosphorPlatform } from '@shared/ipc'
import { localMachineLabel, localMachineName } from '@/lib/localMachine'

type Channel = 'app:localMachine' | 'app:localMachineAction' | 'app:relaunch'

/** Harness This Mac: Desktop runs its own lanes and has nothing to move. */
export const LOCAL_MACHINE_MOCK: ReadonlySet<string> = new Set<Channel>([
  'app:localMachine',
  'app:localMachineAction',
  'app:relaunch',
])

/**
 * `?localService=<name>` shows Settings → Advanced → Phosphor service in that
 * state, so each card can be seen and screenshotted in `npm run dev:web`.
 */
const SCENARIOS: Record<string, LocalMachineStatus> = {
  installed: {
    mode: 'in-app',
    migration: 'not-needed',
    install: { state: 'installed', version: '0.2.116' },
  },
  'installed-older': {
    mode: 'in-app',
    migration: 'not-needed',
    install: { state: 'installed', version: '0.2.116', latest: '0.2.120' },
  },
  locked: {
    mode: 'daemon',
    migration: 'not-needed',
    service: 'down',
    blocked: { reason: 'setup', waitingLanes: 12 },
    install: { state: 'failed', detail: 'systemctl --user: no user session' },
  },
  'install-failed': {
    mode: 'in-app',
    migration: 'not-needed',
    install: { state: 'failed', detail: 'pi: pi --version failed: env: node: No such file' },
  },
  'other-service': {
    mode: 'in-app',
    migration: 'consent-needed',
    notice: 'other-daemon',
    readOnly: true,
    otherService: { pid: 4242, role: 'phosphor run' },
  },
  waiting: { mode: 'in-app', migration: 'waiting' },
  'needs-update': {
    mode: 'in-app',
    migration: 'not-needed',
    install: {
      state: 'blocked',
      detail: 'Phosphor service 0.2.90 must update to 0.2.116 first.',
      version: '0.2.90',
      latest: '0.2.116',
    },
  },
  'release-missing': {
    mode: 'in-app',
    migration: 'not-needed',
    install: {
      state: 'failed',
      detail: 'Release not found: no Phosphor service release for this computer is published yet.',
    },
  },
  daemon: { mode: 'daemon', migration: 'committed', service: 'ready', serviceVersion: '0.2.116' },
}

const query = (name: string) =>
  typeof location === 'undefined' ? null : new URLSearchParams(location.search).get(name)

/** The harness platform: the browser's own, or `?platform=darwin|linux` to see the other's words. */
export function mockPlatform(): PhosphorPlatform {
  const forced = query('platform')
  if (forced === 'darwin' || forced === 'linux' || forced === 'win32') return forced
  return navigator.userAgent.includes('Mac')
    ? 'darwin'
    : navigator.userAgent.includes('Windows')
      ? 'win32'
      : 'linux'
}

function mockStatus(): LocalMachineStatus {
  return (
    SCENARIOS[query('localService') ?? ''] ?? {
      mode: 'in-app',
      migration: 'not-needed',
      brainOwner: 'desktop',
    }
  )
}

export function mockLocalMachineInvoke(channel: string): Promise<IpcInvokeMap[Channel]['result']> {
  if (channel === 'app:localMachine') return Promise.resolve(mockStatus())
  if (channel === 'app:relaunch')
    return Promise.resolve({ ok: false, message: 'The browser harness can’t restart Phosphor.' })
  return Promise.resolve(
    query('localService')
      ? {
          ok: true,
          message: `Restart Phosphor to try moving ${localMachineName()}’s lanes again.`,
          restart: true,
        }
      : {
          ok: false,
          message: `${localMachineLabel()} runs its lanes in Phosphor itself; there is nothing to do yet.`,
        },
  )
}
