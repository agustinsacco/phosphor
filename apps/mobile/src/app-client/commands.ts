import { parseRemoteLaneKey, remoteLaneKey } from '@phosphor/shared/remote-host'
import { ALL_THINKING_LEVELS } from '@phosphor/shared/thinking'
import type { MobileSnapshot, MobileClient } from '../data/mobile-client'
import type { NativeRuntime } from '../native/runtime'
import {
  MobileActionError,
  type Attachment,
  type LaneCommand,
  type MobileData,
  type StartLane,
} from '../ui/model'
import type { Picker } from './picker'
import { dialogKey, machineReviewKey } from './project'
import type { HostCatalog } from './reads'
export function changed(): never {
  throw new MobileActionError('State changed. Review the latest Host state before trying again.')
}
interface Commands {
  client: MobileClient
  snapshot: MobileSnapshot
  data: MobileData
  runtime: NativeRuntime
  catalogs?: HostCatalog[]
  active: () => boolean
  picker: Picker
  reload: () => void
  terminal: (
    key: string,
    cmd: Extract<LaneCommand, { type: 'terminalInput' | 'openTerminal' }>,
    check: () => void,
  ) => Promise<void>
}
export function bindCommands(p: Commands) {
  const { client, snapshot: s, data, runtime } = p
  function host(id: string) {
    const before = s.hosts.find((h) => h.id === id)?.view,
      now = client.getSnapshot().hosts.find((h) => h.id === id)?.view
    if (
      !p.active() ||
      !before ||
      before.state !== 'ready' ||
      !now ||
      now.state !== 'ready' ||
      now.connectionToken !== before.connectionToken ||
      !now.capabilities.includes('sessions.read')
    )
      changed()
    return now
  }
  function target(key: string, selected = true) {
    const { hostId, laneId } = parseRemoteLaneKey(key) ?? changed(),
      base = s.hosts.find((h) => h.id === hostId)?.view?.lanes.find((l) => l.laneId === laneId)
    const check = () => {
      const l = host(hostId).lanes.find((l) => l.laneId === laneId),
        watch = client.getSnapshot().lane
      if (
        !l ||
        !base ||
        l.control.fence !== base.control.fence ||
        l.control.controller?.clientId !== base.control.controller?.clientId ||
        l.pause ||
        (selected && (watch?.hostId !== hostId || watch.laneId !== laneId))
      )
        changed()
      return l
    }
    check()
    return {
      check,
      hostId,
      laneId,
      a: client.lane(hostId, laneId),
      row: data.lanes.find((l) => l.key === key) ?? changed(),
    }
  }
  async function confirm(title: string, check: () => void) {
    check()
    if ((await runtime.approval.confirm(title)) !== 'approved')
      throw new MobileActionError('Device confirmation not completed.')
    check()
  }
  async function lane(key: string, cmd: LaneCommand) {
    const { check, row, a } = target(key)
    if (!row.commands?.includes(cmd.type)) changed()
    switch (cmd.type) {
      case 'steer':
        return a.steer(cmd.text)
      case 'followUp':
        return a.followUp(cmd.text)
      case 'stop':
        return a.abort()
      case 'takeControl':
        return a.takeControl()
      case 'releaseControl':
        return a.releaseControl()
      case 'model': {
        if (!row.model?.options.some((o) => o.id === cmd.value)) changed()
        const [provider, id] = JSON.parse(cmd.value) as [string, string]
        return a.setModel(provider, id)
      }
      case 'thinking': {
        const level = ALL_THINKING_LEVELS.find((l) => l === cmd.value)
        if (!level || !row.thinking?.options.some((o) => o.id === level)) changed()
        return a.setThinking(level)
      }
      case 'review': {
        const reviewed = s.lane?.approvals.find((x) => dialogKey(x.request) === cmd.reviewId)
        if (
          !reviewed ||
          reviewed.request.method !== 'confirm' ||
          !row.reviews?.find((r) => r.id === cmd.reviewId)?.canDecide
        )
          changed()
        const validate = () => {
          check()
          if (
            !client.getSnapshot().lane?.approvals.some((d) => d.request === reviewed.request) ||
            (reviewed.expiresAt !== null && reviewed.expiresAt <= Date.now())
          )
            changed()
        }
        await confirm(reviewed.request.title, validate)
        await a.respond({
          type: 'extension_ui_response',
          id: reviewed.request.id,
          confirmed: cmd.decision === 'approve',
        })
        runtime.haptic('approved')
        return
      }
      case 'saveFile': {
        if (!row.files?.some((f) => f.id === cmd.id && f.revision === cmd.revision)) changed()
        try {
          await a.writeFile(cmd.id, cmd.text, cmd.revision)
        } finally {
          p.reload()
        }
        return
      }
      case 'openTerminal':
      case 'terminalInput':
        return p.terminal(key, cmd, check)
    }
  }
  async function machineDecision(id: string, approve: boolean) {
    for (const c of p.catalogs ?? []) {
      const token = s.hosts.find((h) => h.id === c.id)?.view?.connectionToken
      if (!token) continue
      const r = c.approvals.find((r) => machineReviewKey(c.id, token, r.confirmId, r.digest) === id)
      if (!r) continue
      const check = () => {
        if (
          !host(c.id).capabilities.includes('sessions.control') ||
          r.expiresAt <= Date.now() ||
          (approve && r.items.some((i) => i.confirmId))
        )
          changed()
      }
      await confirm(r.title, check)
      try {
        await client.resources.approvals.decide(c.id, r, approve)
      } finally {
        p.reload()
      }
      return
    }
    changed()
  }
  async function markRead(id: string) {
    const n = data.notices?.find((n) => n.id === id)
    if (!n?.laneKey || !n.unread) changed()
    const { check, a } = target(n.laneKey, false)
    const event = s.attention.find((e) => JSON.stringify([e.hostId, e.id]) === id)
    if (
      !event ||
      check().attention !==
        s.hosts
          .find((h) => h.id === event.hostId)
          ?.view?.lanes.find((l) => l.laneId === event.laneId)?.attention
    )
      changed()
    await a.markRead()
  }
  async function payload(
    text: string,
    files: readonly Attachment[] | undefined,
    check: () => void,
    a: ReturnType<MobileClient['lane']>,
  ) {
    if (!files?.length) return text
    const inputs = await p.picker.read(files, check)
    check()
    const paths = await a.upload(inputs)
    check()
    return `${text}\n\n<attached-files>\n${paths.join('\n')}\n</attached-files>`
  }
  async function send(key: string, text: string, files?: readonly Attachment[]) {
    const { a, row, check } = target(key)
    if (!row.canSend || row.streaming || (files?.length && !row.canAttach)) changed()
    const msg = await payload(text, files, check, a)
    check()
    await a.send(msg)
    runtime.haptic('sent')
  }
  async function create(input: StartLane) {
    const { machineId: id, folderId, prompt, attachments } = input
    const checkHost = () => {
      if (
        !host(id).repositories.some((r) => r.id === folderId) ||
        !host(id).capabilities.includes('sessions.control')
      )
        changed()
    }
    checkHost()
    const raw = attachments?.length ? await p.picker.read(attachments, checkHost) : []
    checkHost()
    const laneId = await client.createLane(id, { repositoryId: folderId })
    try {
      checkHost()
      const a = client.lane(id, laneId),
        fence = host(id).lanes.find((l) => l.laneId === laneId)?.control.fence
      const check = () => {
        const row = host(id).lanes.find((l) => l.laneId === laneId)
        if (
          !row ||
          row.control.controller?.clientId !== runtime.account.session()?.clientId ||
          row.control.fence !== fence
        )
          changed()
      }
      check()
      const paths = raw.length ? await a.upload(raw) : []
      check()
      await a.send(
        prompt +
          (paths.length ? `\n\n<attached-files>\n${paths.join('\n')}\n</attached-files>` : ''),
      )
      return remoteLaneKey(id, laneId)
    } catch {
      throw new MobileActionError(
        'Lane was created. Open it and check the transcript before sending again.',
      )
    }
  }
  return { lane, machineDecision, markRead, send, create }
}
