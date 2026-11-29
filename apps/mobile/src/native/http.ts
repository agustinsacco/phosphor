/**
 * Bounded JSON over React Native's fetch, for Supabase Auth and Control only.
 * RN's fetch follows redirects natively whatever `redirect` says, so a response
 * whose final URL left the expected origin is refused after the fact; neither
 * service redirects its API routes.
 */

export const REQUEST_MS = 15_000
export const RESPONSE_CHARS = 64 * 1024

/** The request never produced a usable answer: network, timeout, redirect or junk. */
export class HttpUnavailable extends Error {
  override readonly name = 'HttpUnavailable'
}

export interface JsonRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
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
  fetchImpl: typeof fetch,
  origin: string,
  path: string,
  request: JsonRequest,
  timeoutMs = REQUEST_MS,
): Promise<JsonResponse> {
  if (!path.startsWith('/') || path.startsWith('//')) throw new HttpUnavailable('path')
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
    if (response.redirected || !sameOrigin(response.url ?? '', origin))
      throw new HttpUnavailable('redirected')
    const raw = await response.text()
    if (raw.length > RESPONSE_CHARS) throw new HttpUnavailable('too-large')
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
