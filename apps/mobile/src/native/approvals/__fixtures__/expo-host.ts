import { ed25519 } from '@noble/curves/ed25519.js'
import { createNativeIdentity } from '@phosphor/host-client/noble-identity'
import { createRemoteApi, type RemoteControl } from '@phosphor/remote-api'
import { formatKeyFingerprint, type MachineView } from '@phosphor/shared/control-api'
import { encodeBase64url } from '@phosphor/shared/host-grant'
import type { ClientFrame, FrameSocket } from '@phosphor/shared/host-protocol'
import type { OpsRunRequest, OpsRunResult } from '@phosphor/shared/host-protocol-ops'
import { createFakeHost } from '@phosphor/shared/host-protocol-testing/fake-host'
import { createLoopbackPair } from '@phosphor/shared/host-protocol-testing/loopback'
import type { ConfirmInfo } from '@phosphor/shared/ops'
import { createOpsAdapter } from '../../../../../host/src/ops/adapter'
import { createOpsGuard } from '../../../bridge/ops-guard'
import type { ApprovalResult } from '../../approval'
import { createExpoApprovals } from '../review'
import type { ReviewAnswer, ReviewSheet } from '../session'
import { choose } from './review-harness'

export const OWNER = '11111111-1111-4111-8111-111111111111'
export const CLIENT = '22222222-2222-4222-8222-222222222222'
export const HOST = '33333333-3333-4333-8333-333333333333'
export const CONFIRM = '44444444-4444-4444-8444-444444444444'
const ISSUER = 'https://control.invalid'
const ENDPOINT = 'https://expo-approvals.tail.ts.net'
const SECRET = new Uint8Array(32).fill(7)
const CAPS = ['sessions.read', 'sessions.control'] as const

const unused = () => {
  throw new Error('Unused by this fixture.')
}
const ok = (data?: unknown): OpsRunResult => ({ status: 'ok', text: 'ok', applies: 'now', data })

/**
 * The Expo broker's R composition with the trusted reviewer as its `ApprovalPort`, dialing a
 * fake Host whose every `ops.run` frame, call or command, goes to the REAL Host ops adapter
 * (`apps/host/src/ops/adapter.ts`). `decisions` lists what the Host dispatcher executed;
 * `laneAnswers` lists the dialog replies that reached the Host.
 */
export async function expoHost() {
  let next = 0
  const identity = createNativeIdentity({
    getRandomValues: (bytes) => bytes.fill(++next % 251),
    randomUUID: () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`,
  })
  const world = createWorld()
  const { host, machine, publicKey, now, serverTime } = await makeHost(identity)
  // Without a handler the fake announces no ops; the adapter answers before it would run.
  host.ops(() => {
    throw new Error('The fake Host must not serve ops.run here.')
  })
  const adapter = createOpsAdapter({
    dispatcher: { run: async (_p, request) => dispatch(world, request) },
  })
  const approvals = createExpoApprovals({
    connection: (hostId) => remote.hosts.connection(hostId),
    lanes: () => remote.lanes,
    gate: { confirm: () => world.biometric() },
    ui: { ask: (sheet) => world.answer(sheet) },
    authority: () => ({ owner: OWNER, client: CLIENT, document: 'doc', epoch: 1 }),
    now: Date.now,
  })
  const remote = createRemoteApi({
    platform: 'linux',
    control: (events) => control(events, { machine, serverTime, now, publicKey }),
    socket: async (url) => {
      if (url !== 'wss://expo-approvals.tail.ts.net/v1/stream') throw Error('Wrong endpoint')
      const pair = createLoopbackPair()
      world.pairs.push(pair)
      host.attach(intercept(pair.server, adapter, world))
      return pair.client
    },
    hash: identity.sha256,
    identity,
    notifications: { notify: async () => false, attention: async () => {} },
    effects: { save: unused, openExternal: unused },
    approvals,
  })
  const guard = createOpsGuard()
  /** The broker router's order: the guard, then R. A refusal never reaches R. */
  async function realm(channel: string, ...args: unknown[]) {
    const verdict = guard.admitInvoke(channel, args)
    if (!verdict.ok) return { refused: verdict.code }
    return bypass(channel, ...args)
  }
  /** A guard bug: the call goes straight to R and its approval port. */
  async function bypass(channel: string, ...args: unknown[]) {
    const invoke = remote.api.invoke as (channel: string, ...args: unknown[]) => Promise<unknown>
    return invoke(channel, ...args).then(
      (value) => ({ value }),
      (error: Error) => ({ error: error.message }),
    )
  }
  await remote.refresh()
  await ready(remote)
  return {
    world,
    host,
    remote,
    approvals,
    realm,
    bypass,
    ready: () => ready(remote),
    dispose() {
      remote.dispose()
      host.stop()
    },
  }
}

export function confirmInfo(change: Partial<ConfirmInfo> = {}): ConfirmInfo {
  return {
    confirmId: CONFIRM,
    op: 'lane.stop',
    digest: 'a'.repeat(64),
    title: 'Phosphor: Stop',
    message: 'Stop this lane',
    items: [{ hostId: null, op: 'lane.stop', ids: ['lane'], labels: ['Lane'] }],
    expiresAt: Date.now() + 60_000,
    state: 'pending',
    origin: { kind: 'machine', label: 'Studio' },
    ...change,
  }
}

function createWorld() {
  return {
    record: confirmInfo(),
    decisions: [] as OpsRunRequest[],
    opsFrames: [] as ClientFrame[],
    laneAnswers: [] as unknown[],
    /** Ops whose dispatch never answers, to hold a decision in flight. */
    hang: new Set<string>(),
    pairs: [] as ReturnType<typeof createLoopbackPair>[],
    answer: choose('approve') as (sheet: ReviewSheet) => Promise<ReviewAnswer>,
    biometric: async (): Promise<ApprovalResult> => 'approved',
  }
}
type World = ReturnType<typeof createWorld>
function dispatch(world: World, request: OpsRunRequest): Promise<OpsRunResult> | OpsRunResult {
  if (world.hang.has(request.op)) return new Promise(() => {})
  if (request.op === 'confirm.info' || request.op === 'confirm.status') return ok(world.record)
  if (request.op === 'confirm.list') return ok([world.record])
  if (request.op.startsWith('confirm.') || request.op.startsWith('brain.')) {
    world.decisions.push(request)
    if (request.op === 'confirm.approve' || request.op === 'confirm.deny')
      world.record = {
        ...world.record,
        state: request.op === 'confirm.approve' ? 'approved' : 'denied',
      }
    return ok(world.record)
  }
  world.decisions.push(request)
  return ok()
}

/**
 * Splits client frames: `ops.run` to the real adapter, the rest to the fake. A dialog reply
 * is recorded and receipted here, since the fake only knows the dialogs it opened itself.
 */
function intercept(
  server: FrameSocket,
  adapter: ReturnType<typeof createOpsAdapter>,
  world: World,
): FrameSocket {
  const link = adapter({
    connectionId: 'c'.repeat(16),
    client: { id: CLIENT, label: 'Phone' },
    caps: [...CAPS],
    socket: server,
    principal: { kind: 'grant-user', clientId: CLIENT },
  })!
  server.onClose(() => link.close?.())
  return {
    ...server,
    onMessage(cb) {
      server.onMessage((text) => {
        const frame = JSON.parse(text) as ClientFrame
        if (
          (frame.type === 'call' && frame.method === 'ops.run') ||
          (frame.type === 'command' && frame.op.type === 'ops.run')
        ) {
          world.opsFrames.push(frame)
          link.handle(frame, [...CAPS])
          return
        }
        if (frame.type === 'command' && frame.op.type === 'extension_ui_response') {
          world.laneAnswers.push(frame.op.response)
          const receipt = { requestId: frame.requestId, status: 'done', fence: frame.fence }
          server.send(JSON.stringify({ type: 'receipt', receipt }))
          return
        }
        cb(text)
      })
    },
  }
}

function control(
  events: Parameters<Parameters<typeof createRemoteApi>[0]['control']>[0],
  host: { machine: MachineView; serverTime: string; now: number; publicKey: string },
): RemoteControl {
  return {
    view: () => ({ account: { status: 'signed-out' } }),
    session: () => ({ clientId: CLIENT }),
    generation: () => 1,
    refresh: async () => events.invalidate(OWNER),
    signIn: unused,
    signOut: unused,
    invalidate: unused,
    dispose: () => {},
    machines: async () => ({ ok: true, machines: [host.machine], serverTime: host.serverTime }),
    lookup: unused,
    approve: unused,
    rename: unused,
    setMachineReach: unused,
    remove: unused,
    configure: unused,
    grant: async () => ({
      grant: `phosphor-grant.v1.YQ.${'A'.repeat(86)}`,
      expiresAt: new Date(host.now + 300_000).toISOString(),
      host: { id: HOST, endpoint: ENDPOINT, publicKey: host.publicKey },
    }),
  }
}

async function makeHost(identity: ReturnType<typeof createNativeIdentity>) {
  const key = ed25519.getPublicKey(SECRET)
  const publicKey = encodeBase64url(key)
  const now = Date.now()
  const serverTime = new Date(now).toISOString()
  const machine: MachineView = {
    id: HOST,
    endpoint: ENDPOINT,
    label: 'Fixture Host',
    hostname: 'fixture',
    platform: 'linux',
    arch: 'arm64',
    hostVersion: '1.0.0',
    keyFingerprint: formatKeyFingerprint(await identity.sha256(key)),
    enrolledAt: serverTime,
    lastSeenAt: serverTime,
    state: 'running',
    readiness: null,
    lanes: null,
  }
  const host = createFakeHost({
    expectations: { iss: ISSUER, hostId: HOST, owner: OWNER, epoch: 1 },
    id: identity.randomUUID,
    epoch: () => '0123456789abcdef',
    sign: (bytes) => ed25519.sign(bytes, SECRET),
    verify: () => false,
    verifyGrant: () => ({
      v: 1,
      iss: ISSUER,
      kid: 'fixture',
      sub: OWNER,
      sid: OWNER,
      hostId: HOST,
      epoch: 1,
      client: { id: CLIENT, label: 'Phone' },
      caps: [...CAPS],
      iat: Math.floor(now / 1000),
      exp: Math.floor(now / 1000) + 300,
      jti: '0123456789abcdef',
    }),
  })
  return { host, machine, publicKey, now, serverTime }
}

async function ready(remote: ReturnType<typeof createRemoteApi>) {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const snapshot = (await remote.api.invoke('hosts:snapshot'))[HOST]
    if (snapshot?.state === 'ready') return
    await new Promise<void>((resolve) => setTimeout(resolve, 10))
  }
  throw Error('Fake Host did not reach ready')
}
