/**
 * A thrown value as the service log may keep it: its class, a known code and
 * sanitized `function file:line` frames, never a path or message.
 */
const SAFE_WORD = /^[A-Za-z][\w-]{0,63}$/

/** A V8 frame as `function file:line`, basename only: no path or message reaches the log. */
function safeFrame(line: string): string | null {
  const m = /^at (?:(.+?) \()?(.+):(\d+):\d+\)?$/.exec(line.trim())
  if (!m) return null
  const name = (m[1] ?? '').replace(/[^\w.$<>]/g, '').slice(0, 80)
  const file = (m[2]!.split(/[\\/]/).pop() ?? '').replace(/[^\w .@+-]/g, '').slice(0, 80)
  return [name, `${file}:${m[3]}`].filter(Boolean).join(' ')
}

/** A thrown value's safe cause for the service log: its class, a known code and sanitized frames. */
export function thrown(error: unknown): { error: string; code?: string; frames?: string[] } {
  if (!(error instanceof Error)) return { error: typeof error }
  const code = (error as { code?: unknown }).code
  // V8 prints `name: message` first, and a message can span lines that look like frames.
  const head = String(error)
  const stack = error.stack ?? ''
  const frames = (stack.startsWith(head) ? stack.slice(head.length) : '')
    .split('\n')
    .flatMap((line) => safeFrame(line) ?? [])
    .slice(0, 5)
  return {
    error: SAFE_WORD.test(error.name) ? error.name : 'Error',
    ...(typeof code === 'string' && SAFE_WORD.test(code) ? { code } : {}),
    ...(frames.length ? { frames } : {}),
  }
}
