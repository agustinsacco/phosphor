/**
 * `machine.exec` output as plain data: terminal escape sequences and control
 * characters are dropped, except newline and tab; a carriage return ends a line.
 * The result text is then fitted to what the lane tool shows.
 */
import { MACHINE_EXEC_LIMITS } from '@phosphor/shared/ops'

const ESC = 0x1b
const BEL = 0x07

/** The index of an escape sequence's last character, starting at its ESC. */
function escapeEnd(text: string, at: number): number {
  const kind = text[at + 1]
  let end = at + 2
  if (kind === '[') {
    // CSI: parameters and intermediates, then one final byte 0x40–0x7e.
    while (end < text.length && !(text.charCodeAt(end) >= 0x40 && text.charCodeAt(end) <= 0x7e))
      end++
    return end
  }
  if (kind === ']' || kind === 'P' || kind === '_' || kind === '^') {
    // OSC and string sequences: up to BEL or ESC \.
    while (end < text.length && text.charCodeAt(end) !== BEL) {
      if (text.charCodeAt(end) === ESC && text[end + 1] === '\\') return end + 1
      end++
    }
    return end
  }
  return at + 1
}

function dropped(code: number): boolean {
  return (code < 0x20 && code !== 0x0a && code !== 0x09) || (code >= 0x7f && code < 0xa0)
}

export function plainText(text: string): string {
  const out: string[] = []
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === ESC) i = escapeEnd(text, i)
    else if (code === 0x0d) {
      if (text.charCodeAt(i + 1) !== 0x0a) out.push('\n')
    } else if (!dropped(code)) out.push(text[i]!)
  }
  return out.join('')
}

/** One stream as kept: its start, its end, and the bytes dropped between them. */
export interface StreamOutput {
  readonly head: string
  readonly tail: string
  readonly dropped: number
}
type Streams = { readonly stdout: StreamOutput; readonly stderr: StreamOutput }

/** Reserved per shown stream: its `name:` line, the dropped-bytes marker and a newline. */
const FRAME_BYTES = 64

const bytes = (text: string) => Buffer.byteLength(text)
/** What one character costs in the tool's display: escaped `<`, `>` and `&` grow. */
const cost = (ch: string) => bytes(ch) + (ch === '<' || ch === '>' || ch === '&' ? 4 : 0)
const costOf = (chars: readonly string[]) => chars.reduce((n, ch) => n + cost(ch), 0)

/** A stream kept whole, or its start and end within `share`; the middle becomes dropped bytes. */
function fitStream(stream: StreamOutput, share: number): StreamOutput {
  const head = Array.from(stream.head)
  const chars = [...head, ...Array.from(stream.tail)]
  if (costOf(chars) <= share) return stream
  // An earlier cut sits between head and tail: neither end may cross it.
  const gap = stream.dropped > 0 ? head.length : chars.length
  let start = 0
  let used = 0
  const take = (limit: number) => {
    while (start < gap && used + cost(chars[start]!) <= limit) used += cost(chars[start++]!)
  }
  take(Math.floor(share / 3))
  let end = chars.length
  const floor = stream.dropped > 0 ? gap : start
  while (end > floor && used + cost(chars[end - 1]!) <= share) used += cost(chars[--end]!)
  take(share)
  const lost = bytes(chars.slice(start, end).join(''))
  return {
    head: chars.slice(0, start).join(''),
    tail: chars.slice(end).join(''),
    dropped: stream.dropped + lost,
  }
}

/** Each stream gets up to half the room; a stream that needs less gives the rest to the other. */
function shares(room: number, needs: { stdout: number; stderr: number }) {
  const half = Math.floor(room / 2)
  const out = Math.min(needs.stdout, half)
  const err = Math.min(needs.stderr, half)
  const spare = room - out - err
  return {
    stdout: out + Math.min(spare, needs.stdout - out),
    stderr: err + Math.min(spare, needs.stderr - err),
  }
}

function section(name: string, { head, tail, dropped }: StreamOutput): string {
  const body = dropped > 0 ? `${head}\n[… ${dropped} bytes dropped …]\n${tail}` : head + tail
  if (body === '') return ''
  return `${name}:\n${body.endsWith('\n') ? body : `${body}\n`}`
}

/**
 * The result text: the outcome line, then stderr, then stdout, so a display
 * that clips from the end loses stdout's tail before the exit code or stderr.
 * The text fits the tool's display as escaped; JSON at most doubles a byte, so
 * the result budget holds too.
 */
export function fitOutput(outcome: string, streams: Streams) {
  const need = (s: StreamOutput) => costOf(Array.from(s.head + s.tail))
  const shown = (s: StreamOutput) => s.head !== '' || s.tail !== '' || s.dropped > 0
  const frames =
    (shown(streams.stdout) ? FRAME_BYTES : 0) + (shown(streams.stderr) ? FRAME_BYTES : 0)
  const room = Math.max(
    0,
    MACHINE_EXEC_LIMITS.displayBytes - costOf(Array.from(`${outcome}\n`)) - frames,
  )
  const share = shares(room, { stdout: need(streams.stdout), stderr: need(streams.stderr) })
  const stdout = fitStream(streams.stdout, share.stdout)
  const stderr = fitStream(streams.stderr, share.stderr)
  const body = section('stderr', stderr) + section('stdout', stdout)
  return {
    text: `${outcome}\n${body || '(no output)\n'}`,
    dropped: { stdout: stdout.dropped, stderr: stderr.dropped },
  }
}
