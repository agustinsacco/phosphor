import { createLaneProjection, type LaneProjectionView } from '@phosphor/host-client/projection'
import type { LaneFrame } from '@phosphor/host-client/connection'
import { HOST_LIMITS, utf8Length } from '@phosphor/shared/host-protocol'
import type { ExtensionUIRequest, ExtensionUIResponse } from '@phosphor/shared/rpc'
import { CONFIRM_TITLE_PREFIX, type ConfirmInfo } from '@phosphor/shared/ops'
import { transcript, type ChatLine } from './transcript'
import type { MobileConnection } from './host-transport'

type Dialog = Extract<ExtensionUIRequest, { method: 'confirm' | 'select' | 'input' | 'editor' }>
export interface MobileLaneView {
  hostId: string
  laneId: string
  projection: LaneProjectionView | null
  chat: readonly ChatLine[]
  approvalError: string | null
  messagesUnavailable: boolean
  error: string | null
  approvals: readonly { request: Dialog; expiresAt: number | null; review: ConfirmInfo | null }[]
}

/** One cursor and one projection; losing the connection drops all actionable dialogs. */
export class MobileLaneStream {
  private projection?: ReturnType<typeof createLaneProjection>
  private expires = new Map<string, number>()
  private busy = new Set<Dialog>()
  private reviews = new WeakMap<Dialog, ConfirmInfo>()
  private approvalError: string | null = null
  private timer?: ReturnType<typeof setTimeout>
  private unwatch?: () => void
  private connection?: MobileConnection
  private generation?: number
  private bytes = 0
  private error: string | null = null
  private missing = false
  constructor(
    readonly hostId: string,
    readonly laneId: string,
    private now: () => number,
    private changed: () => void,
    private inspect: (hostId: string, args: { dialogId: string }) => Promise<ConfirmInfo>,
  ) {}

  close() {
    this.unwatch?.()
    this.unwatch = undefined
    this.connection = undefined
    this.projection = undefined
    this.busy.clear()
    this.expires.clear()
    this.approvalError = null
    this.missing = false
    clearTimeout(this.timer)
  }
  reconcile(c?: MobileConnection) {
    const view = c?.snapshot()
    if (
      !c ||
      view?.state !== 'ready' ||
      !view.capabilities.includes('sessions.read') ||
      !view.lanes.some((l) => l.laneId === this.laneId)
    ) {
      this.close()
      this.error = 'Lane unavailable.'
      return
    }
    if (this.connection !== c || this.generation !== c.incarnation().generation) this.watch(c)
  }
  private watch(c: MobileConnection) {
    this.close()
    this.connection = c
    this.generation = c.incarnation().generation
    this.error = null
    try {
      this.unwatch = c.watchLane(this.laneId, (frame) => {
        try {
          this.receive(frame)
        } catch {
          this.fail('Unreadable lane stream.')
        }
        this.changed()
      })
      this.timer = setTimeout(() => {
        this.fail('Lane snapshot timed out.')
        this.changed()
      }, 30_000)
    } catch {
      this.fail('Lane subscription unavailable.')
    }
  }
  private fail(message: string) {
    this.unwatch?.()
    this.unwatch = undefined
    clearTimeout(this.timer)
    this.projection = undefined
    this.error = message
  }
  private receive(frame: LaneFrame) {
    if (frame.type === 'subscribe-failed')
      return this.fail(`Lane subscription refused: ${frame.code}.`)
    if (frame.type === 'snapshot') {
      clearTimeout(this.timer)
      const snapshot = frame.snapshot
      this.missing = !!snapshot.messagesUnavailable
      this.error = null
      this.expires.clear()
      this.busy.clear()
      this.bytes = utf8Length(JSON.stringify(snapshot.messages))
      this.projection = createLaneProjection({ now: this.now, overflow: () => this.reload() })
      this.projection.settle(snapshot.messages, snapshot.state)
      for (const event of snapshot.pending) this.projection?.apply({ kind: 'event', event })
      this.approvalError = null
      for (const request of [...snapshot.ui, ...snapshot.dialogs]) this.ui(request, true)
      return
    }
    const event = frame.event
    if (!this.projection) return
    if (event.kind === 'dialog-resolved') {
      this.projection.resolveDialog(event.dialogId)
      this.expires.delete(event.dialogId)
    } else if (event.kind === 'pi') {
      const push = event.push
      if (push.kind === 'extension-ui') return this.ui(push.request, false)
      this.projection.apply(push)
      if (push.kind === 'exit') this.expires.clear()
      else if (push.event.type === 'message_end') {
        this.bytes += utf8Length(JSON.stringify(push.event.message))
        if (this.bytes > HOST_LIMITS.outboundFrameBytes) this.reload()
      }
    }
    if (this.projection) this.arm()
  }
  private bound(r: ExtensionUIRequest): r is Extract<Dialog, { method: 'confirm' }> {
    return (
      r.method === 'confirm' &&
      typeof r.title === 'string' &&
      r.title.startsWith(CONFIRM_TITLE_PREFIX)
    )
  }
  private ui(request: ExtensionUIRequest, snapshot: boolean) {
    if (!this.projection) return
    if (this.bound(request)) {
      // The owner binds title, message AND dialog id. Its absolute deadline applies
      // even on first open halfway through the ask; never start the original TTL again.
      const r = { ...request, timeout: undefined }
      this.projection.apply({ kind: 'extension-ui', request: r })
      this.expires.delete(r.id)
      void this.inspect(this.hostId, { dialogId: r.id })
        .then((i) => {
          if (!this.current(r)) return
          if (
            i.state !== 'pending' ||
            i.expiresAt <= this.now() ||
            i.title !== r.title ||
            i.message !== r.message ||
            i.dialogId !== r.id
          )
            throw new Error('Approval changed.')
          this.reviews.set(r, i)
          this.expires.set(r.id, i.expiresAt)
          this.arm()
          this.changed()
        })
        .catch(() => {
          if (this.current(r)) {
            this.projection?.resolveDialog(r.id)
            this.approvalError = 'Approval could not be verified.'
            this.changed()
          }
        })
    } else {
      if ('timeout' in request && request.timeout !== undefined) {
        // Plain extension dialogs have no absolute deadline on the wire.
        if (snapshot) {
          this.approvalError = 'Timed dialog has no verifiable deadline.'
          return
        }
        if (!Number.isFinite(request.timeout) || request.timeout <= 0) return
        this.expires.set(request.id, this.now() + request.timeout)
      } else this.expires.delete(request.id)
      this.projection.apply({ kind: 'extension-ui', request })
    }
    if (this.projection) this.arm()
  }
  reload() {
    if (this.connection) {
      this.watch(this.connection)
      this.changed()
    }
  }
  private arm() {
    clearTimeout(this.timer)
    const now = this.now()
    let next = Infinity
    for (const [id, at] of this.expires) {
      if (at <= now || !Number.isFinite(at)) {
        this.projection?.resolveDialog(id)
        this.expires.delete(id)
      } else next = Math.min(next, at)
    }
    if (next !== Infinity)
      this.timer = setTimeout(
        () => {
          this.arm()
          this.changed()
        },
        Math.min(2 ** 31 - 1, next - now),
      )
  }
  view(): MobileLaneView {
    const projection = this.projection?.view() ?? null
    return {
      hostId: this.hostId,
      laneId: this.laneId,
      projection,
      chat: transcript(projection),
      approvalError: this.approvalError,
      error: this.error,
      messagesUnavailable: this.missing,
      approvals: (projection?.dialogs ?? []).flatMap((request) =>
        (request.method === 'confirm' ||
          request.method === 'select' ||
          request.method === 'input' ||
          request.method === 'editor') &&
        !this.busy.has(request) &&
        (!this.bound(request) || this.reviews.has(request))
          ? [
              {
                request,
                expiresAt: this.expires.get(request.id) ?? null,
                review: this.reviews.get(request) ?? null,
              },
            ]
          : [],
      ),
    }
  }
  current(request: Dialog) {
    return (
      !!this.projection?.view().dialogs.includes(request) &&
      this.connection?.incarnation().generation === this.generation
    )
  }
  async respond(
    response: ExtensionUIResponse,
    send: (request: Dialog, review: ConfirmInfo | null) => Promise<void>,
  ) {
    const dialog = this.view().approvals.find((a) => a.request.id === response.id)
    if (!dialog || (dialog.expiresAt !== null && this.now() >= dialog.expiresAt))
      throw new Error('Dialog is no longer pending.')
    const request = dialog.request
    if (
      !('cancelled' in response) &&
      !(request.method === 'confirm'
        ? 'confirmed' in response
        : 'value' in response &&
          (request.method !== 'select' || request.options.includes(response.value)))
    )
      throw new Error('Invalid dialog answer.')
    const projection = this.projection
    this.busy.add(request)
    this.changed()
    try {
      await send(request, dialog.review)
      if (this.current(request)) projection?.resolveDialog(request.id)
    } finally {
      this.busy.delete(request)
      this.changed()
    }
  }
}
