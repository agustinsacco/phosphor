import { HOST_LIMITS, type FrameSocket } from '@phosphor/shared/host-protocol'

/**
 * The Host admits a WebSocket with no `Origin` or exactly the web app's origin
 * (apps/host/src/api/browser-origin.ts). React Native's WebSocket always adds
 * one, so the phone dials through the local `PhosphorSocket` Expo module
 * (modules/phosphor-socket): URLSessionWebSocketTask on iOS, OkHttp on Android,
 * neither of which adds `Origin`, with the platform's default TLS trust. This
 * file gives it the same bounds as `openHostSocket` in @phosphor/host-client.
 */
export interface NativeSocketEvent {
  id: string
  text?: string
  binary?: boolean
  code?: number
}
type EventName = 'onOpen' | 'onMessage' | 'onClose' | 'onError'
export interface PhosphorSocketModule {
  connect(id: string, url: string, maxMessageBytes: number): void
  send(id: string, text: string): void
  close(id: string, code: number, reason: string): void
  bufferedAmount(id: string): number
  addListener(event: EventName, listener: (event: NativeSocketEvent) => void): { remove(): void }
}

export const OPEN_TIMEOUT_MS = 10_000
/** A close the native side never confirms still settles, so the connection can redial. */
export const CLOSE_CONFIRM_MS = 5_000
/** Only a Host stream URL: wss, no credentials, query or fragment. */
const STREAM_URL = /^wss:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?\/v1\/stream$/

interface Handlers {
  open(): void
  message(event: NativeSocketEvent): void
  closed(code: number): void
  error(): void
}

/** One dial: its native id, its state and the listeners `FrameSocket` collects. */
interface Stream {
  id: string
  native: PhosphorSocketModule
  sockets: Map<string, Handlers>
  encoder: TextEncoder
  state: 'connecting' | 'open' | 'closed'
  messages: ((text: string) => void)[]
  closes: ((code: number, reason: string) => void)[]
  openTimer: ReturnType<typeof setTimeout> | null
  confirm: ReturnType<typeof setTimeout> | null
  resolve(socket: FrameSocket): void
  reject(error: Error): void
}

function boundedReason(reason: string, encoder: TextEncoder): string {
  let bounded = ''
  for (const char of reason) {
    if (encoder.encode(bounded + char).length > 123) break
    bounded += char
  }
  return bounded
}

function closeStream(stream: Stream, code = 1000, reason = ''): void {
  if (stream.state === 'closed') return
  if (stream.state === 'open' && !stream.confirm)
    stream.confirm = setTimeout(() => stream.sockets.get(stream.id)?.closed(1006), CLOSE_CONFIRM_MS)
  const allowed = code === 1000 || (Number.isInteger(code) && code >= 3000 && code <= 4999)
  try {
    stream.native.close(stream.id, allowed ? code : 1000, boundedReason(reason, stream.encoder))
  } catch {
    // Already gone natively; the close event (or the confirm timer) settles state.
  }
}

function failOpen(stream: Stream): void {
  if (stream.openTimer) clearTimeout(stream.openTimer)
  if (stream.state !== 'connecting') return
  closeStream(stream)
  stream.state = 'closed'
  stream.sockets.delete(stream.id)
  stream.reject(new Error('offline'))
}

function frameSocket(stream: Stream): FrameSocket {
  return {
    send: (text) => stream.native.send(stream.id, text),
    close: (code, reason) => closeStream(stream, code, reason),
    onMessage: (cb) => void stream.messages.push(cb),
    onClose: (cb) => void stream.closes.push(cb),
    isOpen: () => stream.state === 'open',
    bufferedBytes: () => (stream.state === 'open' ? stream.native.bufferedAmount(stream.id) : 0),
  }
}

function streamHandlers(stream: Stream): Handlers {
  return {
    open() {
      if (stream.state !== 'connecting') return
      if (stream.openTimer) clearTimeout(stream.openTimer)
      stream.state = 'open'
      stream.resolve(frameSocket(stream))
    },
    message(event) {
      if (stream.state !== 'open') return
      const text = event.text
      if (
        event.binary ||
        typeof text !== 'string' ||
        stream.encoder.encode(text).length > HOST_LIMITS.outboundFrameBytes
      )
        closeStream(stream, 4400, 'Bad frame')
      else for (const cb of stream.messages) cb(text)
    },
    closed(code) {
      if (stream.state === 'connecting') return failOpen(stream)
      if (stream.state === 'closed') return
      stream.state = 'closed'
      if (stream.confirm) clearTimeout(stream.confirm)
      stream.sockets.delete(stream.id)
      for (const cb of stream.closes) cb(code, '')
    },
    error() {
      if (stream.state === 'connecting') failOpen(stream)
      else closeStream(stream)
    },
  }
}

export function createNativeSocketOpener(native: PhosphorSocketModule) {
  const sockets = new Map<string, Handlers>()
  let next = 0
  let subscribed = false
  function subscribe() {
    if (subscribed) return
    subscribed = true
    native.addListener('onOpen', (event) => sockets.get(event.id)?.open())
    native.addListener('onMessage', (event) => sockets.get(event.id)?.message(event))
    native.addListener('onClose', (event) => sockets.get(event.id)?.closed(event.code ?? 1006))
    native.addListener('onError', (event) => sockets.get(event.id)?.error())
  }
  return function openNativeSocket(url: string): Promise<FrameSocket> {
    subscribe()
    if (!STREAM_URL.test(url)) return Promise.reject(new Error('offline'))
    return new Promise<FrameSocket>((resolve, reject) => {
      const stream: Stream = {
        id: `ps-${++next}`,
        native,
        sockets,
        encoder: new TextEncoder(),
        state: 'connecting',
        messages: [],
        closes: [],
        openTimer: null,
        confirm: null,
        resolve,
        reject,
      }
      stream.openTimer = setTimeout(() => failOpen(stream), OPEN_TIMEOUT_MS)
      sockets.set(stream.id, streamHandlers(stream))
      try {
        native.connect(stream.id, url, HOST_LIMITS.outboundFrameBytes)
      } catch {
        failOpen(stream)
      }
    })
  }
}
