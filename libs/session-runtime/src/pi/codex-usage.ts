import type { CodexUsageResult, PlanUsageWindow } from '@phosphor/shared/models'
import { credentialFingerprint } from './auth-identity'

const USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage'
const CACHE_MS = 60_000
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)
const resetTime = (value: unknown): number | null =>
  finite(value) && value > 0 && value <= 8_640_000_000_000 ? value * 1000 : null

/** OpenAI's Codex client uses this same read-only endpoint. Do not infer a
 * window's duration from primary/secondary: some plans have only a weekly primary. */
function appendWindows(
  windows: PlanUsageWindow[],
  value: unknown,
  limit?: PlanUsageWindow['limit'],
): void {
  const limits = record(value)
  for (const key of ['primary_window', 'secondary_window']) {
    const w = record(limits[key])
    const seconds = w.limit_window_seconds
    if (!finite(w.used_percent) || w.used_percent < 0 || w.used_percent > 100) continue
    if (!finite(seconds) || seconds <= 0) continue
    const kind = seconds === 18_000 ? 'five_hour' : seconds === 604_800 ? 'weekly' : 'other'
    const duration = kind === 'weekly' ? 'Weekly' : `${seconds / 3600}-hour`
    windows.push({
      label: limit ? `${limit.name} · ${duration}` : duration,
      ...(limit && { limit }),
      kind,
      percentUsed: w.used_percent,
      resetsAt: resetTime(w.reset_at),
    })
  }
}

/** Only forward the two display fields; never the raw upstream bucket. */
function meterText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text.length > 0 && text.length <= 160 && !/\p{Cc}/u.test(text) ? text : null
}

export function parseCodexUsage(value: unknown, now = Date.now()): CodexUsageResult {
  const data = record(value)
  const windows: PlanUsageWindow[] = []
  appendWindows(windows, data.rate_limit)
  if (Array.isArray(data.additional_rate_limits)) {
    for (const raw of data.additional_rate_limits) {
      const bucket = record(raw)
      const id = meterText(bucket.metered_feature)
      const name = meterText(bucket.limit_name) ?? id
      if (name) appendWindows(windows, bucket.rate_limit, { id, name })
    }
  }
  const individual = record(record(data.spend_control).individual_limit)
  const amount = (value: unknown): number | null => {
    const n = typeof value === 'string' && value.trim() ? Number(value) : value
    return finite(n) && n >= 0 ? n : null
  }
  const limit = amount(individual.limit)
  const remaining = amount(individual.remaining)
  const credits =
    individual.unit === 'credit' && limit !== null && remaining !== null
      ? { limit, remaining, resetsAt: resetTime(individual.reset_at) }
      : null
  if (!windows.length && !credits) return { ok: false, error: 'no-usage' }
  return { ok: true, snapshot: { fetchedAt: now, windows, credits } }
}

/** Bounded cache and single-flight across popovers. Resolve auth before cache
 * lookup so signing out/changing accounts cannot reuse the previous login's usage. */
export function createCodexUsageReader(
  auth: () => Promise<string>,
  request: typeof fetch = (url, options) => fetch(url, options),
): (force?: boolean) => Promise<CodexUsageResult> {
  let cached: { key: string; at: number; result: CodexUsageResult } | undefined
  let pending: Promise<CodexUsageResult> | undefined
  async function load(force: boolean): Promise<CodexUsageResult> {
    let token: string
    let accountId: string
    try {
      const response = record(JSON.parse((await auth()).trim().split('\n').at(-1) ?? ''))
      if (
        response.status !== 'ready' ||
        response.authType !== 'oauth' ||
        typeof response.credentials !== 'string'
      ) {
        return { ok: false, error: 'auth-unavailable' }
      }
      token = response.credentials
      const claims = record(
        JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')),
      )
      const id = record(claims['https://api.openai.com/auth']).chatgpt_account_id
      if (typeof id !== 'string' || !id.trim()) return { ok: false, error: 'auth-unavailable' }
      accountId = id
    } catch {
      return { ok: false, error: 'auth-unavailable' }
    }
    const key = credentialFingerprint(token)!
    if (!force && cached?.key === key && Date.now() - cached.at < CACHE_MS) return cached.result
    try {
      const response = await request(USAGE_URL, {
        headers: { Authorization: `Bearer ${token}`, 'ChatGPT-Account-Id': accountId },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok)
        return {
          ok: false,
          error:
            response.status === 401 || response.status === 403
              ? 'auth-unavailable'
              : response.status === 429
                ? 'rate-limited'
                : 'request-failed',
        }
      const result = parseCodexUsage(await response.json())
      if (result.ok) cached = { key, at: Date.now(), result }
      return result
    } catch {
      return { ok: false, error: 'request-failed' }
    }
  }
  return (force = false) => {
    pending ??= load(force).finally(() => {
      pending = undefined
    })
    return pending
  }
}
