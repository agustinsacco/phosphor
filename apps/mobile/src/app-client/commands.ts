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
  reviewGuard: (laneKey?: string, id?: string) => () => void
  picker: Picker
  reload: () => void
  terminal: (
    key: string,
    cmd: Extract<LaneCommand, { type: 'terminalInput' | 'openTerminal' }>,
    check: () => void,
  ) => Promise<void>
}
class RenderedCommands {
  constructor(private p: Commands) {}
  host = (id: string) => {
    const before = this.p.snapshot.hosts.find((h) => h.id === id)?.view,
      now = this.p.client.getSnapshot().hosts.find((h) => h.id === id)?.view
    if (
      !this.p.active() ||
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
  target = (key: string, selected = true) => {
    const { hostId, laneId } = parseRemoteLaneKey(key) ?? changed(),
      base = this.p.snapshot.hosts
        .find((h) => h.id === hostId)
        ?.view?.lanes.find((l) => l.laneId === laneId)
    const check = () => {
      const l = this.host(hostId).lanes.find((l) => l.laneId === laneId),
        watch = this.p.client.getSnapshot().lane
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
      a: this.p.client.lane(hostId, laneId),
      row: this.p.data.lanes.find((l) => l.key === key) ?? changed(),
    }
  }
  confirm = async (title: string, check: () => void) => {
    check()
    const result = await this.p.runtime.approval.confirm(title)
    if (result === 'enrollment-required')
      throw new MobileActionError(
        'Enroll a strong biometric in your phone’s Settings, then try again. Nothing was sent.',
      )
    if (result !== 'approved') throw new MobileActionError('Device confirmation not completed.')
    check()
  }
  lane = async (key: string, cmd: LaneCommand) => {
    const { check, row, a } = this.target(key)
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
        const reviewed = this.p.snapshot.lane?.approvals.find(
          (x) => dialogKey(x.request) === cmd.reviewId,
        )
        if (
          !reviewed ||
          reviewed.request.method !== 'confirm' ||
          !row.reviews?.find((r) => r.id === cmd.reviewId)?.canDecide
        )
          changed()
        const visible = this.p.reviewGuard(key, cmd.reviewId)
        const current = () => {
          check()
          visible()
          if (reviewed.expiresAt !== null && reviewed.expiresAt <= Date.now()) changed()
        }
        const validate = () => {
          current()
          if (
            !this.p.client
              .getSnapshot()
              .lane?.approvals.some((d) => d.request === reviewed.request) ||
            (reviewed.expiresAt !== null && reviewed.expiresAt <= Date.now())
          )
            changed()
        }
        await this.confirm(reviewed.request.title, validate)
        validate()
        await a.respond(
          {
            type: 'extension_ui_response',
            id: reviewed.request.id,
            confirmed: cmd.decision === 'approve',
          },
          current,
        )
        this.p.runtime.haptic('approved')
        return
      }
      case 'saveFile': {
        if (!row.files?.some((f) => f.id === cmd.id && f.revision === cmd.revision)) changed()
        try {
          await a.writeFile(cmd.id, cmd.text, cmd.revision)
        } finally {
          this.p.reload()
        }
        return
      }
      case 'openTerminal':
      case 'terminalInput':
        return this.p.terminal(key, cmd, check)
    }
  }
  machineDecision = async (id: string, approve: boolean) => {
    for (const c of this.p.catalogs ?? []) {
      const token = this.p.snapshot.hosts.find((h) => h.id === c.id)?.view?.connectionToken
      if (!token) continue
      const r = c.approvals.find((r) => machineReviewKey(c.id, token, r.confirmId, r.digest) === id)
      if (!r) continue
      const visible = this.p.reviewGuard()
      const check = () => {
        visible()
        if (
          !this.host(c.id).capabilities.includes('sessions.control') ||
          r.expiresAt <= Date.now() ||
          (approve && r.items.some((i) => i.confirmId))
        )
          changed()
      }
      await this.confirm(r.title, check)
      try {
        await this.p.client.resources.approvals.decide(c.id, r, approve, check)
      } finally {
        this.p.reload()
      }
      return
    }
    changed()
  }
  markRead = async (id: string) => {
    const n = this.p.data.notices?.find((n) => n.id === id)
    if (!n?.laneKey || !n.unread) changed()
    const { check, a } = this.target(n.laneKey, false)
    const event = this.p.snapshot.attention.find((e) => JSON.stringify([e.hostId, e.id]) === id)
    if (
      !event ||
      check().attention !==
        this.p.snapshot.hosts
          .find((h) => h.id === event.hostId)
          ?.view?.lanes.find((l) => l.laneId === event.laneId)?.attention
    )
      changed()
    await a.markRead()
  }
  payload = async (
    text: string,
    files: readonly Attachment[] | undefined,
    check: () => void,
    a: ReturnType<MobileClient['lane']>,
  ) => {
    if (!files?.length) return text
    const inputs = await this.p.picker.read(files, check)
    check()
    const paths = await a.upload(inputs)
    check()
    return `${text}\n\n<attached-files>\n${paths.join('\n')}\n</attached-files>`
  }
  send = async (key: string, text: string, files?: readonly Attachment[]) => {
    const { a, row, check } = this.target(key)
    if (!row.canSend || row.streaming || (files?.length && !row.canAttach)) changed()
    const msg = await this.payload(text, files, check, a)
    check()
    await a.send(msg)
    this.p.runtime.haptic('sent')
  }
  create = async (input: StartLane) => {
    const { machineId: id, folderId, prompt, attachments } = input
    const checkHost = () => {
      if (
        !this.host(id).repositories.some((r) => r.id === folderId) ||
        !this.host(id).capabilities.includes('sessions.control')
      )
        changed()
    }
    checkHost()
    const raw = attachments?.length ? await this.p.picker.read(attachments, checkHost) : []
    checkHost()
    const laneId = await this.p.client.createLane(id, { repositoryId: folderId })
    try {
      checkHost()
      const a = this.p.client.lane(id, laneId),
        fence = this.host(id).lanes.find((l) => l.laneId === laneId)?.control.fence
      const check = () => {
        const row = this.host(id).lanes.find((l) => l.laneId === laneId)
        if (
          !row ||
          row.control.controller?.clientId !== this.p.runtime.account.session()?.clientId ||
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
}

export function bindCommands(ports: Commands) {
  const { lane, machineDecision, markRead, send, create } = new RenderedCommands(ports)
  return { lane, machineDecision, markRead, send, create }
}
