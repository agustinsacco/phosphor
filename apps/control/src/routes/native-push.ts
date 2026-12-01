import type { Context, Hono } from 'hono'
import {
  CONTROL_ROUTES,
  NATIVE_PUSH_LIMITS as LIMITS,
  NATIVE_PUSH_ROUTES,
  isUuid,
  parseNativePushNotifyRequest,
  parseNativePushRegistration,
  type NativePushNotifyResponse,
} from '@phosphor/shared/control-api'
import { userGuard, type createUserAuth } from '../auth/user'
import type { HostAuthDeps } from '../auth/host'
import type { AppDeps } from '../app'
import type { TraceEvents } from '../events'
import { ControlFailure, type Env } from '../http'
import type { NativePushTarget } from '../push/sender'
import { body, host, outcome, parsed, record } from './shared'

/** The client route's `:id`, only a UUID; a browser session never registers a phone. */
function nativeClient(c: Context<Env>) {
  if (c.get('web')) throw new ControlFailure('forbidden')
  const clientId = c.req.param('id')
  if (!isUuid(clientId)) throw new ControlFailure('bad-request')
  return clientId
}

/** The database's targets, each re-checked against the registration contract. */
function targets(value: Record<string, unknown>, ref: string): NativePushTarget[] {
  if (!Array.isArray(value.targets) || value.targets.length > LIMITS.devicesPerAccount)
    throw new ControlFailure('unavailable')
  return value.targets.map((row: unknown) => {
    const { clientId, ...registration } = record(row)
    const parsedRegistration = parseNativePushRegistration(registration)
    if (!isUuid(clientId) || !parsedRegistration.ok) throw new ControlFailure('unavailable')
    return { clientId, registration: parsedRegistration.value, ref }
  })
}

export function nativePush(
  app: Hono<Env>,
  deps: AppDeps,
  auth: ReturnType<typeof createUserAuth>,
  hostAuth: HostAuthDeps,
  events: TraceEvents,
) {
  const guard = userGuard(auth, deps.supabase)
  const clientPush = `${CONTROL_ROUTES.clients}/:id/push`
  const registrationBudget = (userId: string) => {
    if (!deps.limits.consume(`push-register:${userId}`, LIMITS.registrationsPerMinute, 60_000))
      throw new ControlFailure('too-many-requests')
  }
  app.put(clientPush, guard, async (c) => {
    const clientId = nativeClient(c)
    const { userId, sid } = c.get('user')
    registrationBudget(userId)
    const input = parsed(parseNativePushRegistration(body(c)), 'bad-request')
    const value = record(
      await deps.supabase.rpc('control_native_push_register', {
        p_user: userId,
        p_client: clientId,
        p_sid: sid,
        p_platform: input.platform,
        p_token: input.token,
        p_environment: input.platform === 'apns' ? input.environment : null,
      }),
    )
    outcome(value, 'registered')
    events.emit(c, 'push.registered', { userId, clientId, platform: input.platform })
    return c.body(null, 204)
  })
  app.delete(clientPush, guard, async (c) => {
    const clientId = nativeClient(c)
    if (c.get('rawBody').length) throw new ControlFailure('bad-request')
    const { userId } = c.get('user')
    registrationBudget(userId)
    const value = record(
      await deps.supabase.rpc('control_native_push_unregister', {
        p_user: userId,
        p_client: clientId,
      }),
    )
    outcome(value, 'removed')
    events.emit(c, 'push.unregistered', { userId, clientId })
    return c.body(null, 204)
  })
  hostNotify(app, deps, hostAuth, events)
}

/** A Host's attention, relayed as one generic alert to each of its owner's live phones. */
function hostNotify(app: Hono<Env>, deps: AppDeps, hostAuth: HostAuthDeps, events: TraceEvents) {
  app.post(NATIVE_PUSH_ROUTES.hostPush, async (c) => {
    // The Host, and through it the owner, come from the signature, never from the body.
    const hostId = await host(c, hostAuth, 'host')
    if (!deps.limits.consume(`push-notify:${hostId}`, LIMITS.notifyPerMinute, 60_000))
      throw new ControlFailure('too-many-requests')
    const input = parsed(parseNativePushNotifyRequest(body(c)), 'bad-request')
    const answer = (result: NativePushNotifyResponse) => {
      events.emit(c, 'push.notify', {
        hostId,
        result: result.outcome,
        reason: `${result.sent}/${result.failed}`,
      })
      return c.json(result)
    }
    if (!deps.push.configured) return answer({ outcome: 'unconfigured', sent: 0, failed: 0 })
    const value = record(
      await deps.supabase.rpc('control_native_push_targets', {
        p_host: hostId,
        p_ref: input.ref,
        p_ttl_sec: LIMITS.dedupeSec,
      }),
    )
    if (value.outcome === 'duplicate') return answer({ outcome: 'duplicate', sent: 0, failed: 0 })
    outcome(value, 'targets')
    const devices = targets(value, input.ref)
    if (!devices.length) return answer({ outcome: 'no-devices', sent: 0, failed: 0 })
    const delivery = await deps.push.send(devices, input.kind)
    for (const gone of delivery.rejected)
      await deps.supabase
        .rpc('control_native_push_forget', {
          p_client: gone.clientId,
          p_token: gone.registration.token,
        })
        .catch(() => undefined)
    return answer({
      outcome: delivery.sent > 0 ? 'sent' : 'failed',
      sent: delivery.sent,
      failed: delivery.failed,
    })
  })
}
