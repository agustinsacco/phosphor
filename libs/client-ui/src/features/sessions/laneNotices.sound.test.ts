// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'
import type { HostAttention } from '@shared/ipc'
import { DEFAULT_LANE_PREFS } from '@shared/models'
import type { ChatItem } from '@/features/chat/chatItems'
import { playFinishSound } from '@/lib/finishSound'
import { useLanePrefsStore } from '@/stores/lanePrefs'
import { useLayoutStore } from '@/stores/layout'
import { useSessionsStore } from '@/stores/sessions'
import { noticeHostAttention, noticeLaneSettled } from './laneNotices'

vi.mock('@/lib/finishSound', () => ({ playFinishSound: vi.fn(() => true) }))
vi.mock('@/lib/monaco', () => ({}))

const play = vi.mocked(playFinishSound)
const VOL = { volume: DEFAULT_LANE_PREFS.finishSoundVolume }
const reply = (text: string): ChatItem =>
  ({ kind: 'assistant', blocks: [{ type: 'text', text }] }) as unknown as ChatItem
const failed = { kind: 'assistant', blocks: [], stopReason: 'error', errorMessage: 'boom' }
const settle = (items: unknown[]) =>
  noticeLaneSettled('lane-1', 0, 1, { items: items as ChatItem[], tools: {} })

const attention = (kind: HostAttention['kind']): HostAttention =>
  ({ hostId: 'h1', laneId: 'l1', kind, title: 'Lane', at: '' }) as HostAttention

let focused = false
beforeEach(() => {
  play.mockClear()
  focused = false
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
  useLanePrefsStore.setState({ lanes: DEFAULT_LANE_PREFS })
  useSessionsStore.setState({ live: {}, activeSessionId: null })
  useLayoutStore.setState({ page: null })
})

it('plays the chosen sound for a lane out of view, rising for done and falling for an error', () => {
  settle([reply('All done')])
  expect(play).toHaveBeenLastCalledWith('chime', 'done', VOL)
  useLanePrefsStore.setState({ lanes: { ...DEFAULT_LANE_PREFS, finishSound: 'pop' } })
  settle([failed])
  expect(play).toHaveBeenLastCalledWith('pop', 'error', VOL)
})

it('stays quiet for the lane on screen unless the user asked for it there too', () => {
  useSessionsStore.setState({ activeSessionId: 'lane-1' })
  focused = true
  settle([reply('All done')])
  expect(play).not.toHaveBeenCalled()
  useLanePrefsStore.setState({ lanes: { ...DEFAULT_LANE_PREFS, finishSoundAlways: true } })
  settle([reply('All done')])
  expect(play).toHaveBeenCalledWith('chime', 'done', VOL)
})

it('maps Host attention to a tone, and a routine update with no outcome makes none', () => {
  const open = () => Promise.resolve(true)
  noticeHostAttention(attention('finished'), undefined, open)
  expect(play).toHaveBeenLastCalledWith('chime', 'done', VOL)
  noticeHostAttention(attention('failed'), undefined, open)
  expect(play).toHaveBeenLastCalledWith('chime', 'error', VOL)
  noticeHostAttention(attention('needs-input'), undefined, open)
  expect(play).toHaveBeenLastCalledWith('chime', 'input', VOL)
  play.mockClear()
  noticeHostAttention(attention('routine'), undefined, open)
  expect(play).not.toHaveBeenCalled()
})

it('skips a moment the user turned off and passes the chosen volume', () => {
  useLanePrefsStore.setState({
    lanes: { ...DEFAULT_LANE_PREFS, soundOnError: false, finishSoundVolume: 30 },
  })
  settle([failed])
  expect(play).not.toHaveBeenCalled()
  settle([reply('All done')])
  expect(play).toHaveBeenCalledWith('chime', 'done', { volume: 30 })
})
