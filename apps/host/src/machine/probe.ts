import { spawn, type ChildProcess } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { errorText } from '@phosphor/shared/errors'
import { redact } from './environment'

/**
 * The one way the Host runs another program to inspect the machine.
 *
 * - stdin is /dev/null, never an open pipe. `pi -p` and friends wait for
 *   EOF on stdin, and a pipe nobody closes never delivers it (docs/pi-integration.md).
 * - The program leads its own process group. A timeout SIGKILLs the whole
 *   group, so a hung grandchild cannot keep the Host waiting.
 * - Output past the cap is read and dropped, so the program never blocks on
 *   a full pipe.
 * - The environment is exactly the one given; nothing is inherited.
 * - Output comes back with every secret value of that environment hidden,
 *   before any caller can pick a line or shorten it.
 */

export const PROBE_OUTPUT_CAP = 64 * 1024
const DEFAULT_TIMEOUT_MS = 10_000
/** After the SIGKILL: how long to wait for pipes held by a process that left the group. */
const CLOSE_GRACE_MS = 1_000

/** pi's environment, as a probe needs it: the variables, and the values never to return. */
export interface ProbeEnvironment {
  env: Record<string, string>
  secrets: readonly string[]
}

export interface ProbeResult {
  /** The exit code, or null when the program was killed or never started. */
  code: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
  timedOut: boolean
  /** Output past the cap was dropped. */
  truncated: boolean
  /** With `tailBytes`: each stream's last bytes, after `dropped` bytes the result left out. */
  tail?: { stdout: string; stderr: string }
  dropped?: { stdout: number; stderr: number }
  /** Why the program could not start (ENOENT, EACCES), when it could not. */
  error?: string
}

const live = new Set<ChildProcess>()

function killGroup(child: ChildProcess): void {
  if (child.pid === undefined) return
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {
    // ESRCH: the group is already gone.
  }
}

export interface ProbeOptions extends ProbeEnvironment {
  timeoutMs?: number
  /** Bytes kept from the start of each stream. */
  maxBytes?: number
  /** Also keep this many bytes from the end of each stream; the middle is dropped. */
  tailBytes?: number
  /** `/` when absent. */
  cwd?: string
  /** Aborting kills the program's group, as the timeout does. */
  signal?: AbortSignal
}

export function probe(
  file: string,
  args: readonly string[],
  options: ProbeOptions,
): Promise<ProbeResult> {
  if (options.signal?.aborted) return Promise.resolve({ ...EMPTY, error: 'aborted' })
  let child: ChildProcess
  try {
    child = spawn(file, args, {
      cwd: options.cwd ?? '/',
      env: options.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    })
  } catch (error) {
    return Promise.resolve({ ...EMPTY, error: errorText(error) })
  }
  live.add(child)
  return new Promise((resolve) => {
    const kept = { stdout: [] as Buffer[], stderr: [] as Buffer[] }
    const size = { stdout: 0, stderr: 0 }
    const cut = { stdout: false, stderr: false }
    const tails = createTails(options.tailBytes)
    let timedOut = false
    let settled = false
    let grace: NodeJS.Timeout | undefined
    const stop = () => {
      killGroup(child)
      grace ??= setTimeout(() => settle(null, 'SIGKILL'), CLOSE_GRACE_MS)
    }
    const timer = setTimeout(() => {
      timedOut = true
      stop()
    }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    options.signal?.addEventListener('abort', stop, { once: true })

    const text = (stream: Stream) => streamText(kept[stream], cut[stream], tails, stream, options)
    const settle = (code: number | null, signal: NodeJS.Signals | null, error?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      clearTimeout(grace)
      options.signal?.removeEventListener('abort', stop)
      live.delete(child)
      // Whatever the program left running in its group goes with it.
      killGroup(child)
      child.stdout?.destroy()
      child.stderr?.destroy()
      resolve({
        code,
        signal,
        stdout: text('stdout'),
        stderr: text('stderr'),
        timedOut,
        truncated: tails
          ? tails.dropped.stdout + tails.dropped.stderr > 0
          : cut.stdout || cut.stderr,
        ...(tails ? tails.result(options.secrets) : {}),
        ...(error === undefined ? {} : { error }),
      })
    }

    for (const stream of ['stdout', 'stderr'] as const) {
      child[stream]?.on('data', (chunk: Buffer) => {
        const room = (options.maxBytes ?? PROBE_OUTPUT_CAP) - size[stream]
        if (chunk.length > room) cut[stream] = true
        if (chunk.length > room) tails?.add(stream, chunk.subarray(Math.max(room, 0)))
        if (room <= 0) return
        const part = chunk.subarray(0, room)
        kept[stream].push(part)
        size[stream] += part.length
      })
    }
    child.on('error', (error) => settle(null, null, errorText(error)))
    child.on('close', (code, signal) => settle(code, signal))
  })
}

const EMPTY: ProbeResult = {
  code: null,
  signal: null,
  stdout: '',
  stderr: '',
  timedOut: false,
  truncated: false,
}

type Stream = 'stdout' | 'stderr'

/** One stream's kept head as text, its secrets hidden. */
function streamText(
  kept: readonly Buffer[],
  cut: boolean,
  tails: ReturnType<typeof createTails>,
  stream: Stream,
  { secrets }: ProbeEnvironment,
): string {
  // Head and tail that meet are one text, so nothing between them reads as cut.
  const joined = tails?.dropped[stream] === 0
  const bytes = Buffer.concat(joined ? [...kept, tails.bytes[stream]] : kept)
  const cutHere = cut && !joined
  // The cap can split a character. Leave its first bytes out, rather than
  // decoding them to U+FFFD, so a secret's first characters still end the text.
  const decoded = cutHere ? new StringDecoder('utf8').write(bytes) : bytes.toString('utf8')
  return secrets.length ? redact(decoded, secrets, cutHere) : decoded
}

/** The last `limit` bytes of each stream past the head, and how many bytes fell between. */
function createTails(limit: number | undefined) {
  if (!limit) return undefined
  const bytes = { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }
  const dropped = { stdout: 0, stderr: 0 }
  const decode = (stream: Stream, secrets: readonly string[]) => {
    // Nothing dropped: the head already holds these bytes.
    if (dropped[stream] === 0) return ''
    let start = 0
    // A dropped middle can split a character: leave its last bytes out.
    while ((bytes[stream][start]! & 0xc0) === 0x80) start++
    const text = bytes[stream].subarray(start).toString('utf8')
    return secrets.length ? redact(text, secrets, false, true) : text
  }
  return {
    bytes,
    dropped,
    add(stream: Stream, part: Buffer) {
      const next = Buffer.concat([bytes[stream], part])
      const over = Math.max(0, next.length - limit)
      dropped[stream] += over
      bytes[stream] = next.subarray(over)
    },
    result: (secrets: readonly string[]) => ({
      tail: { stdout: decode('stdout', secrets), stderr: decode('stderr', secrets) },
      dropped: { ...dropped },
    }),
  }
}

/** SIGKILL every probe still running. For signal handlers on the way out. */
export function stopProbes(): void {
  for (const child of live) killGroup(child)
}

/** Why a probe failed, as a suffix for a report line, such as `: timed out`. */
export function probeFailure(result: ProbeResult): string {
  if (result.error) return `: ${result.error}`
  if (result.timedOut) return ': timed out'
  const line = (result.stderr.trim() || result.stdout.trim()).split('\n')[0]?.slice(0, 200)
  const how = result.signal ? `killed by ${result.signal}` : `exit ${result.code}`
  return line ? ` (${how}): ${line}` : ` (${how})`
}
