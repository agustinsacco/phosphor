import { sendToLane, receiptResponse } from '@phosphor/host-client/lane-ops'
import { readFeature, HostReadFailure } from '@phosphor/host-client/read-features'
import { writeFeature } from '@phosphor/host-client/write-features'
import { uploadAttachments } from '@phosphor/host-client/attachments'
import { bytesToHex } from '@phosphor/host-client/crypto'
import { laneSubagentHistory, laneSubagentInspect } from '@phosphor/host-client/lane-reads'
import type { WriteLane } from '@phosphor/host-client/ports'
import { remoteLaneKey, type HostCapability } from '@phosphor/shared/remote-host'
import { parseClientFrame, type LaneOp } from '@phosphor/shared/host-protocol'
import type { IpcInvokeMap } from '@phosphor/shared/ipc'
import type { ExtensionUIResponse, ThinkingLevel } from '@phosphor/shared/rpc'
import type { MobileConnection, MobileIdentity } from './host-transport'
import type { MobileLaneStream } from './lane-view'
import type { machineApprovals } from '../native/approvals/machine'
import { parseFileParams, parseFileResult } from '@phosphor/shared/host-protocol-files'
import type { SubagentInspectRequest } from '@phosphor/shared/subagent-inspect'

export interface LanePorts {
  hostId: string
  laneId: string
  clientId: string
  connection(): MobileConnection | undefined
  label(): string
  stream(): MobileLaneStream | null
  approvals: ReturnType<typeof machineApprovals>
  now: () => number
  /** Attachment checksums; WebCrypto when absent (Hermes has none, so native passes it). */
  sha256?: MobileIdentity['sha256']
}
function admission(p: LanePorts, cap: HostCapability = 'sessions.read') {
  const c = p.connection(),
    view = c?.snapshot(),
    lane = view?.lanes.find((l) => l.laneId === p.laneId)
  if (
    !c ||
    view?.state !== 'ready' ||
    !view.capabilities.includes('sessions.read') ||
    !view.capabilities.includes(cap) ||
    !lane
  )
    throw new Error('Lane unavailable.')
  return { c, lane }
}
// Refuse malformed UI input locally. A failed wire write would otherwise close a healthy socket.
export function validateLaneCommand(op: LaneOp, laneId?: string, fence?: number) {
  if (
    !parseClientFrame(
      JSON.stringify({
        type: 'command',
        requestId: '00000000-0000-4000-8000-000000000000',
        op,
        laneId,
        fence,
      }),
    ).ok
  )
    throw new Error('Invalid lane command.')
}
function writer(p: LanePorts) {
  return async (op: LaneOp, cap: HostCapability = 'sessions.control') => {
    const { c, lane } = admission(p, cap)
    if (!c.snapshot().capabilities.includes('sessions.control')) throw new Error('Read-only lane.')
    const holder = lane.control.controller
    if (
      holder &&
      holder.clientId !== p.clientId &&
      op.type !== 'control.take' &&
      op.type !== 'lane.markRead'
    )
      throw new Error('Take control first.')
    validateLaneCommand(op, p.laneId, lane.control.fence)
    const result = await sendToLane(c, op, p.laneId, lane.control.fence)
    if (result.status === 'rejected' && result.code === 'conflict')
      throw new Error('changed-on-disk')
    const response = receiptResponse(op.type, result, p.label())
    if (!response.success) throw new Error(response.error)
    // Receipted commands can settle across reconnects; never expose a prior enrollment's result.
    if (admission(p, cap).c !== c) throw new Error('Lane connection changed.')
    return response.data
  }
}
function workspace(p: LanePorts): WriteLane {
  const { c } = admission(p),
    generation = c.incarnation().generation
  function check(cap: HostCapability) {
    if (admission(p, cap).c !== c || generation !== c.incarnation().generation)
      throw new Error('Lane connection changed.')
  }
  return {
    workspacePath: remoteLaneKey(p.hostId, p.laneId),
    laneId: p.laneId,
    call: async (cap, method, params) => {
      check(cap)
      const r = await c.call(method, params)
      check(cap)
      if (!r.ok) throw new HostReadFailure(r.error.code)
      return r.data
    },
    write: async (op) => {
      check('workspaces.write')
      const data = await writer(p)(op, 'workspaces.write')
      check('workspaces.write')
      return data
    },
  }
}
function files(p: LanePorts) {
  const root = remoteLaneKey(p.hostId, p.laneId),
    path = (v: string) => `${root}/${v}`
  function read<
    C extends
      | 'fs:listFiles'
      | 'fs:readFile'
      | 'git:statusMap'
      | 'git:showFileAt'
      | 'skills:list'
      | 'skills:readFile',
  >(channel: C, ...args: IpcInvokeMap[C]['args']) {
    return readFeature(channel, args, workspace(p)) as Promise<IpcInvokeMap[C]['result']>
  }
  function write<
    C extends
      'fs:writeFile' | 'fs:createFile' | 'fs:createDir' | 'fs:trash' | 'fs:rename' | 'fs:transfer',
  >(channel: C, ...args: IpcInvokeMap[C]['args']) {
    return writeFeature(channel, args, workspace(p)) as Promise<IpcInvokeMap[C]['result']>
  }
  return {
    files: () => read('fs:listFiles', root),
    file: (name: string) => read('fs:readFile', path(name)),
    changes: () => read('git:statusMap', root),
    async diff(path?: string, staged?: boolean) {
      const params = parseFileParams('git.diff', { laneId: p.laneId, path, staged })
      if (!params) throw new Error('Invalid diff request.')
      const r = parseFileResult(
        'git.diff',
        await workspace(p).call('workspaces.read', 'git.diff', params),
      )
      if (!r || !('diff' in r)) throw new Error('Unreadable diff.')
      return r.diff
    },
    fileAt: (ref: string, name: string) => read('git:showFileAt', root, ref, name),
    writeFile: (name: string, text: string, revision: string) =>
      write('fs:writeFile', path(name), text, revision),
    createFile: (name: string) => write('fs:createFile', path(name)),
    createDirectory: (name: string) => write('fs:createDir', path(name)),
    rename: (from: string, to: string) => write('fs:rename', path(from), path(to)),
    trash: (name: string) => write('fs:trash', path(name)),
    transfer: (from: string, dir: string, mode: 'copy' | 'move') =>
      write('fs:transfer', root, path(from), dir ? path(dir) : root, mode),
    skills: () => read('skills:list', root),
    skill: (name: string, file: string) => read('skills:readFile', path(`skill:${name}`), file),
    upload: async (input: IpcInvokeMap['hosts:uploadAttachments']['args'][1]) => {
      const { sha256 } = p
      if (!sha256 && !globalThis.crypto?.subtle?.digest)
        throw new Error('Attachment checksums unavailable on this device.')
      const digest = sha256 && (async (bytes: Uint8Array) => bytesToHex(await sha256(bytes)))
      return uploadAttachments(input, workspace(p), digest)
    },
  }
}
async function subagent<T>(p: LanePorts, read: (c: MobileConnection, id: string) => Promise<T>) {
  const { c } = admission(p),
    generation = c.incarnation().generation
  const data = await read(c, p.laneId)
  if (admission(p).c !== c || generation !== c.incarnation().generation)
    throw new Error('Lane connection changed.')
  return data
}
export function laneActions(p: LanePorts) {
  const send = writer(p)
  const command = async (op: LaneOp) => {
    await send(op)
    if (['set_model', 'set_thinking_level', 'lane.resume', 'lane.stop'].includes(op.type)) {
      const stream = p.stream()
      if (stream?.hostId === p.hostId && stream.laneId === p.laneId) stream.reload()
    }
  }
  return {
    send: (message: string) => command({ type: 'prompt', message }),
    steer: (message: string) => command({ type: 'steer', message }),
    followUp: (message: string) => command({ type: 'follow_up', message }),
    clearQueue: () => command({ type: 'clear_queue' }),
    abort: () => command({ type: 'abort' }),
    stop: () => command({ type: 'lane.stop' }),
    resume: () => command({ type: 'lane.resume' }),
    setModel: (provider: string, modelId: string) =>
      command({ type: 'set_model', provider, modelId }),
    setThinking: (level: ThinkingLevel) => command({ type: 'set_thinking_level', level }),
    takeControl: () => command({ type: 'control.take' }),
    releaseControl: () => command({ type: 'control.release' }),
    markRead: () => command({ type: 'lane.markRead', upTo: admission(p).lane.attention }),
    respond: (response: ExtensionUIResponse, stillReviewed: () => void = () => {}) =>
      respond(p, response, stillReviewed),
    subagents: () => subagent(p, laneSubagentHistory),
    inspectSubagent: (req: SubagentInspectRequest) => subagent(p, laneSubagentInspect(req)),
    ...files(p),
  }
}

async function respond(p: LanePorts, response: ExtensionUIResponse, stillReviewed: () => void) {
  const stream = p.stream()
  if (!stream || stream.hostId !== p.hostId || stream.laneId !== p.laneId)
    throw new Error('Dialog unavailable.')
  const { c, lane } = admission(p, 'sessions.control'),
    fence = lane.control.fence,
    generation = c.incarnation().generation
  if (lane.control.controller?.clientId !== p.clientId) throw new Error('Take control first.')
  stillReviewed()
  await stream.respond(response, async (request, review) => {
    if (request.method === 'confirm' && review && 'confirmed' in response) {
      const i = await p.approvals.inspect(p.hostId, { dialogId: request.id })
      if (
        i.confirmId !== review.confirmId ||
        i.digest !== review.digest ||
        i.expiresAt !== review.expiresAt ||
        i.dialogId !== request.id ||
        i.title !== request.title ||
        i.message !== request.message ||
        i.expiresAt <= p.now() ||
        i.state !== 'pending' ||
        (response.confirmed && i.items.some((item) => item.confirmId))
      )
        throw new Error('Approval is no longer current or needs target review.')
    }
    if (stream !== p.stream() || !stream.current(request))
      throw new Error('Dialog is no longer pending.')
    const latest = admission(p, 'sessions.control')
    if (
      latest.c !== c ||
      generation !== c.incarnation().generation ||
      latest.lane.control.controller?.clientId !== p.clientId ||
      latest.lane.control.fence !== fence
    )
      throw new Error('Controller or connection changed.')
    const op = { type: 'extension_ui_response' as const, response }
    validateLaneCommand(op, p.laneId, fence)
    stillReviewed()
    const accepted = receiptResponse(op.type, await sendToLane(c, op, p.laneId, fence), p.label())
    if (!accepted.success || p.connection() !== c) throw new Error('Decision not confirmed.')
  })
}
