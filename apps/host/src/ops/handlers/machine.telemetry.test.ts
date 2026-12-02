import { describe, expect, it } from 'vitest'
import { telemetryReadout } from './machine-telemetry'
import type { MachineTelemetry } from '@phosphor/shared/host-protocol-telemetry'

const GIB = 1 << 30
const MiB = 1 << 20

function sample(over: Partial<MachineTelemetry> = {}): MachineTelemetry {
  return {
    at: 1_700_000_000_000,
    uptimeSec: 4 * 86_400 + 6 * 3_600,
    load: [1.5, 1.2, 1],
    cpu: {
      perCore: [
        { idle: 1000, busy: 1000 },
        { idle: 1000, busy: 1000 },
        { idle: 1000, busy: 1000 },
        { idle: 1000, busy: 1000 },
      ],
    },
    mem: {
      total: 16 * GIB,
      free: 4 * GIB,
      used: 10 * GIB,
      cache: 2 * GIB,
      swapTotal: 2 * GIB,
      swapUsed: GIB / 2,
    },
    disk: { total: 1000 * GIB, free: 400 * GIB },
    census: {
      kinds: [
        { kind: 'pi', procs: 4, cpuSec: 40, rss: 2 * GIB },
        { kind: 'mcp', procs: 2, cpuSec: 4, rss: 300 * MiB },
        { kind: 'host', procs: 1, cpuSec: 10, rss: 200 * MiB },
      ],
      procs: Array.from({ length: 7 }, (_, i) => {
        const kind = i < 4 ? 'pi' : i < 6 ? 'mcp' : 'host'
        return { pid: i + 1, ppid: 7, kind, label: kind, cpuSec: 5, rss: MiB, uptimeSec: 30 }
      }),
    },
    ...over,
  }
}

/** Counters advanced by the same idle and busy amount: half the machine busy. */
const moved = (): MachineTelemetry => {
  const first = sample()
  return {
    ...first,
    at: first.at + 2000,
    cpu: {
      perCore: first.cpu.perCore.map((core) => ({ idle: core.idle + 10, busy: core.busy + 10 })),
    },
    census: {
      kinds: first.census!.kinds.map((kind) => ({ ...kind, cpuSec: kind.cpuSec + 1 })),
      procs: first.census!.procs.map((p) => ({
        ...p,
        cpuSec: p.cpuSec + (p.kind === 'host' ? 1 : 0),
        uptimeSec: p.uptimeSec + 2,
      })),
    },
  }
}

describe('the machine.telemetry op readout', () => {
  it('says what the machine and Phosphor are doing', () => {
    const text = telemetryReadout(sample(), moved())
    expect(text).toContain('CPU 50% across 4 cores')
    expect(text).toContain('load 1.50 1.20 1.00')
    expect(text).toContain('up 4d 6h')
    expect(text).toContain('Memory 10.0G of 16.0G used')
    expect(text).toContain('swap 512M of 2.0G')
    expect(text).toContain('Disk 400.0G free of 1000.0G')
    // 7 processes, 2.5G of them, and the census listed biggest-count first.
    expect(text).toContain('Phosphor 7 processes, 2.5G resident')
    expect(text).toContain('4 pi, 2 mcp, 1 host')
  })

  it('uses actual timestamps and ignores counters for newly seen processes', () => {
    const next = moved()
    next.census!.procs[0] = { ...next.census!.procs[0]!, pid: 80, cpuSec: 500 }
    expect(telemetryReadout(sample(), next)).toContain('50% of one core')
  })

  it('shows Phosphor CPU as unknown without a usable matching sample', () => {
    const previous = sample()
    const unknown = /Phosphor [^\n]+CPU unknown/
    expect(telemetryReadout({ ...previous, census: null }, moved())).toMatch(unknown)
    const next = moved()
    next.census!.procs = next.census!.procs.map((p) => ({ ...p, uptimeSec: 1, cpuSec: 100 }))
    expect(telemetryReadout(previous, next)).toMatch(unknown)
    expect(telemetryReadout(previous, previous)).toMatch(unknown)
  })

  it('says what it could not read instead of inventing a zero', () => {
    const text = telemetryReadout(
      sample({ cpu: { perCore: [{ idle: 1, busy: 1 }] } }),
      sample({ cpu: { perCore: [{ idle: 1, busy: 1 }] }, disk: null, census: null }),
    )
    expect(text).toContain('CPU unknown across 1 cores')
    expect(text).toContain('Disk could not be read')
    expect(text).toContain("Phosphor's processes could not be read")
  })

  it('leaves swap out when the machine has none', () => {
    const none = sample({
      mem: { total: 8 * GIB, free: 4 * GIB, used: 4 * GIB, cache: 0, swapTotal: 0, swapUsed: 0 },
    })
    expect(telemetryReadout(none, none)).not.toContain('swap')
  })
})
