/**
 * `machine.exec`: one program and its arguments on this Host, for another
 * machine's agent (the dispatcher refuses every other caller). It runs through
 * `probe()` in the lane environment, with no terminal and stdin at /dev/null,
 * and its whole process group dies at the timeout or on cancel. The argv
 * checks below are a guardrail, not a sandbox: `sh -c` can do anything this
 * Host's user can. Living contract: docs/agent-control.md ("Run a command on
 * another machine").
 */
import { homedir } from 'node:os'
import { basename } from 'node:path'
import { MACHINE_EXEC_LIMITS as L, machineExecOutcome } from '@phosphor/shared/ops'
import { OpRefusal } from '@phosphor/session-runtime/ops/builtins'
import { isCredentialName } from '@phosphor/session-runtime/ops/redact'
import { op } from '@phosphor/session-runtime/ops/results'
import type { OpHandler, OpHandlerContext } from '@phosphor/session-runtime/ops/types'
import { laneRoot } from '../../features/files'
import { passRefusal } from '../../machine/environment'
import { probe, type ProbeEnvironment, type ProbeResult } from '../../machine/probe'
import type { DaemonHandlerDeps } from './index'
import { requireFolder } from './lane-folder'
import { targetLane } from './lane-target'
import { fitOutput, plainText } from './machine-exec-output'

/** What the Host hands `machine.exec`. */
export interface MachineExecPorts {
  /** The lane environment: the captured login PATH on a local service, else the Host's own. */
  environment(): ProbeEnvironment
  /** The Host log's redaction, over every secret value the Host knows. */
  hide(text: string): string
  /** The Host's config and state folders: its identity, keys, policy, audit and logs. */
  readonly privateFolders: readonly string[]
}

type ExecArgs = {
  argv: string[]
  cwd?: string
  target?: string
  env?: string[]
  timeout?: number
}

/** Privilege changes, remote shells and logins prompt or reach elsewhere; agents run as lanes. */
const PRIVILEGE = new Set(['sudo', 'su', 'doas', 'pkexec', 'ssh', 'login', 'passwd'])
const AGENTS = new Set(['pi', 'phosphor', 'claude'])
/** No terminal, pager or color: output is read as data. */
const FORCED = { TERM: 'dumb', NO_COLOR: '1', PAGER: 'cat', GIT_TERMINAL_PROMPT: '0' }
const ASKPASS = /ASKPASS/i

/** Best effort: an argument that names the Host's private folders, however it spells home. */
function namesPrivateFile(arg: string, home: string, folders: readonly string[]): boolean {
  const expanded = arg.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, home)
  return (
    /(^|\/)phosphor-host(\/|$)/.test(expanded) ||
    folders.some((folder) => folder !== '' && expanded.includes(folder))
  )
}

function refuseArgv(argv: readonly string[], home: string, folders: readonly string[]) {
  const program = basename(argv[0]!)
  if (PRIVILEGE.has(program))
    throw new OpRefusal(
      'forbidden',
      `machine exec does not run ${program}: no privilege change, remote shell or login.`,
    )
  if (AGENTS.has(program))
    throw new OpRefusal(
      'forbidden',
      `machine exec does not run ${program}; start agent work with phosphor lane create --host <machine>.`,
    )
  if (argv.some((arg) => namesPrivateFile(arg, home, folders)))
    throw new OpRefusal(
      'forbidden',
      'machine exec does not touch the Phosphor service’s own files.',
    )
}

/** The lane environment, the caller's own names over it, then the forced ones; never an askpass. */
function commandEnvironment(base: Readonly<Record<string, string>>, entries: readonly string[]) {
  const env = Object.fromEntries(Object.entries(base).filter(([name]) => !ASKPASS.test(name)))
  for (const entry of entries) {
    const at = entry.indexOf('=')
    const name = entry.slice(0, at)
    const refused =
      passRefusal(name) ??
      (isCredentialName(name) || ASKPASS.test(name)
        ? `${name} looks like a credential; machine exec never passes one`
        : null)
    if (refused) throw new OpRefusal('bad-request', `--env: ${refused}.`)
    env[name] = entry.slice(at + 1)
  }
  return { ...env, ...FORCED }
}

async function workingFolder(
  deps: DaemonHandlerDeps,
  args: ExecArgs,
  ctx: OpHandlerContext,
  home: string,
): Promise<string> {
  if (args.cwd !== undefined && args.target !== undefined)
    throw new OpRefusal('bad-request', 'Use --cwd or --target, not both.')
  if (args.target !== undefined)
    return laneRoot(deps, targetLane(ctx).laneId).catch(() => {
      throw new OpRefusal('bad-request', 'That lane’s folder is unavailable on this machine.')
    })
  if (args.cwd !== undefined) return requireFolder(deps.store.listRepositories(), args.cwd).path
  return home
}

/** The outcome line and both streams, fitted to the tool's display. */
function render(
  result: ProbeResult,
  hide: (text: string) => string,
  outcome: { cwd: string; durationMs: number; note: string },
) {
  const how = result.timedOut
    ? 'Timed out and stopped'
    : result.signal
      ? `Killed by ${result.signal}`
      : `Exit code ${result.code}`
  const dropped = result.dropped ?? { stdout: 0, stderr: 0 }
  const stream = (name: 'stdout' | 'stderr') => ({
    head: hide(plainText(result[name])),
    tail: hide(plainText(result.tail?.[name] ?? '')),
    dropped: dropped[name],
  })
  const { cwd, durationMs, note } = outcome
  return fitOutput(hide(`${how} after ${durationMs} ms in ${cwd}.${note}`), {
    stdout: stream('stdout'),
    stderr: stream('stderr'),
  })
}

async function machineExec(
  deps: DaemonHandlerDeps,
  ports: MachineExecPorts,
  args: ExecArgs,
  ctx: OpHandlerContext,
) {
  const environment = ports.environment()
  const home = environment.env.HOME ?? homedir()
  refuseArgv(args.argv, home, ports.privateFolders)
  const env = commandEnvironment(environment.env, args.env ?? [])
  const cwd = await workingFolder(deps, args, ctx, home)
  const note =
    deps.shellEnvironment?.status().status === 'unavailable'
      ? ' The login PATH is unavailable; run phosphor machine refresh-environment.'
      : ''
  const started = performance.now()
  const result = await probe(args.argv[0]!, args.argv.slice(1), {
    env,
    secrets: environment.secrets,
    cwd,
    timeoutMs: (args.timeout ?? L.defaultTimeoutSeconds) * 1000,
    maxBytes: L.headBytes,
    tailBytes: L.tailBytes,
    signal: ctx.signal,
  })
  const durationMs = Math.round(performance.now() - started)
  if (result.error !== undefined && result.code === null && !result.timedOut)
    throw new OpRefusal('bad-request', `Could not start ${args.argv[0]}: ${result.error}.${note}`)
  const shown = render(result, ports.hide, { cwd, durationMs, note })
  const { dropped } = shown
  const data = {
    exitCode: result.code,
    signal: result.signal,
    timedOut: result.timedOut,
    truncated: { stdout: dropped.stdout > 0, stderr: dropped.stderr > 0 },
    droppedBytes: dropped,
    durationMs,
    cwd,
  }
  return {
    text: shown.text,
    auditText: machineExecOutcome(data) ?? 'ran',
    data,
  }
}

/**
 * A failure's text reaches the refusal, the job record and the audit row, and
 * can echo argv (a spawn error names argv[0]): hide it as argv is hidden.
 */
async function hiddenFailure<T>(hide: (text: string) => string, run: () => Promise<T>) {
  try {
    return await run()
  } catch (error) {
    if (error instanceof OpRefusal) throw new OpRefusal(error.code, hide(error.message))
    throw new Error(hide(error instanceof Error ? error.message : String(error)), { cause: error })
  }
}

export function machineExecHandlers(deps: DaemonHandlerDeps): Readonly<Record<string, OpHandler>> {
  return {
    'machine.exec': op<ExecArgs>((args, ctx) => {
      if (!deps.machineExec)
        throw new OpRefusal('unsupported', 'This Phosphor service does not run commands.')
      return hiddenFailure(deps.machineExec.hide, () =>
        machineExec(deps, deps.machineExec!, args, ctx),
      )
    }),
  }
}
