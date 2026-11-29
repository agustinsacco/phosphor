import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { afterEach, expect, it, vi } from 'vitest'
import { createAuthority } from './authority'
import { startApi } from './server'

async function freePort() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing address')
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return address.port
}

let api: ReturnType<typeof startApi> | undefined
afterEach(async () => {
  await api?.stop()
  api = undefined
})

it('reports its bound port only once it listens, and none while another process holds it', async () => {
  const port = await freePort()
  const occupied = createServer()
  occupied.listen(port, '127.0.0.1')
  await once(occupied, 'listening')
  const authority = createAuthority()
  const logs: string[] = []
  api = startApi({
    authority,
    port,
    origin: 'http://localhost:12345',
    hostId: randomUUID(),
    hostVersion: 'test',
    key: generateKeyPairSync('ed25519').privateKey,
    fetch: async () => Response.json({ keys: [] }),
    limits: { retryMs: 100 },
    log: (event) => logs.push(event),
  })
  expect(api.boundPort()).toBeNull()
  authority.accept({ accepted: true, nextInSec: 30, ownerId: randomUUID(), epoch: 1 })
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(logs).not.toContain('api.listening')
  expect(api.boundPort()).toBeNull()
  await new Promise<void>((resolve) => occupied.close(() => resolve()))
  await vi.waitFor(() => expect(api?.boundPort()).toBe(port), { timeout: 10_000 })
  await new Promise((resolve) => setTimeout(resolve, 50))
  // A retry after a busy port leaves the failed attempt's callback registered too.
  expect(logs.filter((event) => event === 'api.listening')).toHaveLength(1)
})
