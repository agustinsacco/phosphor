import {
  CONTROL_ROUTES,
  CONTROL_TRACE_HEADERS,
  isUuid,
  parseClientRegisterRequest,
  parseClientRegisterResponse,
  parseControlError,
  parseGrantIssueRequest,
  parseGrantIssueResponse,
  parseMachinesResponse,
  parseMeResponse,
  type ClientRegisterResponse,
  type ControlErrorCode,
  type GrantIssueRequest,
  type GrantIssueResponse,
  type MachinesResponse,
  type MeResponse,
  type Parsed,
} from '@phosphor/shared/control-api'
import { parseWebClientsResponse, type WebClientsResponse } from '@phosphor/shared/web-auth'
import type { AccessToken } from './account'
import { HttpUnavailable, requestJson } from './http'
import type { DevicePushToken } from './push'

export type ControlFailureCode = ControlErrorCode | 'signed-out' | 'offline'
export type ControlResult<T> = { ok: true; value: T } | { ok: false; code: ControlFailureCode }

/** The account side Control needs: a current token, and what to do on 401. */
export interface ControlAuth {
  accessToken(): Promise<AccessToken>
  unauthorized(): Promise<AccessToken>
  expire(): Promise<void>
}

export interface ControlClientPorts {
  controlUrl: string
  fetch: typeof fetch
  auth: ControlAuth
  /** 16 lowercase hex characters per call; logging metadata only. */
  trace(): string
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
/** Methods whose success is 204 with an empty body. */
const EMPTY_SUCCESS: readonly Method[] = ['PUT', 'DELETE']

/**
 * Native push registration: the route proposed to Control (README, Push). Control
 * does not serve it yet, so the runtime calls it only when `nativePush` is on.
 */
export const nativePushRoute = (clientId: string) => `${CONTROL_ROUTES.clients}/${clientId}/push`
const NO_BODY = (value: unknown): Parsed<null> =>
  value === null ? { ok: true, value: null } : { ok: false, reason: 'body' }

async function once<T>(
  ports: ControlClientPorts,
  token: string,
  path: string,
  method: Method,
  parse: (value: unknown) => Parsed<T>,
  body?: unknown,
): Promise<ControlResult<T> | 'unauthorized'> {
  let response
  try {
    response = await requestJson(ports.fetch, ports.controlUrl, path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        [CONTROL_TRACE_HEADERS.trace]: ports.trace(),
      },
      body,
    })
  } catch (error) {
    if (error instanceof HttpUnavailable) return { ok: false, code: 'offline' }
    throw error
  }
  if (response.status === 401) return 'unauthorized'
  if (response.status < 200 || response.status > 299) {
    return { ok: false, code: parseControlError(response.value)?.error.code ?? 'internal' }
  }
  if (
    EMPTY_SUCCESS.includes(method)
      ? response.status !== 204 || !response.empty
      : response.status !== 200
  )
    return { ok: false, code: 'internal' }
  const parsed = parse(response.value)
  return parsed.ok ? { ok: true, value: parsed.value } : { ok: false, code: 'internal' }
}

/** One retry with a refreshed token; a second 401 ends the session locally. */
async function call<T>(
  ports: ControlClientPorts,
  path: string,
  method: Method,
  parse: (value: unknown) => Parsed<T>,
  body?: unknown,
): Promise<ControlResult<T>> {
  const first = await ports.auth.accessToken()
  if (!first.ok) return { ok: false, code: first.reason }
  const result = await once(ports, first.token, path, method, parse, body)
  if (result !== 'unauthorized') return result
  const renewed = await ports.auth.unauthorized()
  if (!renewed.ok) return { ok: false, code: renewed.reason }
  const retried = await once(ports, renewed.token, path, method, parse, body)
  if (retried !== 'unauthorized') return retried
  await ports.auth.expire()
  return { ok: false, code: 'signed-out' }
}

const refused = (): Promise<ControlResult<never>> =>
  Promise.resolve({ ok: false, code: 'bad-request' })

/**
 * Bearer calls to Control's native API. Refuses anything the shared parsers
 * refuse, sends no cookies, and never reports peer text. The client header is
 * omitted: Control's logging grammar names only `desktop/` and `host/` clients.
 */
export function createControlClient(ports: ControlClientPorts) {
  const request = <T>(
    path: string,
    method: Method,
    parse: (value: unknown) => Parsed<T>,
    body?: unknown,
  ) => call(ports, path, method, parse, body)
  return {
    me: (): Promise<ControlResult<MeResponse>> =>
      request(CONTROL_ROUTES.me, 'GET', parseMeResponse),
    /** The directory: this account's machines and the server clock. */
    machines: (): Promise<ControlResult<MachinesResponse>> =>
      request(CONTROL_ROUTES.machines, 'GET', parseMachinesResponse),
    clients: (): Promise<ControlResult<WebClientsResponse>> =>
      request(CONTROL_ROUTES.clients, 'GET', parseWebClientsResponse),
    registerClient(label: string): Promise<ControlResult<ClientRegisterResponse>> {
      const parsed = parseClientRegisterRequest({ label })
      if (!parsed.ok) return refused()
      return request(CONTROL_ROUTES.clients, 'POST', parseClientRegisterResponse, parsed.value)
    },
    revokeClient(clientId: string): Promise<ControlResult<null>> {
      if (!isUuid(clientId)) return refused()
      return request(`${CONTROL_ROUTES.clients}/${clientId}`, 'DELETE', NO_BODY)
    },
    registerPush(clientId: string, token: DevicePushToken): Promise<ControlResult<null>> {
      if (!isUuid(clientId)) return refused()
      const body = {
        platform: token.platform,
        token: token.token,
        ...(token.environment ? { environment: token.environment } : {}),
      }
      return request(nativePushRoute(clientId), 'PUT', NO_BODY, body)
    },
    unregisterPush(clientId: string): Promise<ControlResult<null>> {
      if (!isUuid(clientId)) return refused()
      return request(nativePushRoute(clientId), 'DELETE', NO_BODY)
    },
    issueGrant(grant: GrantIssueRequest): Promise<ControlResult<GrantIssueResponse>> {
      const parsed = parseGrantIssueRequest(grant)
      if (!parsed.ok) return refused()
      return request(CONTROL_ROUTES.grants, 'POST', parseGrantIssueResponse, parsed.value)
    },
  }
}

export type ControlClient = ReturnType<typeof createControlClient>

/** Sign-out cleanup with a token in hand, outside the account's refresh path. */
export async function revokeClientWithToken(
  ports: Pick<ControlClientPorts, 'controlUrl' | 'fetch' | 'trace'>,
  accessToken: string,
  clientId: string,
): Promise<void> {
  const client = createControlClient({
    ...ports,
    auth: {
      accessToken: async () => ({ ok: true, token: accessToken }),
      unauthorized: async () => ({ ok: false, reason: 'signed-out' }),
      expire: async () => undefined,
    },
  })
  await client.revokeClient(clientId)
}
