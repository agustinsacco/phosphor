/**
 * The `machine.telemetry` op: the machine's resource sample, said in percentages.
 *
 * The Host method answers monotonic counters and keeps no state, which is right
 * for a client that polls and rates two samples against each other. An agent
 * asking once has no previous sample, so the op reads twice a short window apart
 * and prints the difference — and prints what the machine would not say as
 * unreadable rather than as zero.
 */
import {
  censusProcs,
  censusRss,
  counterDeltaPct,
  parseMachineTelemetry,
  procDeltaPct,
  sumCounters,
  type MachineTelemetry,
  type TelemetryCensus,
} from '@phosphor/shared/host-protocol-telemetry'
import { OpRefusal } from '@phosphor/session-runtime/ops/builtins'
import { op } from '@phosphor/session-runtime/ops/results'
import type { DaemonHandlerDeps } from './index'
import { laneCall } from './lane-target'

/** The window the op measures CPU over: one sample is counters, two are a percent. */
const TELEMETRY_WINDOW_MS = 250

export const machineTelemetryOp = (deps: DaemonHandlerDeps) =>
  op(async () => {
    const [first, sample] = await awaitPair(deps)
    const rates = cpuRates(first, sample)
    return { text: telemetryText(sample, rates), data: { ...rates, sample } }
  })

/** Two samples a window apart, because the machine's percent is a difference. */
async function awaitPair(deps: DaemonHandlerDeps): Promise<[MachineTelemetry, MachineTelemetry]> {
  const first = parseMachineTelemetry(await laneCall(deps.lanes, 'machine.telemetry', {}))
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, TELEMETRY_WINDOW_MS)
    timer.unref?.()
  })
  const sample = parseMachineTelemetry(await laneCall(deps.lanes, 'machine.telemetry', {}))
  if (!first || !sample)
    throw new OpRefusal('unavailable', 'This machine reported no telemetry to read.')
  return [first, sample]
}

function phosphorCpuPct(first: MachineTelemetry, sample: MachineTelemetry, cores: number) {
  const elapsed = (sample.at - first.at) / 1000
  if (!first.census || !sample.census || elapsed <= 0) return null
  const previous = new Map(first.census.procs.map((row) => [row.pid, row]))
  let used: number | null = null
  for (const row of sample.census.procs) {
    const prior = previous.get(row.pid)
    // Report only deltas from the same process. ps elapsed times are rounded to seconds.
    if (
      !prior ||
      prior.label !== row.label ||
      prior.kind !== row.kind ||
      prior.cpuSec > row.cpuSec ||
      prior.uptimeSec > row.uptimeSec ||
      Math.abs(row.uptimeSec - prior.uptimeSec - elapsed) > 1
    )
      continue
    used = (used ?? 0) + (row.cpuSec - prior.cpuSec)
  }
  return used === null ? null : procDeltaPct(0, used, elapsed, cores)
}

function cpuRates(first: MachineTelemetry, sample: MachineTelemetry) {
  const cores = Math.max(1, sample.cpu.perCore.length)
  const cpuPct =
    first.cpu.perCore.length === sample.cpu.perCore.length
      ? counterDeltaPct(sumCounters(first.cpu.perCore), sumCounters(sample.cpu.perCore))
      : null
  return { cores, cpuPct, phosphorPct: phosphorCpuPct(first, sample, cores) }
}

/** The same rates and wording the op uses for a pair of samples. */
export function telemetryReadout(first: MachineTelemetry, sample: MachineTelemetry): string {
  return telemetryText(sample, cpuRates(first, sample))
}

function telemetryText(
  sample: MachineTelemetry,
  { cores, cpuPct, phosphorPct }: ReturnType<typeof cpuRates>,
) {
  const swap =
    sample.mem.swapTotal > 0
      ? ` · swap ${size(sample.mem.swapUsed)} of ${size(sample.mem.swapTotal)}`
      : ''
  const usage = phosphorPct === null ? 'CPU unknown' : `${Math.round(phosphorPct)}% of one core`
  const phosphor = !sample.census
    ? "Phosphor's processes could not be read on this machine."
    : `Phosphor ${censusProcs(sample.census)} processes, ${size(censusRss(sample.census))} resident, ${usage} — ${kinds(sample.census)}`
  return [
    `CPU ${cpuPct === null ? 'unknown' : `${Math.round(cpuPct)}%`} across ${cores} cores · load ${sample.load
      .map((n) => n.toFixed(2))
      .join(' ')} · up ${ago(sample.uptimeSec)}`,
    `Memory ${size(sample.mem.used)} of ${size(sample.mem.total)} used${swap}`,
    sample.disk
      ? `Disk ${size(sample.disk.free)} free of ${size(sample.disk.total)}`
      : 'Disk could not be read',
    phosphor,
  ].join('\n')
}

/** What is running, biggest count first: `4 pi, 2 mcp, 1 host`. */
function kinds(census: TelemetryCensus): string {
  return [...census.kinds]
    .sort((a, b) => b.procs - a.procs)
    .map((kind) => `${kind.procs} ${kind.kind}`)
    .join(', ')
}

const size = (bytes: number): string =>
  bytes >= 1 << 30
    ? `${(bytes / (1 << 30)).toFixed(1)}G`
    : bytes >= 1 << 20
      ? `${Math.round(bytes / (1 << 20))}M`
      : `${Math.round(bytes / 1024)}K`

const ago = (seconds: number): string => {
  const days = Math.floor(seconds / 86_400)
  const hours = Math.floor((seconds % 86_400) / 3_600)
  const minutes = Math.floor((seconds % 3_600) / 60)
  return days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`
}
