import { Type } from 'typebox'
import {
  caps,
  choice,
  configure,
  control,
  count,
  domain,
  object,
  path,
  ref,
  text,
  optional,
  paged,
  untrusted,
} from './spec'
import { MACHINE_EXEC_ENV_PATTERN, MACHINE_EXEC_LIMITS as EXEC } from '../machine-exec'

const read = domain('machine', caps('sessions.read'), untrusted)
const machine = domain('machine', configure)
const inventory = domain('machine', caps('skills.read'), untrusted)
const lane = domain('self', control, { routable: false, ...untrusted })
const service = { class: 'service' } as const
/** One program and its arguments, never shell text; `rest` takes them verbatim after `--`. */
const exec = object({
  argv: Type.Array(Type.String({ maxLength: EXEC.argvBytes }), {
    minItems: 1,
    maxItems: EXEC.argvItems,
  }),
  cwd: optional(path),
  target: optional(ref),
  env: optional(
    Type.Array(
      Type.String({
        minLength: 2,
        maxLength: EXEC.envNameChars + 1 + EXEC.envValueBytes,
        pattern: MACHINE_EXEC_ENV_PATTERN,
      }),
      { maxItems: EXEC.envItems },
    ),
  ),
  timeout: optional(count(EXEC.timeoutSeconds)),
})
const query = object({ query: text(2000), limit: optional(count(20)) })
/** One move: a query, a name to expand (with context names), or a route from one name to another. */
const search = object({
  query: optional(text(2000)),
  from: optional(text(200)),
  to: optional(text(200)),
  context: optional(Type.Array(text(200), { maxItems: 5 })),
  limit: optional(count(20)),
})
export const machineOps = [
  read('machine.status', 'Show machine and Phosphor service status.', 'read'),
  read('machine.doctor', 'Show cached machine and Phosphor service health.', 'read'),
  machine(
    'machine.refreshEnvironment',
    'Refresh the login-shell environment for new lanes.',
    'configure',
  ),
  machine(
    'machine.reach',
    'Publish this machine’s Tailscale Serve route so other devices can reach it.',
    'destructive',
  ),
  machine('machine.exec', 'Run one command on another machine.', 'create', exec, {
    rest: 'argv',
    laneArg: 'target',
    deadlineMs: 60_000,
    ...untrusted,
  }),
  inventory(
    'machine.models',
    'List available models.',
    'read',
    object({ provider: optional(text(200)) }),
    paged,
  ),
  inventory('machine.providers', 'List available providers.', 'read', undefined, paged),
  inventory(
    'machine.commands',
    'List available commands.',
    'read',
    object({ project: optional(path) }),
    paged,
  ),
  inventory('machine.usage', 'Read provider usage.', 'read'),
  inventory(
    'machine.telemetry',
    'Sample the machine: CPU, memory, disk and the processes Phosphor owns.',
    'read',
  ),
  machine(
    'service.update',
    'Pause lanes and update the Phosphor service.',
    'destructive',
    undefined,
    { job: true, deadlineMs: 600_000 },
  ),
  machine(
    'service.pause',
    'Stop working turns or cancel a pending service update.',
    'never',
    object({ action: choice('abort-now', 'cancel') }),
    { surfaceOnly: true, routable: false },
  ),
  machine('maintenance.scan', 'Scan for cleanup candidates.', 'read', undefined, {
    ...paged,
    ...untrusted,
    deadlineMs: 15_000,
  }),
  machine(
    'maintenance.run',
    'Apply an exact plan from maintenance.scan.',
    'destructive',
    object({ plan: text(64) }),
    { positional: ['plan'], deadlineMs: 15_000 },
  ),
  read('hosts.list', 'List machines available to this lane.', 'read', undefined, {
    routable: false,
  }),
  lane('brain.search', 'Search Brain for relevant memories.', 'read', search, {
    ...service,
    positional: ['query'],
    requires: caps('sessions.read'),
    sensitive: ['query', 'from', 'to', 'context'],
  }),
  lane(
    'brain.flag',
    'Flag a memory from this lane’s latest briefing.',
    'lane',
    object({
      ref: count(20),
      problem: choice('wrong', 'outdated', 'duplicate'),
      reason: text(300),
    }),
    { ...service, positional: ['ref', 'problem', 'reason'], sensitive: ['reason'] },
  ),
  read('brain.status', 'Show Brain indexing status.', 'read', undefined, paged),
  read('brain.find', 'Find matching entries in Brain.', 'read', query, {
    positional: ['query'],
    sensitive: ['query'],
  }),
  machine('brain.queue', 'Queue a lane for Brain indexing.', 'lane', object({ lane: ref }), {
    positional: ['lane'],
  }),
  lane('ui.open', 'Suggest a Phosphor view to open.', 'lane', object({ target: ref }), {
    positional: ['target'],
  }),
]
