// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { mockRemoteHosts, MOCK_HOST_ID } from '@/dev/mockRemoteLanes'
import { laneHandlers } from './useRemoteLaneActions'

const LANE = mockRemoteHosts[MOCK_HOST_ID]!.lanes[0]!
const handlers = (saveFiles: boolean) =>
  laneHandlers({
    hostId: MOCK_HOST_ID,
    lane: LANE,
    navigate: undefined,
    prs: [],
    act: vi.fn(async () => true),
    sessionId: undefined,
    session: async () => 'lane',
    exportAs: { title: 'Lane', nativeFiles: false, saveFiles },
    onRename: vi.fn(),
    openDialog: vi.fn(),
    onMarked: vi.fn(),
  })

it('a Host lane offers Export HTML only where this device can keep the file', () => {
  expect(handlers(true).exportHtml).toBeTypeOf('function')
  expect(handlers(false).exportHtml).toBeUndefined()
})
