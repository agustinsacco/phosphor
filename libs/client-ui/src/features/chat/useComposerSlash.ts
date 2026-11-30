import { buildCommandEntries, type NativeCommand } from './composer/CommandMenu'
import { useSlashMenu } from './composer/useSlashMenu'
import { exportSession, renameSession } from '@/features/sessions/sessionActions'
import { usePlatform, type Platform } from '@/platform/Platform'
import { piCallOk } from '@/lib/rpc'
import { useMemo } from 'react'
import { refreshSessionCommands } from '@/stores/sessions'
import type { RpcSlashCommand } from '@shared/rpc'

/** The composer's own slash commands; `/export` only where this device can keep the file. */
export function composerNativeCommands(
  sessionId: string,
  { nativeFiles, saveFiles }: Pick<Platform, 'nativeFiles' | 'saveFiles'>,
): NativeCommand[] {
  return [
    {
      name: 'compact',
      description: 'Compact conversation context now',
      run: () => void runCompact(sessionId),
    },
    ...(saveFiles
      ? [
          {
            name: 'export',
            description: 'Export this session as HTML',
            run: () => void exportSession(sessionId, nativeFiles),
          },
        ]
      : []),
    {
      name: 'name',
      description: 'Rename this session',
      run: () => void renameSession(sessionId),
    },
  ]
}

export function useComposerSlash(
  sessionId: string,
  piCommands: RpcSlashCommand[],
  setText: (text: string) => void,
  focus: () => void,
) {
  const { nativeFiles, saveFiles } = usePlatform()
  const nativeCommands = useMemo(
    () => composerNativeCommands(sessionId, { nativeFiles, saveFiles }),
    [sessionId, nativeFiles, saveFiles],
  )

  const commandEntries = useMemo(
    () => buildCommandEntries(piCommands, nativeCommands),
    [piCommands, nativeCommands],
  )
  return useSlashMenu({
    entries: commandEntries,
    setText,
    // The session's list was fetched at bootstrap; `/mcp reconnect` since then
    // may have registered prompt commands it does not have. Throttled inside.
    onOpen: () => void refreshSessionCommands(sessionId),
    focus,
  })
}
async function runCompact(sessionId: string): Promise<void> {
  await piCallOk(sessionId, { type: 'compact' })
}
