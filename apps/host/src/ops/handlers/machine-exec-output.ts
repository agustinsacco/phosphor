/**
 * `machine.exec` output as plain data: terminal escape sequences and control
 * characters are dropped, except newline and tab; a carriage return ends a line.
 * The result text is then fitted to what the lane tool shows.
 */
import { OPS_LIMITS } from '@phosphor/shared/host-protocol-ops'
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

/** Shrink stdout first, then stderr, until the text fits; the last step keeps only the markers. */
const STEPS: readonly (readonly [stdout: number, stderr: number])[] = [
  [1, 1],
  [0.5, 1],
  [0.25, 1],
  [0.1, 1],
  [0, 1],
  [0, 0.5],
  [0, 0.25],
  [0, 0.1],
  [0, 0],
]

const bytes = (text: string) => Buffer.byteLength(text)

/** Head and tail that met are one text: split it so shrinking keeps both ends. */
function ends(stream: StreamOutput): StreamOutput {
  if (stream.dropped > 0 || stream.tail !== '') return stream
  const chars = Array.from(stream.head)
  const cut = Math.floor(chars.length / 3)
  return { head: chars.slice(0, cut).join(''), tail: chars.slice(cut).join(''), dropped: 0 }
}

function scaled(whole: StreamOutput, factor: number): StreamOutput {
  if (factor === 1) return whole
  const stream = ends(whole)
  const head = Array.from(stream.head)
  const tail = Array.from(stream.tail)
  const kept = {
    head: head.slice(0, Math.floor(head.length * factor)).join(''),
    tail: tail.slice(tail.length - Math.floor(tail.length * factor)).join(''),
  }
  const lost = bytes(stream.head) - bytes(kept.head) + bytes(stream.tail) - bytes(kept.tail)
  return { ...kept, dropped: stream.dropped + lost }
}

function section(name: string, { head, tail, dropped }: StreamOutput): string {
  const body = dropped > 0 ? `${head}\n[… ${dropped} bytes dropped …]\n${tail}` : head + tail
  if (body === '') return ''
  return `${name}:\n${body.endsWith('\n') ? body : `${body}\n`}`
}

/** As the lane tool shows it, escaped in its data frame, and as JSON in the result. */
function fits(text: string): boolean {
  const display = bytes(text) + 4 * (text.match(/[<>&]/g)?.length ?? 0)
  return (
    display <= MACHINE_EXEC_LIMITS.displayBytes &&
    bytes(JSON.stringify(text)) <= OPS_LIMITS.resultBytes / 2
  )
}

/**
 * The result text: the outcome line, then stderr, then stdout, so a display
 * that clips from the end loses stdout's tail before the exit code or stderr.
 */
export function fitOutput(outcome: string, streams: Streams) {
  let shown = { text: '', dropped: { stdout: 0, stderr: 0 } }
  for (const [out, err] of STEPS) {
    const stdout = scaled(streams.stdout, out)
    const stderr = scaled(streams.stderr, err)
    const body = section('stderr', stderr) + section('stdout', stdout)
    shown = {
      text: `${outcome}\n${body || '(no output)\n'}`,
      dropped: { stdout: stdout.dropped, stderr: stderr.dropped },
    }
    if (fits(shown.text)) break
  }
  return shown
}
