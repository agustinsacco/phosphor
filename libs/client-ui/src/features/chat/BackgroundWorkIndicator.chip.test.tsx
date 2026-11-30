// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { useChatStore } from '@/stores/chat'
import { useExtensionUiStore } from '@/stores/extensionUi'
import { sessionPanes, useLayoutStore } from '@/stores/layout'
import { AgentsWorkingChip } from './BackgroundWorkIndicator'
import fixture from './__fixtures__/subagent-workflow.json'

/* The phone's current work: nothing when idle, one line that opens Subagents when not. */

let root: Root
let el: HTMLDivElement
beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  useLayoutStore.setState({ bySession: {} })
  useChatStore.setState({ sessions: {} })
  useChatStore.getState().ensure('lane')
  useExtensionUiStore.setState({ widgets: {}, subagentSnapshots: {} })
  el = document.createElement('div')
  document.body.append(el)
  root = createRoot(el)
})
afterEach(() => {
  act(() => root.unmount())
  el.remove()
})

function publish(payload: unknown): void {
  act(() =>
    useExtensionUiStore.setState({
      widgets: {
        lane: {
          'subagent-async': {
            placement: 'aboveEditor',
            lines: [`PI_SUBAGENT_ASYNC_JSON:${JSON.stringify(payload)}`],
          },
        },
      },
    }),
  )
}
const render = (): void => act(() => root.render(<AgentsWorkingChip sessionId="lane" />))
const chip = (): HTMLButtonElement | null =>
  el.querySelector('[data-testid="agents-working-chip"] button')

it('renders nothing while no agent works, even with a recorded delegation', () => {
  render()
  expect(el.innerHTML).toBe('')
  const chat = useChatStore.getState().sessions.lane!
  act(() =>
    useChatStore.setState({
      sessions: {
        lane: {
          ...chat,
          tools: {
            done: {
              toolCallId: 'done',
              toolName: 'subagent',
              argsText: '',
              args: { agent: 'scout', task: 'Find callers' },
              status: 'done',
              startedAt: 1,
              endedAt: 2,
              output: null,
            },
          },
        },
      },
    }),
  )
  expect(el.innerHTML).toBe('')
})

it('says how many agents work and who needs you, and opens the Subagents pane', () => {
  publish(fixture.snapshot)
  render()
  expect(chip()?.textContent).toBe('2 agents working · 1 needs you')
  expect(el.querySelector('[role="status"]')?.textContent).toBe('2 agents working · 1 needs you')
  act(() => chip()!.click())
  expect(sessionPanes(useLayoutStore.getState(), 'lane').pane).toBe('subagents')
})
