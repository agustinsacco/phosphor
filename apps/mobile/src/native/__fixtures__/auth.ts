import { randomBytes, randomUUID } from 'node:crypto'
import type { RandomSource } from '../identity-crypto'

/** Generated fixtures only: no real account, token or project. */
export const nodeRandom: RandomSource = {
  getRandomValues: (bytes) => {
    bytes.set(randomBytes(bytes.length))
    return bytes
  },
  randomUUID: () => randomUUID(),
}

export const TARGET = { url: 'https://auth.fixture.invalid', key: 'sb_publishable_fixturefixture' }
export const CONTROL = 'https://control.fixture.invalid'

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

/** An unsigned JWT-shaped token: the phone reads claims, Control verifies signatures. */
export function accessToken(sub: string, sessionId: string, extra: object = {}): string {
  return `${b64({ alg: 'none' })}.${b64({ sub, session_id: sessionId, ...extra })}.c2ln`
}

export function sessionBody(options: {
  userId: string
  sessionId: string
  refresh?: string
  expiresIn?: number
}) {
  return {
    access_token: accessToken(options.userId, options.sessionId),
    refresh_token: options.refresh ?? `refresh-${randomUUID()}`,
    expires_in: options.expiresIn ?? 3600,
    provider_token: 'must-be-dropped',
    user: {
      id: options.userId,
      user_metadata: { user_name: 'octo-fixture', full_name: 'Fixture Person' },
    },
  }
}

/** A fetch that answers from a route table and records every request. */
export function fakeFetch(
  routes: Record<string, (init: RequestInit) => { status: number; body?: unknown; url?: string }>,
) {
  const calls: { url: string; init: RequestInit }[] = []
  const impl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    calls.push({ url, init })
    const key = `${init.method ?? 'GET'} ${url}`
    const route = routes[key]
    if (!route) throw new TypeError(`Network request failed: ${key}`)
    const answer = route(init)
    const text =
      answer.body === undefined
        ? ''
        : typeof answer.body === 'string'
          ? answer.body
          : JSON.stringify(answer.body)
    return {
      status: answer.status,
      url: answer.url ?? url,
      redirected: false,
      headers: new Headers({ 'x-request-id': '0'.repeat(32) }),
      body: new Response(text).body,
    } as unknown as Response
  }) as typeof fetch
  return { impl, calls }
}
