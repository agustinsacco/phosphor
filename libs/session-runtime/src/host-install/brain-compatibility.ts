import { lstatSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { hostStateDirectory } from '@phosphor/shared/host-local'
import { errnoIs } from '../fs-safety'
import { readBounded } from './files'

/** A pathless requirement shared by all installers, independent of the caller's XDG root. */
export const BRAIN_COMPATIBILITY_PIN = '.brain-required'
export const BRAIN_COMPATIBILITY_MESSAGE = 'This install requires a qualified Host Brain bundle.'

export function statIfPresent(path: string) {
  try {
    return lstatSync(path)
  } catch (error) {
    if (!errnoIs(error, 'ENOENT')) throw error
    return undefined
  }
}

// Check parents first: a dangling or hostile link is not proof that state is absent.
function safeStateFolder(path: string): boolean {
  if (path === '/') return true
  if (!safeStateFolder(dirname(path))) return false
  const info = statIfPresent(path)
  if (!info) return false
  if (!info.isDirectory()) throw new Error('Unsafe Host state directory.')
  return true
}

const MOVE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
/** The exact record a Host's `abort` writes for a move that never reached `verify`. */
const abortedBeforeVerify = (id: string) =>
  new RegExp(
    `^\\{"version":1,"migrationId":"${id}","state":"aborted","sourceSchema":[78],` +
      '"sourceGeneration":"[A-Za-z0-9._:-]{1,200}",' +
      '"desktopVersion":"[0-9]{1,6}\\.[0-9]{1,6}\\.[0-9]{1,6}([-+][0-9A-Za-z.-]{1,64})?"\\}\\n$',
  )

function readHistoryDirectory(path: string): string[] | undefined {
  if (!lstatSync(path).isDirectory()) return undefined
  // Listing checks read permission but can succeed without search permission. Looking up
  // the literal `/.` checks search using the process's effective credentials.
  lstatSync(`${path}/.`)
  return readdirSync(path)
}

function abortedBeforeVerifyMove(root: string, id: string): boolean {
  if (!MOVE_ID.test(id)) return false
  const move = join(root, id)
  const entries = readHistoryDirectory(move)
  if (entries?.length !== 1 || entries[0] !== 'state.json') return false
  const record = join(move, 'state.json')
  const info = lstatSync(record)
  return (
    info.isFile() && info.nlink === 1 && abortedBeforeVerify(id).test(readBounded(record, 1024))
  )
}

/**
 * Whether `brain-handover` holds only moves aborted before `verify` (or nothing, after an
 * aborted claim). Such a move never pinned the install nor owned a Brain, so it is history. A
 * claim, any other state or entry, a link, or inaccessible history still requires a qualified
 * bundle. Mirrored by `history_only_handover` in tools/host-release/install.sh.in.
 */
function historyOnlyHandover(root: string): boolean {
  try {
    return readHistoryDirectory(root)?.every((id) => abortedBeforeVerifyMove(root, id)) ?? false
  } catch {
    return false
  }
}

/**
 * Presence is enough to stop an ordinary replacement; a malformed pin cannot opt out. History is
 * read before `brain`: a move that begins after the scan is no different from an empty state, and
 * its `verify` pins under the install lock this caller holds, against the selected release.
 */
export function requiresBrainCompatibility(lib: string, home: string, state: string): boolean {
  if (statIfPresent(join(lib, BRAIN_COMPATIBILITY_PIN))) return true
  return [resolve(state), resolve(hostStateDirectory({}, home))].some((path) => {
    if (!safeStateFolder(path)) return false
    const handover = join(path, 'brain-handover')
    if (statIfPresent(handover) && !historyOnlyHandover(handover)) return true
    return statIfPresent(join(path, 'brain')) !== undefined
  })
}
