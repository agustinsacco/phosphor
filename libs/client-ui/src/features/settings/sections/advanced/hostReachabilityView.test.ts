import { expect, it } from 'vitest'
import { MACHINE } from '@/features/machines/__fixtures__/control'
import { hostReachability } from './hostReachabilityView'

const now = Date.parse('2026-10-01T00:00:00Z')
const unpublished = {
  ...MACHINE,
  label: 'Studio',
  platform: 'darwin' as const,
  lastSeenAt: new Date(now).toISOString(),
  state: 'running' as const,
  readiness: { pi: 'ok' as const, claude: 'ok' as const, tailscale: 'ok' as const },
  endpoint: null,
}
const published = { ...unpublished, endpoint: 'https://studio.tail123.ts.net:47615' }
const ready = { state: 'ready' as const }
const local = { state: 'ready' as const, local: true as const }

it('says nothing until this client reaches the machine; the gate explains that', () => {
  expect(hostReachability({ machine: published, connection: undefined, allowed: true, now })).toBe(
    null,
  )
  expect(
    hostReachability({
      machine: published,
      connection: { state: 'connecting' },
      allowed: true,
      now,
    }),
  ).toBe(null)
  expect(hostReachability({ machine: undefined, connection: ready, allowed: true, now })).toBe(null)
})

it('judges the published address, not this computer’s own link', () => {
  expect(hostReachability({ machine: published, connection: local, allowed: true, now })).toEqual({
    reach: {
      ok: true,
      short: 'Reachable',
      detail: 'Studio is reachable from your other devices.',
    },
    canMakeReachable: false,
  })
  const missing = hostReachability({ machine: unpublished, connection: local, allowed: true, now })
  expect(missing?.reach).toMatchObject({
    ok: false,
    short: 'Not reachable yet',
    detail: 'Your other devices can’t reach this Mac yet.',
  })
  expect(missing?.reach.command).toBeUndefined()
  expect(missing?.canMakeReachable).toBe(true)
})

it('uses the Hosts’ wording and offers the action whenever the address is absent', () => {
  for (const tailscale of ['missing', 'stopped'] as const) {
    const view = hostReachability({
      machine: { ...unpublished, readiness: { ...unpublished.readiness, tailscale } },
      connection: local,
      allowed: true,
      now,
    })
    expect(view?.reach.short).toBe(
      tailscale === 'missing' ? 'Tailscale missing' : 'Tailscale stopped',
    )
    expect(view?.canMakeReachable).toBe(true)
    expect(view?.reach.detail).toBe(
      'Studio cannot publish its address until Tailscale runs there. On Studio, start Tailscale and sign in.',
    )
  }
  expect(
    hostReachability({ machine: unpublished, connection: local, allowed: false, now })
      ?.canMakeReachable,
  ).toBe(false)
  // A Host this client reaches over the tailnet keeps its own fix command.
  expect(
    hostReachability({ machine: unpublished, connection: ready, allowed: true, now })?.reach,
  ).toMatchObject({ short: 'Not reachable yet' })
})

it('keeps the Linux operator command for a local service; This Mac on macOS has none', () => {
  const linux = { ...unpublished, platform: 'linux' as const }
  expect(
    hostReachability({ machine: linux, connection: local, allowed: true, now })?.reach,
  ).toMatchObject({ short: 'Not reachable yet', command: 'sudo tailscale set --operator=$USER' })
  expect(
    hostReachability({ machine: unpublished, connection: local, allowed: true, now })?.reach
      .command,
  ).toBeUndefined()
})

it('tells This Mac in one line that other devices cannot reach it yet', () => {
  const view = hostReachability({ machine: unpublished, connection: local, allowed: true, now })
  expect(view?.reach.detail).toBe('Your other devices can’t reach this Mac yet.')
  expect(view?.canMakeReachable).toBe(true)
})
