import { readBrowserImage, writeBrowserImage } from '@phosphor/shared/browser-image-clipboard'
import type {
  IpcInvokeChannel,
  IpcInvokeMap,
  PhosphorApi,
  PhosphorPlatform,
} from '@phosphor/shared/ipc'
import { MOBILE_BRIDGE_UPDATE } from '@phosphor/shared/mobile-bridge'
import { createApprovals } from './approvals'
import { NOT_SENT, UNKNOWN, createCalls, type Call } from './calls'
import { createDevicePort } from './device'
import { createPreviews } from './previews'
import { createTopics, realmSurface, type RealmTopics } from './surface'
import type { NativeMessage, RealmWire } from './wire'

export const BRIDGE_STOPPED = 'The phone app connection stopped. Reload this screen to reconnect.'
/** The broker answers `ready` at once; past this the page stops instead of waiting forever. */
export const READY_DEADLINE_MS = 15_000

export interface RealmStubOptions {
  /** Android Back: close the top layer or go back; false leaves the app. */
  back(): boolean
  /** The broker revoked this document; it must never be reused. */
  authorityChanged(): void
  /** Platform until the broker's `ready` reply names it. */
  platform: PhosphorPlatform
}

/** JSON has no `undefined`: an omitted trailing argument stays omitted, not `null`. */
function wireArgs(args: unknown[]): unknown[] {
  let end = args.length
  while (end > 0 && args[end - 1] === undefined) end--
  return args.slice(0, end)
}

const readyPlatform = (value: unknown): PhosphorPlatform | undefined =>
  typeof value === 'object' &&
  value !== null &&
  'platform' in value &&
  (value.platform === 'darwin' || value.platform === 'linux')
    ? value.platform
    : undefined

/** Served inside the page with the browser's own clipboard; never sent to the broker. */
const REALM_CHANNELS: Partial<Record<IpcInvokeChannel, (args: unknown[]) => Promise<unknown>>> = {
  'clipboard:writeImage': (args) =>
    writeBrowserImage(args[0] as IpcInvokeMap['clipboard:writeImage']['args'][0]),
  'clipboard:readImage': () => readBrowserImage(),
}

/** A Home route is a history navigation, as a browser notification tap's is. */
function route(topics: RealmTopics, message: Extract<NativeMessage, { type: 'route' }>) {
  if (message.route.to === 'lane')
    return topics.emit('openLane', [{ hostId: message.route.hostId, laneId: message.route.laneId }])
  history.pushState(null, '', '/')
  dispatchEvent(new PopStateEvent('popstate'))
}

/** The page's start and stop: `ready` settles once, and a stop is reported once. */
function createRun() {
  let stopped: string | undefined
  let revoked = false
  const listeners = new Set<(message: string) => void>()
  let markReady: () => void = () => {}
  let failReady: (error: Error) => void = () => {}
  const ready = new Promise<void>((resolve, reject) => {
    markReady = resolve
    failReady = reject
  })
  // The entry awaits it later; a failure before then is not an unhandled rejection.
  ready.catch(() => {})
  return {
    ready,
    markReady: () => markReady(),
    stop(message: string, revokedStop: boolean) {
      failReady(new Error(message))
      if (stopped) return
      stopped = message
      revoked = revokedStop
      if (!revoked) for (const listener of listeners) listener(message)
    },
    /** The wire or the handshake stopped (now or earlier): the page shows a reload. */
    onStopped(listener: (message: string) => void) {
      if (!stopped) listeners.add(listener)
      else if (!revoked) listener(stopped)
    },
  }
}

/** One read answered from what the page already holds: the startup prefs, for hydration. */
function createReadReuse() {
  let reused: { channel: string; value: unknown } | undefined
  return {
    take(channel: string): { value: unknown } | undefined {
      if (reused?.channel === channel) {
        const { value } = reused
        reused = undefined
        return { value: structuredClone(value) }
      }
      // A preference write may change what the reused read held.
      if (channel.startsWith('app:set')) reused = undefined
    },
    /** The next `channel` read answers `value` without crossing, unless an `app:set*` comes first. */
    reuseNext(channel: IpcInvokeChannel, value: unknown) {
      reused = { channel, value }
    },
  }
}

/**
 * The forwarding `window.phosphor`: every invoke but the image clipboard crosses the bridge
 * after the broker answers `ready`. Authority stays native: this page holds no credential,
 * grant or approval verdict; an approval crosses as a reference the broker reviews.
 */
export function createRealmStub(wire: RealmWire, options: RealmStubOptions) {
  const topics = createTopics()
  const previews = createPreviews(URL)
  const approvals = createApprovals()
  const calls = createCalls(wire, (call: Call, value) => {
    if (call.review) return call.review.answer(value)
    if (call.effect) return undefined
    approvals.adopt(call.channel, value)
    return call.channel === 'hosts:filePreviewUrl' ? previews.adopt(call.args[0], value) : value
  })
  let started = false
  const run = createRun()
  /** `revoked`: the native app replaces this document itself, so the page offers no reload. */
  const stop = (message: string, revoked = false) => {
    clearTimeout(deadline)
    calls.fence(false, message, message)
    previews.clear()
    run.stop(message, revoked)
  }
  const deadline = setTimeout(() => stop(BRIDGE_STOPPED), READY_DEADLINE_MS)
  /** Only a successful reply naming a platform starts the page; anything else stops it. */
  function start(message: Extract<NativeMessage, { type: 'result' }>) {
    started = true
    clearTimeout(deadline)
    const platform = message.status === 'ok' ? readyPlatform(message.value) : undefined
    if (!platform) return stop(BRIDGE_STOPPED)
    api.platform = platform
    run.markReady()
    calls.open()
  }

  wire.onFailure((reason) => stop(reason === 'version' ? MOBILE_BRIDGE_UPDATE : BRIDGE_STOPPED))
  wire.onMessage((message) => {
    switch (message.type) {
      case 'result':
        if (message.replyTo !== 1 || started) return calls.settle(message)
        return start(message)
      case 'events':
        for (const event of message.events) {
          approvals.observe(event.topic, event.args)
          topics.emit(event.topic, event.args)
        }
        wire.send({ type: 'ack', replyTo: message.seq })
        return
      case 'back':
        wire.send({ type: 'back.result', replyTo: message.seq, handled: options.back() })
        return
      case 'route':
        return route(topics, message)
      case 'lifecycle':
        // No replay. Only the outstanding local share sheet can reply in a new epoch.
        return calls.fence(message.state === 'foreground', UNKNOWN, NOT_SENT, true)
      case 'authority-changed':
        stop(BRIDGE_STOPPED, true)
        topics.clear()
        return options.authorityChanged()
    }
  })

  const reads = createReadReuse()
  const invoke = ((channel: IpcInvokeChannel, ...args: unknown[]) => {
    const reused = reads.take(channel)
    if (reused) return Promise.resolve(reused.value)
    const local = REALM_CHANNELS[channel]
    if (local) return local(args)
    const review = approvals.intercept(channel, args)
    if (review === 'dismissed') return Promise.resolve(undefined)
    return new Promise((resolve, reject) =>
      calls.add({ channel, args: wireArgs(args), ...(review && { review }), resolve, reject }),
    )
  }) as PhosphorApi['invoke']
  const api = realmSurface(invoke, topics, options.platform)
  api.device = createDevicePort((call) => calls.add(call))
  return { api, ready: run.ready, onStopped: run.onStopped, reuseNext: reads.reuseNext }
}
