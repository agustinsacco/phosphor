/** Bounded JSON for Supabase Auth and Control. The production port is expo/fetch,
 * not the React Native XHR polyfill (which can follow redirects and buffer the body). */
export const REQUEST_MS = 15_000
export const RESPONSE_BYTES = 64 * 1024

/** The request never produced a usable answer: network, timeout, redirect or junk. */
export class HttpUnavailable extends Error {
  override readonly name = 'HttpUnavailable'
}

type NativeResponse = Pick<Response, 'status' | 'headers' | 'url' | 'redirected' | 'body'>
export type NativeFetch = (url: string, init: RequestInit) => Promise<NativeResponse>

export interface JsonRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  headers: Record<string, string>
  body?: unknown
  signal?: AbortSignal
}
export interface JsonResponse {
  status: number
  /** Parsed body, or null for an empty body. Unparseable bodies are null too. */
  value: unknown
  empty: boolean
  requestId: string | null
}

const sameOrigin = (url: string, origin: string) =>
  url === '' || url === origin || url.startsWith(`${origin}/`)

export async function requestJson(
  fetchImpl: NativeFetch,
  origin: string,
  path: string,
  request: JsonRequest,
  timeoutMs = REQUEST_MS,
): Promise<JsonResponse> {
  if (!path.startsWith('/') || path.startsWith('//')) throw new HttpUnavailable('path')
  if (request.signal?.aborted) throw new HttpUnavailable('aborted')
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), timeoutMs)
  const forward = () => abort.abort()
  request.signal?.addEventListener('abort', forward)
  try {
    const headers: Record<string, string> = { accept: 'application/json', ...request.headers }
    if (request.body !== undefined) headers['content-type'] = 'application/json'
    const response = await fetchImpl(`${origin}${path}`, {
      method: request.method,
      headers,
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
      redirect: 'error',
      credentials: 'omit',
      signal: abort.signal,
    })
    if (
      response.redirected ||
      !sameOrigin(response.url, origin) ||
      (response.status >= 300 && response.status < 400)
    ) {
      abort.abort()
      throw new HttpUnavailable('redirected')
    }
    const raw = await readBody(response, abort)
    let value: unknown = null
    try {
      value = raw ? JSON.parse(raw) : null
    } catch {
      // A proxy's HTML error page: the status decides.
    }
    const id = response.headers.get('x-request-id')
    return {
      status: response.status,
      value,
      empty: raw === '',
      requestId: id && /^[0-9a-f]{32}$/.test(id) ? id : null,
    }
  } catch (error) {
    if (request.signal?.aborted) throw new HttpUnavailable('aborted')
    if (error instanceof HttpUnavailable) throw error
    throw new HttpUnavailable(abort.signal.aborted ? 'timeout' : 'network')
  } finally {
    clearTimeout(timer)
    request.signal?.removeEventListener('abort', forward)
  }
}

async function readBody(response: NativeResponse, abort: AbortController): Promise<string> {
  if (Number(response.headers.get('content-length')) > RESPONSE_BYTES) {
    abort.abort()
    throw new HttpUnavailable('too-large')
  }
  if (!response.body) return ''
  const reader = response.body.getReader()
  const bytes = new Uint8Array(RESPONSE_BYTES)
  let used = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      if (next.value.byteLength > bytes.byteLength - used) {
        abort.abort()
        await reader.cancel().catch(() => undefined)
        throw new HttpUnavailable('too-large')
      }
      bytes.set(next.value, used)
      used += next.value.byteLength
    }
    return new TextDecoder().decode(bytes.subarray(0, used))
  } finally {
    reader.releaseLock()
  }
}
