import { expect, test } from 'vitest'
import { homeSections, startingMachine, type Lane, type Machine } from './model'
import { fixtureData, createFixtureLane } from './fixture'

test('board orders by activity, caps only recent and does not mutate the snapshot', () => {
  const sample = (state: Lane['state'], updatedAt: number): Lane => ({
    ...fixtureData.lanes[0]!,
    state,
    updatedAt,
  })
  const lanes = Object.freeze([
    ...Array.from({ length: 10 }, (_, i) => sample('recent', i)),
    sample('attention', 2),
    sample('working', 4),
    sample('attention', 3),
  ])
  expect(homeSections(lanes).map((g) => [g.title, g.lanes.map((l) => l.updatedAt)])).toEqual([
    ['Needs you', [3, 2]],
    ['Working', [4]],
    ['Recent', [9, 8, 7, 6, 5, 4, 3, 2]],
  ])
  expect(homeSections([])).toEqual([])
})
test('new lane prefers the last eligible machine with a folder', () => {
  const host = fixtureData.machines[0]!
  const machines: Machine[] = [
    { ...host, id: 'offline', canCreate: false },
    { ...host, id: 'empty', folders: [] },
    ...['first', 'last'].map((id) => ({ ...host, id })),
  ]
  expect(startingMachine(machines, 'last')?.id).toBe('last')
  expect(startingMachine(machines, 'offline')?.id).toBe('first')
  expect(startingMachine(machines, 'empty')?.id).toBe('first')
  expect(startingMachine(machines.slice(0, 2))).toBe(undefined)
})

test('creating a fixture lane preserves its folder and prompt without inventing work or replies', () => {
  const input = {
    machineId: 'studio',
    folderId: 'docs',
    prompt: 'Read the notes\nCompare the examples.',
  }
  const lane = createFixtureLane(input, 'test-lane')
  expect(lane.title).toBe('Read the notes')
  expect(lane.machineId).toBe(input.machineId)
  expect(lane.folderId).toBe(input.folderId)
  expect(lane.state).toBe('recent')
  expect(lane.messages.map((m) => [m.role, m.text])).toEqual([['user', input.prompt]])
})
