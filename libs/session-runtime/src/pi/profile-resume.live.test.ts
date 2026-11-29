import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { PiRpcClient } from './rpc-client'

/** Opt-in offline test against a stock pi CLI entry point. Never load user configuration,
 * send a model prompt, or use the operator's HOME, login, extensions or project trust. */
it.skipIf(!process.env.PHOSPHOR_TEST_STOCK_PI)(
  'resumes the same saved transcript across native profile directories while a second lane stays live',
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'stock-pi-profiles-')))
    const workspace = join(root, 'repo')
    const clients: PiRpcClient[] = []
    const id = randomUUID()
    const model = 'gpt-6.2-sol'
    const provider = 'openai-codex'
    const sessions = join(root, 'sessions')
    const path = join(sessions, `${id}.jsonl`)
    const timestamp = new Date().toISOString()
    async function launch(slot: string, sessionPath?: string) {
      const profile = join(root, slot)
      await mkdir(profile, { recursive: true, mode: 0o700 })
      // A distinct profile command proves which resources this process actually loaded.
      const prompts = join(profile, 'prompts')
      await mkdir(prompts, { recursive: true })
      await writeFile(join(prompts, `${slot}-only.md`), 'Profile marker.')
      const client = new PiRpcClient(
        {
          cwd: workspace,
          binaryPath: process.execPath,
          prefixArgs: [
            process.env.PHOSPHOR_TEST_STOCK_PI!,
            '--offline',
            '--no-extensions',
            '--no-approve',
          ],
          sessionPath,
          provider,
          model,
          inheritEnv: false,
          env: {
            HOME: root,
            PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
            PI_CODING_AGENT_DIR: profile,
            PI_CODING_AGENT_SESSION_DIR: sessions,
          },
        },
        { log: () => {}, isClosing: () => false },
      )
      clients.push(client)
      client.spawn()
      const commands = await client.request({ type: 'get_commands' })
      expect(commands.success && commands.data?.commands.map((c) => c.name)).toContain(
        slot + '-only',
      )
      return client
    }
    try {
      await Promise.all([mkdir(workspace), mkdir(sessions)])
      await writeFile(
        path,
        [
          { type: 'session', version: 3, id, timestamp, cwd: workspace },
          {
            type: 'model_change',
            id: 'model',
            parentId: null,
            provider,
            modelId: model,
            timestamp,
          },
          {
            type: 'message',
            id: 'saved',
            parentId: 'model',
            timestamp,
            message: {
              role: 'user',
              content: 'Saved checkpoint. Do not dispatch.',
              timestamp: Date.now(),
            },
          },
        ]
          .map((row) => JSON.stringify(row))
          .join('\n') + '\n',
      )
      const [source, sibling] = await Promise.all([launch('source', path), launch('reserve')])
      const before = await source.request({ type: 'get_state' })
      const history = await source.request({ type: 'get_messages' })
      expect(before.success && before.data).toMatchObject({
        sessionFile: path,
        sessionId: id,
        model: { provider, id: model },
        isStreaming: false,
      })
      expect(history.success && history.data?.messages).toHaveLength(1)
      await source.dispose()
      const target = await launch('reserve', path)
      const after = await target.request({ type: 'get_state' })
      expect(after.success && after.data).toMatchObject({
        sessionFile: path,
        sessionId: id,
        model: { provider, id: model },
        isStreaming: false,
      })
      const resumed = await target.request({ type: 'get_messages' })
      expect(resumed.success && resumed.data).toEqual(history.success && history.data)
      const siblingState = await sibling.request({ type: 'get_state' })
      expect(siblingState.success && siblingState.data?.messageCount).toBe(0)
    } finally {
      await Promise.all(clients.map((c) => c.dispose()))
      await rm(root, { recursive: true, force: true })
    }
  },
  30_000,
)
