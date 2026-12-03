/**
 * `machine.exec`'s bounds, shared by the parser, the dispatcher and the Host
 * that runs the command. The argv is checked here; what it may name (argv[0],
 * the Host's private files) is the Host's check. Living contract:
 * docs/agent-control.md ("Run a command on another machine").
 */
import { record, utf8Length } from '../host-protocol/primitives'

export const MACHINE_EXEC_LIMITS = {
  /** The channel takes 64 items in all; this leaves room for the op, routing flags and `--`. */
  argvItems: 48,
  /** UTF-8 bytes of every argv item together, so the audit row keeps it whole. */
  argvBytes: 1536,
  envItems: 16,
  envNameChars: 128,
  envValueBytes: 512,
  timeoutSeconds: 1800,
  defaultTimeoutSeconds: 20,
  /** Longer runs answer a job at once and report through `job.status`. */
  inlineSeconds: 25,
  /** Kept from the start and the end of each stream; the middle is dropped. */
  headBytes: 2 * 1024,
  tailBytes: 4 * 1024,
  /** The result text, measured as the lane tool shows it: escaped inside its data frame. */
  displayBytes: 15 * 1024,
} as const

const L = MACHINE_EXEC_LIMITS

/** A local agent or the local CLI already has a shell; exec only reaches another machine. */
export const MACHINE_EXEC_LOCAL =
  'Run it in your own shell; machine exec is for another machine (--host).'
/** A person has the machine's terminal instead. */
export const MACHINE_EXEC_SURFACE =
  'Open a terminal on that machine in Phosphor to run commands yourself.'

/** `NAME=value`: what `--env` takes, and the schema's pattern for one entry. */
export const MACHINE_EXEC_ENV_PATTERN = `^[A-Za-z_][A-Za-z0-9_]{0,${L.envNameChars - 1}}=`

/** Why these `machine.exec` args are out of bounds, or null. */
export function machineExecProblem(args: unknown): string | null {
  if (!record(args)) return null
  const { argv, env } = args
  if (Array.isArray(argv) && argv.every((a) => typeof a === 'string')) {
    if (argv[0] === '') return 'argv: the program name is empty.'
    if (argv.some((a) => a.includes('\0'))) return 'argv: an argument holds a NUL character.'
    if (argv.reduce((n, a) => n + utf8Length(a), 0) > L.argvBytes)
      return `argv: expected at most ${L.argvBytes} UTF-8 bytes in all.`
  }
  const entry = new RegExp(MACHINE_EXEC_ENV_PATTERN)
  if (
    env !== undefined &&
    (!Array.isArray(env) ||
      env.length > L.envItems ||
      env.some(
        (e) =>
          typeof e !== 'string' ||
          !entry.test(e) ||
          utf8Length(e.slice(e.indexOf('=') + 1)) > L.envValueBytes,
      ))
  )
    return `env: expected NAME=value, at most ${L.envItems}, each value at most ${L.envValueBytes} UTF-8 bytes.`
  return null
}

/** Over 25 seconds, the command runs as a background job. */
export function machineExecRunsAsJob(args: unknown): boolean {
  const timeout = record(args) ? args.timeout : undefined
  return typeof timeout === 'number' && timeout > L.inlineSeconds
}

/** The audit outcome of a run: exit status and duration, never output. Null when `data` is not a run. */
export function machineExecOutcome(data: unknown): string | null {
  if (!record(data) || typeof data.durationMs !== 'number') return null
  const took = `(${Math.round(data.durationMs)} ms)`
  if (data.timedOut === true) return `timed out ${took}`
  if (typeof data.signal === 'string') return `killed by ${data.signal} ${took}`
  return typeof data.exitCode === 'number' ? `exit ${data.exitCode} ${took}` : null
}
