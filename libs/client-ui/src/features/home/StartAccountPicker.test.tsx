// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { MoveTarget } from '@/lib/claudeGateway'
import { StartAccountPicker } from './StartAccountPicker'
import { takeStartAccount, useStartAccounts } from './startAccounts'

let root: Root
let el: HTMLDivElement

const usage = {
  windows: [
    { kind: 'five_hour' as const, label: 'Current session', percentUsed: 42, resetsAt: null },
  ],
  fetchedAt: Date.now(),
  stale: false,
}
const TARGETS: MoveTarget[] = [
  { id: 'default', label: 'personal@example.com', held: false, usage },
  { id: 'work', label: 'work@example.com', held: false },
]

function Harness({ load }: { load: (() => Promise<MoveTarget[] | null>) | null }) {
  return <StartAccountPicker source={useStartAccounts('home:/w', 'home', load)} />
}

const chip = () => el.querySelector('[data-testid="home-account-picker"]')
const settle = () => act(async () => await Promise.resolve())

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  el = document.createElement('div')
  document.body.append(el)
  root = createRoot(el)
})

afterEach(() => {
  act(() => root.unmount())
  el.remove()
  takeStartAccount('home:/w')
  vi.unstubAllGlobals()
})

it('shows nothing for one account, a failed read, or a Host that cannot honour it', async () => {
  for (const load of [
    async () => [TARGETS[0]!],
    async () => Promise.reject(new Error('offline')),
    async () => null,
  ]) {
    act(() => root.render(<Harness load={load} />))
    await settle()
    expect(chip()).toBeNull()
  }
})

it('starts on Auto, lists cached usage, and keeps one choice per draft until sent', async () => {
  const load = async () => TARGETS
  act(() => root.render(<Harness load={load} />))
  await settle()
  expect(chip()?.textContent).toBe('Auto account')
  act(() => (chip() as HTMLButtonElement).click())
  expect(document.body.textContent).toContain('5-hour: 42% used')
  expect(document.body.textContent).toContain('No cached usage')
  const work = [...document.querySelectorAll('button')].find((b) =>
    b.textContent?.startsWith('work@example.com'),
  )
  act(() => work!.click())
  expect(chip()?.textContent).toBe('work@example.com')
  expect(takeStartAccount('home:/w')).toBe('work')
  expect(takeStartAccount('home:/w')).toBeUndefined()
})

it('drops the choice when the model leaves Claude', async () => {
  const load = async () => TARGETS
  act(() => root.render(<Harness load={load} />))
  await settle()
  act(() => (chip() as HTMLButtonElement).click())
  const work = [...document.querySelectorAll('button')].find((b) =>
    b.textContent?.startsWith('work@example.com'),
  )
  act(() => work!.click())
  act(() => root.render(<Harness load={null} />))
  expect(chip()).toBeNull()
  expect(takeStartAccount('home:/w')).toBeUndefined()
})
