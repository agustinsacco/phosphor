import { randomUUID } from 'node:crypto'
import { vi } from 'vitest'
import {
  CONTROL,
  TARGET,
  sessionBody,
  nodeRandom,
  fakeFetch,
} from '../../src/native/__fixtures__/auth'
import { composeNativeRuntime } from '../../src/native/runtime'
import { enrolled, link, lifecycle, disposals } from './mobile-host-fixture'
import { openSession } from '../../src/app-client/session'
import { project } from '../../src/app-client/project'
import { bindCommands } from '../../src/app-client/commands'
/** Approvals require enrolled strong biometrics. */
const strongBiometric = async () => 'biometric-strong' as const

export async function liveSession() {
  const t = enrolledFixture(),
    wire = link(t),
    device = lifecycle()
  const { impl, calls } = directoryFetch(t)
  const authenticate = vi.fn(async () => ({ success: true }))
  const runtime = composeNativeRuntime({
    config: { supabase: TARGET, controlUrl: CONTROL, nativePush: false, shell: 'native' },
    random: nodeRandom,
    fetch: impl,
    secureStore: { getItem: async () => null, setItem: async () => {}, deleteItem: async () => {} },
    openAuthSession: async (_, url) => ({ type: 'success', url: url + '&code=fixture' }),
    socket: wire.socket,
    lifecycle: device,
    localAuth: { enrolledLevel: strongBiometric, foreground: device.active, authenticate },
    haptics: { impact: async () => {}, selection: async () => {}, notification: async () => {} },
    push: {
      permission: async () => 'denied',
      requestPermission: async () => 'denied',
      deviceToken: async () => {
        throw Error()
      },
    },
    liveActivity: {
      supported: () => false,
      start: () => {
        throw Error()
      },
      existing: () => [],
      foreground: device.active,
      now: Date.now,
    },
    clientLabel: 'Phone',
    now: Date.now,
  })
  await runtime.account.restore()
  await runtime.account.signIn()
  const session = openSession(runtime)
  disposals.push(session.dispose)
  await session.refresh()
  const client = session.snapshot().client!
  await vi.waitFor(() => {
    if (!client.getSnapshot().hosts[0]?.view?.repositories.length) throw Error('not ready')
  })
  const repositoryId = client.getSnapshot().hosts[0]!.view!.repositories[0]!.id
  function render() {
    const snapshot = client.getSnapshot(),
      data = project(snapshot, t.session.clientId, undefined, true)
    return {
      data,
      ...bindCommands({
        snapshot,
        data,
        client,
        runtime,
        active: session.active,
        reviewGuard: () => () => {},
        picker: { read: async () => [], pick: async () => null },
        reload: () => {},
        terminal: async () => {
          throw Error()
        },
      }),
    }
  }
  return {
    ...wire,
    ...t,
    runtime,
    render,
    session,
    client,
    repositoryId,
    device,
    authenticate,
    calls,
    unrelated: randomUUID(),
  }
}

function directoryFetch(t: ReturnType<typeof enrolled>) {
  const serverTime = new Date().toISOString()
  const machine = {
    ...t.machine,
    label: 'Isolated Host',
    hostname: 'fixture',
    platform: 'linux',
    arch: 'x64',
    enrolledAt: serverTime,
    hostVersion: null,
    lastSeenAt: null,
    state: null,
    readiness: null,
    lanes: null,
  }
  return fakeFetch({
    [`POST ${TARGET.url}/auth/v1/token?grant_type=pkce`]: () => ({
      status: 200,
      body: sessionBody({ userId: t.session.ownerId, sessionId: t.session.sessionId }),
    }),
    [`POST ${CONTROL}/api/v1/clients`]: () => ({
      status: 200,
      body: { client: { id: t.session.clientId, label: 'Phone' } },
    }),
    [`GET ${CONTROL}/api/v1/clients`]: () => ({
      status: 200,
      body: {
        clients: [
          {
            id: t.session.clientId,
            label: 'Phone',
            kind: 'desktop',
            createdAt: serverTime,
            lastSeenAt: null,
            revokedAt: null,
          },
        ],
      },
    }),
    [`GET ${CONTROL}/api/v1/machines`]: () => ({
      status: 200,
      body: { serverTime, machines: [machine] },
    }),
    [`POST ${CONTROL}/api/v1/grants`]: () => ({ status: 200, body: t.grant() }),
  })
}

const enrolledFixture = () =>
  enrolled([
    'sessions.read',
    'sessions.control',
    'workspaces.read',
    'workspaces.write',
    'artifacts.read',
  ])
