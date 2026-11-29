import { describe, expect, it, vi } from 'vitest'
import { requestJson } from './http'

const origin = 'https://control.fixture.invalid'
const options = { method: 'GET', headers: {} } as const

describe('requestJson', () => {
  it('refuses a redirect response from a transport that does not follow it', async () => {
    const fetch = vi.fn(
      async () => new Response(null, { status: 307, headers: { location: '/other' } }),
    )
    await expect(requestJson(fetch, origin, '/api', options)).rejects.toThrow('redirected')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('counts bytes, not characters', async () => {
    const fetch = async () => new Response(JSON.stringify('é'.repeat(34_000)))
    await expect(requestJson(fetch, origin, '/api', options)).rejects.toThrow('too-large')
  })

  it('cancels an oversized body before EOF without reading it as text', async () => {
    const bytes = new Uint8Array(64 * 1024 + 1)
    const cancel = vi.fn()
    const response = new Response(
      new ReadableStream({ start: (controller) => controller.enqueue(bytes), cancel }),
    )
    const text = vi.spyOn(response, 'text').mockResolvedValue('obsolete whole-body path')
    await expect(requestJson(async () => response, origin, '/api', options)).rejects.toThrow(
      'too-large',
    )
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(text).not.toHaveBeenCalled()
  })
})
