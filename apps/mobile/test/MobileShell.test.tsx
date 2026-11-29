import { act } from 'react'
import { Dimensions, Keyboard, StyleSheet } from 'react-native'
import { createRoot } from 'test-renderer'
import { MobileShell } from '../src/ui/MobileShell'
import { fixtureData } from '../src/ui/fixture'
import { MobileActionError, type Lane, type MobileShellProps } from '../src/ui/model'

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const first = fixtureData.lanes[0]!
const machine = fixtureData.machines[0]!
const lane: Lane = {
  ...first,
  commands: [
    'review',
    'steer',
    'followUp',
    'stop',
    'model',
    'thinking',
    'releaseControl',
    'openTerminal',
    'terminalInput',
    'saveFile',
  ],
  canAttach: true,
  messages: [
    {
      id: 'tool',
      role: 'tool',
      title: 'Read',
      status: 'running',
      text: 'src/LaneHeader.tsx',
      detail: 'Line 1',
    },
  ],
  reviews: [
    {
      id: 'approval-1',
      title: 'Write file?',
      detail: 'Write proposed changes into src/LaneHeader.tsx.',
      canDecide: true,
    },
  ],
  thinking: {
    value: 'low',
    options: [
      { id: 'low', name: 'Low' },
      { id: 'high', name: 'High' },
    ],
  },
  model: {
    value: 'a',
    options: [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
    ],
  },
  files: [{ id: 'file', path: 'Readme', text: 'A', revision: 'v1' }],
  terminals: [{ id: 'term-1', title: 'Shell 1', output: 'Ready', canInput: true }],
  artifacts: [
    {
      id: 'art',
      title: 'Page',
      versions: [{ id: 'v1', source: '<script>fetch("https://example.invalid")</script>' }],
    },
  ],
  subagents: [{ id: 'run', title: 'Review files', status: 'running', detail: 'Read 2 files' }],
}
function setup() {
  const root = createRoot(),
    clear = jest.fn(),
    watchLane = jest.fn(() => clear),
    dispatch = jest.fn(async () => {})
  let props: MobileShellProps = {
    contextLabel: 'UI test',
    contextDescription: 'No Host connected.',
    onSend: jest.fn(async () => {}),
    onCreate: jest.fn(async () => lane.key),
    actions: {
      watchLane,
      lane: dispatch,
      pickAttachment: jest.fn(async () => ({ id: '1', name: 'notes.txt' })),
    },
    data: {
      ...fixtureData,
      machines: [machine],
      lanes: [lane],
      notices: [
        {
          id: 'n',
          unread: true,
          title: 'Review requested',
          detail: 'Test request',
          laneKey: lane.key,
          reviewId: 'approval-1',
        },
      ],
    },
  }
  async function render(change?: Partial<MobileShellProps>) {
    props = { ...props, ...change }
    await act(async () => root.render(<MobileShell {...props} />))
  }
  const find = (label: string) =>
    root.container.queryAll((n) => n.props.accessibilityLabel === label)[0]
  const text = () =>
    root.container
      .queryAll(() => true)
      .flatMap((n) => n.children.filter((c) => typeof c === 'string'))
      .join(' ')
  const press = async (label: string) => {
    const target = find(label)
    expect(target).toBeDefined()
    await act(async () => target!.props.onClick({}))
  }
  const change = async (label: string, value: string) => {
    const target = find(label)
    expect(target).toBeDefined()
    await act(async () => target!.props.onChangeText(value))
  }
  async function open() {
    await press(
      [lane.title, lane.subtitle, `${machine.name} · ${machine.folders[0]!.name}`].join(', '),
    )
  }
  return {
    root,
    render,
    press,
    change,
    text,
    find,
    open,
    watchLane,
    clear,
    dispatch,
    get props() {
      return props
    },
    close: () => act(async () => root.unmount()),
  }
}

test('diff navigation dismisses the keyboard, keeps per-lane drafts and returns one screen at a time', async () => {
  const ui = setup(),
    dismiss = jest.spyOn(Keyboard, 'dismiss')
  await ui.render()
  await ui.open()
  await ui.change('Message', 'not sent yet')
  await ui.press(`${lane.title}, lane details`)
  expect(dismiss).toHaveBeenCalled()
  await ui.press('Changes')
  await ui.press(first.changes[0]!.path)
  expect(ui.text()).toContain('@@ -12')
  expect(ui.watchLane).toHaveBeenLastCalledWith(lane.key, 'Changes', first.changes[0]!.path)
  await ui.press('Back')
  expect(ui.text()).not.toContain('@@ -12')
  await ui.press('Back')
  await ui.press('Back')
  expect(ui.find('Message')?.props.value).toBe('not sent yet')
  expect(ui.clear).toHaveBeenCalled()
  await ui.close()
  dismiss.mockRestore()
})

test('attachment permission refusal preserves the draft; later selection is submitted as an opaque handle', async () => {
  const ui = setup(),
    pick = jest
      .fn()
      .mockRejectedValueOnce(new MobileActionError('File permission denied.'))
      .mockResolvedValue({ id: 'f1', name: 'notes.txt' })
  await ui.render({ actions: { ...ui.props.actions, pickAttachment: pick } })
  await ui.open()
  await ui.change('Message', 'read this')
  await ui.press('Attach file')
  expect(ui.text()).toContain('File permission denied.')
  expect(ui.find('Message')?.props.value).toBe('read this')
  await ui.press('Attach file')
  expect(ui.text()).toContain('Remove notes.txt')
  await ui.press('Send message')
  expect(ui.props.onSend).toHaveBeenCalledWith(lane.key, 'read this', [
    { id: 'f1', name: 'notes.txt' },
  ])
  expect(ui.find('Message')?.props.value).toBe('')
  await ui.close()
})
test('offline blocks sends, reviews and stale capabilities; reading never takes control', async () => {
  const ui = setup()
  await ui.render({ data: { ...ui.props.data, machines: [{ ...machine, online: false }] } })
  await ui.open()
  expect(ui.text()).toContain('Machine offline')
  expect(ui.find('Send message')).toBeUndefined()
  await ui.press('Review · Write file?')
  await ui.press('Approve')
  expect(ui.dispatch).not.toHaveBeenCalled()
  await ui.press('Back')
  await ui.press(`${lane.title}, lane details`)
  expect(ui.text()).toContain('Controller changes unavailable')
  await ui.close()
})
test.each(['Approve', 'Deny'])(
  'inbox reviews the exact request before %s, disables a second decision',
  async (decision) => {
    const ui = setup()
    await ui.render()
    await ui.press('Inbox · 1')
    await ui.press('Review')
    expect(ui.text()).toContain(lane.reviews![0]!.detail)
    await ui.press(decision)
    await ui.press(decision)
    expect(ui.dispatch).toHaveBeenCalledTimes(1)
    expect(ui.dispatch).toHaveBeenCalledWith(lane.key, {
      type: 'review',
      reviewId: 'approval-1',
      decision: decision.toLowerCase(),
    })
    await ui.close()
  },
)
test('stream patches replace stable rows and preserve expansion; steer, follow-up and stop dispatch distinct intents', async () => {
  const ui = setup()
  await ui.render({ data: { ...ui.props.data, lanes: [{ ...lane, streaming: true }] } })
  await ui.open()
  await ui.press('Read · running')
  expect(ui.text()).toContain('Line 1')
  await ui.render({
    data: {
      ...ui.props.data,
      lanes: [
        {
          ...lane,
          streaming: true,
          messages: [
            { ...lane.messages[0]!, status: 'done', detail: 'Line 2' },
            { id: 'reply', role: 'assistant', text: 'Partial reply' },
          ],
        },
      ],
    },
  })
  expect(ui.text()).toContain('Line 2')
  expect(ui.text()).toContain('Partial reply')
  expect(ui.text()).not.toContain('Line 1')
  await ui.change('Message', 'wait')
  await ui.press('Steer')
  await ui.press('Queue follow-up')
  await ui.change('Message', 'then summarize')
  await ui.press('Follow-up')
  await ui.press('Stop turn')
  expect(ui.dispatch.mock.calls).toEqual([
    [lane.key, { type: 'steer', text: 'wait' }],
    [lane.key, { type: 'followUp', text: 'then summarize' }],
    [lane.key, { type: 'stop' }],
  ])
  await ui.close()
})
test('model, thinking, release and confirmed takeover respect the published options', async () => {
  const ui = setup()
  await ui.render()
  await ui.open()
  await ui.press(`${lane.title}, lane details`)
  await ui.press('B')
  await ui.press('High')
  await ui.press('Release control')
  await ui.render({ data: { ...ui.props.data, lanes: [{ ...lane, commands: ['takeControl'] }] } })
  await ui.press('Take control')
  expect(ui.dispatch).toHaveBeenCalledTimes(3)
  await ui.press('Confirm take control')
  expect(ui.dispatch.mock.calls).toEqual([
    [lane.key, { type: 'model', value: 'b' }],
    [lane.key, { type: 'thinking', value: 'high' }],
    [lane.key, { type: 'releaseControl' }],
    [lane.key, { type: 'takeControl' }],
  ])
  await ui.close()
})
test('file writes carry the read revision; terminal input is explicit and artifact source remains inert', async () => {
  const ui = setup()
  await ui.render()
  await ui.open()
  await ui.press(`${lane.title}, lane details`)
  await ui.press('Files')
  await ui.press('Readme')
  await ui.press('Edit file')
  await ui.change('File contents', 'Revised')
  await ui.press('Save')
  expect(ui.dispatch).toHaveBeenCalledWith(lane.key, {
    type: 'saveFile',
    id: 'file',
    text: 'Revised',
    revision: 'v1',
  })
  await ui.press('Back')
  await ui.press('Back')
  await ui.press('Terminal')
  await ui.press('Shell 1')
  await ui.change('Terminal input', 'pwd')
  await ui.press('Send line')
  expect(ui.dispatch).toHaveBeenCalledWith(lane.key, {
    type: 'terminalInput',
    id: 'term-1',
    input: 'pwd\r',
  })
  await ui.press('Back')
  await ui.press('Back')
  await ui.press('Artifacts')
  await ui.press('Page')
  expect(ui.text()).toContain(lane.artifacts![0]!.versions[0]!.source)
  expect(ui.root.container.queryAll((n) => /webview|iframe|image/i.test(n.type))).toHaveLength(0)
  await ui.press('Back')
  await ui.press('Back')
  await ui.press('Subagents')
  await ui.press('Review files · running')
  expect(ui.text()).toContain('Read 2 files')
  await ui.close()
})
test.each([
  [320, 1, '25%'],
  [393, 1, '25%'],
  [320, 2, '50%'],
  [393, 2, '50%'],
] as const)(
  'at %ipx and font scale %s the four tabs remain reachable (%s width)',
  async (width, fontScale, expected) => {
    const ui = setup(),
      dims = jest
        .spyOn(Dimensions, 'get')
        .mockReturnValue({ width, height: 780, fontScale, scale: 1 })
    await ui.render()
    const tabs = ui.root.container.queryAll((n) => n.props.accessibilityRole === 'tab')
    expect(tabs).toHaveLength(4)
    for (const t of tabs)
      expect(StyleSheet.flatten(t.props.style)).toEqual(
        expect.objectContaining({ width: expected, minHeight: 44 }),
      )
    await ui.press('Settings')
    expect(ui.text()).toContain('Device notifications unavailable.')
    await ui.close()
    dims.mockRestore()
  },
)
test('search keeps its query on back from a lane; a settings permission denial has a visible retry', async () => {
  const ui = setup(),
    permission = jest
      .fn()
      .mockRejectedValueOnce(new MobileActionError('Notifications denied in device settings.'))
      .mockResolvedValue(undefined)
  await ui.render({ actions: { ...ui.props.actions, notificationPermission: permission } })
  await ui.press('Search lanes and pages')
  await ui.change('Search lanes and pages', 'compact')
  await ui.press(`${lane.title} · ${machine.name}`)
  await ui.press('Back')
  expect(ui.find('Search lanes and pages')?.props.value).toBe('compact')
  await ui.change('Search lanes and pages', 'Settings')
  await ui.press('Settings')
  await ui.press('Notification permission')
  expect(ui.text()).toContain('Notifications denied in device settings.')
  await ui.press('Notification permission')
  expect(permission).toHaveBeenCalledTimes(2)
  expect(ui.text()).not.toContain('Notifications denied in device settings.')
  await ui.close()
})

test('suspends the active read while offline and subscribes again when that machine returns', async () => {
  const ui = setup()
  await ui.render()
  await ui.open()
  const data = ui.props.data
  expect(ui.watchLane).toHaveBeenCalledTimes(1)
  await ui.render({ data: { ...data, machines: [{ ...machine, online: false }] } })
  expect(ui.clear).toHaveBeenCalledTimes(1)
  await ui.render({ data })
  expect(ui.watchLane).toHaveBeenCalledTimes(2)
  expect(ui.watchLane).toHaveBeenLastCalledWith(lane.key, 'Chat', undefined)
  await ui.close()
})

test('Machines scopes its lane list and Library filters machine-owned items without losing page selection', async () => {
  const ui = setup(),
    data = {
      ...ui.props.data,
      machines: fixtureData.machines,
      library: {
        ...fixtureData.library,
        Routines: [
          { id: 's', machineId: machine.id, title: 'Studio routine', detail: 'Studio only' },
          { id: 'b', machineId: 'bee', title: 'Bee routine', detail: 'Bee only' },
        ],
      },
    }
  await ui.render({ data })
  await ui.press('Machines')
  await ui.press(`${machine.name}, ${machine.status}, open lanes`)
  expect(ui.text()).toContain(`${machine.name} · ${machine.status}`)
  await ui.press('Library')
  await ui.press('Routines')
  await ui.press('Studio')
  expect(ui.text()).toContain('Studio routine')
  expect(ui.text()).not.toContain('Bee routine')
  await ui.press('Studio routine')
  expect(ui.text()).toContain('Studio only')
  await ui.press('Machines')
  await ui.press('Library')
  expect(ui.find('Routines')?.props.accessibilityState.selected).toBe(true)
  await ui.close()
})

test('large diff pages preserve the remaining source, including text that crosses the page boundary', async () => {
  const ui = setup(),
    patch = '+' + 'a'.repeat(8190) + '🌱\n+end'
  await ui.render({
    data: { ...ui.props.data, lanes: [{ ...lane, changes: [{ path: 'large', patch }] }] },
  })
  await ui.open()
  await ui.press(`${lane.title}, lane details`)
  await ui.press('Changes')
  await ui.press('large')
  expect(ui.text()).not.toContain('🌱')
  expect(ui.text()).not.toContain('end')
  await ui.press('Next page')
  expect(ui.text()).toContain('🌱')
  expect(ui.text()).toContain('+end')
  await ui.close()
})
