/**
 * A scripted lane transcript in pi's event vocabulary, for the chat screen's layout specs:
 * consecutive tool calls, a failing one, Claude Code's in-process tool markers, a finished
 * delegation, long Markdown with a table, and (on request) two agents still working.
 */
type Tool = {
  id: string
  name: string
  args: Record<string, unknown>
  out: string
  error?: boolean
}

const TOOLS: Tool[] = [
  { id: 't-read', name: 'read', args: { path: 'src/auth/session.ts' }, out: 'export {}\n' },
  {
    id: 't-grep',
    name: 'grep',
    args: { pattern: 'refreshToken', path: 'src' },
    out: 'src/auth/session.ts:12: refreshToken()\nsrc/auth/token.ts:4: refreshToken\n',
  },
  { id: 't-ls', name: 'bash', args: { command: 'ls -la src/auth' }, out: 'session.ts\ntoken.ts\n' },
  {
    id: 't-test',
    name: 'bash',
    args: { command: 'npm test -- auth' },
    out: 'FAIL src/auth/session.test.ts\n  ✕ refreshes an expired token (12 ms)\nExit code 1',
    error: true,
  },
]

const MARKDOWN = [
  'The refresh path has **two** problems:',
  '',
  '1. `refreshToken()` races with the logout handler, so a late refresh can resurrect a session.',
  '2. The expiry check uses the client clock instead of the server timestamp.',
  '',
  '| File | Problem | Severity |',
  '| --- | --- | --- |',
  '| `session.ts` | refresh races logout | high |',
  '| `token.ts` | client clock skew | medium |',
  '| `store.ts` | stale cache after sign-out | low |',
  '',
  '```ts',
  'if (Date.now() > token.expiresAt) await refreshToken()',
  '```',
  '',
  'I fixed the first one and added a regression test; the second needs the server to send `issuedAt`.',
].join('\n')

let clock = Date.now() - 60_000
const at = () => (clock += 1_000)
const end = (message: Record<string, unknown>) => ({ type: 'message_end', message })
const assistant = (content: unknown[]) =>
  end({ role: 'assistant', content, stopReason: 'stop', timestamp: at() })

function toolEvents({ id, name, args, out, error = false }: Tool): unknown[] {
  const content = [{ type: 'text', text: out }]
  return [
    { type: 'tool_execution_start', toolCallId: id, toolName: name, args },
    {
      type: 'tool_execution_end',
      toolCallId: id,
      toolName: name,
      result: { content },
      isError: error,
    },
    end({
      role: 'toolResult',
      toolCallId: id,
      toolName: name,
      content,
      isError: error,
      timestamp: at(),
    }),
  ]
}

const call = ({ id, name, args }: Tool) => ({ type: 'toolCall', id, name, arguments: args })

const SCOUT: Tool = {
  id: 't-scout',
  name: 'subagent',
  args: { agent: 'scout', task: 'Find every caller of refreshToken.' },
  out: 'Three callers: session.ts, token.ts, store.ts.',
}

/** One settled turn: tools, an error, Claude markers, a finished delegation, Markdown. */
export function settledTurn(): unknown[] {
  return [
    { type: 'agent_start' },
    end({
      role: 'user',
      content: [{ type: 'text', text: 'Audit the auth refresh path and fix what you find.' }],
      timestamp: at(),
    }),
    assistant([
      { type: 'text', text: 'I’ll start by reading the session code.' },
      ...TOOLS.map(call),
    ]),
    ...TOOLS.flatMap(toolEvents),
    assistant([
      { type: 'text', text: '[Claude Code · WebSearch {"query":"token refresh race logout"}]' },
      { type: 'text', text: '[Claude Code · WebFetch {"url":"https://example.com/auth-races"}]' },
      call(SCOUT),
    ]),
    ...toolEvents(SCOUT),
    assistant([{ type: 'text', text: MARKDOWN }]),
    { type: 'agent_end', messages: [] },
  ]
}

/** A new turn that delegates two agents and is still waiting on them. */
export function runningAgentsTurn(): unknown[] {
  const tool: Tool = {
    id: 't-parallel',
    name: 'subagent',
    args: {
      tasks: [
        { agent: 'reviewer', task: 'Review the refresh fix.' },
        { agent: 'worker', task: 'Add the issuedAt check.' },
      ],
    },
    out: '',
  }
  return [
    { type: 'agent_start' },
    end({
      role: 'user',
      content: [{ type: 'text', text: 'Get a review and do the second fix.' }],
      timestamp: at(),
    }),
    assistant([{ type: 'text', text: 'Delegating both.' }, call(tool)]),
    { type: 'tool_execution_start', toolCallId: tool.id, toolName: tool.name, args: tool.args },
  ]
}
