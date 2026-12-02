import { useMachineCataloguesStore } from '@/stores/machineCatalogues'
import { useRemoteLanesStore as remoteSelection } from '@/stores/remoteLanes'
// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { SKILL_CATALOG } from '@shared/skillsCatalog'
import { useSkillsStore } from '@/stores/skills'
import { SkillsPage } from './SkillsPage'
import { PromptHost } from '@/components/PromptHost'
import { usePromptStore } from '@/stores/prompt'

vi.mock('@/components/markdown/Markdown', () => ({ Markdown: () => null }))
const container = document.createElement('div')
const root = createRoot(container)
const refreshSkills = useSkillsStore.getState().refresh
beforeEach(() => {
  useSkillsStore.setState({ refresh: refreshSkills })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  useMachineCataloguesStore.setState({ catalogues: {} })
  usePromptStore.setState({ requests: [] })
})
afterEach(() => {
  remoteSelection.setState({ filter: 'local' })
  act(() => root.render(null))
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function render(): Promise<ReturnType<typeof vi.fn>> {
  const invoke = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('phosphor', { invoke })
  vi.spyOn(useSkillsStore.getState(), 'refresh').mockResolvedValue(undefined)
  useSkillsStore.setState({ tab: 'discover', selectedDir: null, byWorkspace: {} })
  await act(async () => root.render(<SkillsPage workspacePath="/repo" />))
  return invoke
}

function button(label: string): HTMLButtonElement {
  return [...container.querySelectorAll('button')].find(
    (node) => node.getAttribute('aria-label') === label || node.textContent === label,
  )!
}

it('shows evidence limits, filters by outcome, and never installs an external plugin', async () => {
  const invoke = await render()
  expect(container.textContent).toContain('not a measured gain for this skill')
  expect(container.querySelectorAll('article')).toHaveLength(SKILL_CATALOG.length)
  await act(async () => button('Audit & verify').click())
  expect(button('Audit & verify').getAttribute('aria-pressed')).toBe('true')
  expect(container.querySelectorAll('article')).toHaveLength(1)
  expect(container.textContent).toContain('Precision is not reported')
  expect(container.querySelector('[aria-label^="Add "]')).toBeNull()
  await act(async () => button('Read evaluation ↗').click())
  expect(invoke).toHaveBeenCalledWith(
    'app:openExternal',
    expect.stringContaining('trailofbits.com'),
  )
  expect(invoke).not.toHaveBeenCalledWith('skills:install', expect.anything(), expect.anything())
})

it('keeps installation behind review and surfaces failures without pretending success', async () => {
  const invoke = await render()
  const add = button('Add react-best-practices')
  expect(add.closest('details')?.open).toBe(false)
  invoke.mockRejectedValueOnce(new Error('Download failed'))
  await act(async () => add.click())
  expect(invoke).toHaveBeenCalledWith('skills:install', 'vercel-react', 'react-best-practices')
  expect(container.textContent).toContain('Download failed')
  expect(add.disabled).toBe(false)
  invoke.mockResolvedValueOnce(undefined)
  await act(async () => add.click())
  expect(useSkillsStore.getState().refresh).toHaveBeenCalledWith('/repo')
  expect(container.textContent).not.toContain('Download failed')
})

it('keeps every offering pinned and external plugins outside the installer allowlist', () => {
  expect(new Set(SKILL_CATALOG.map((entry) => entry.id)).size).toBe(SKILL_CATALOG.length)
  for (const library of SKILL_CATALOG) {
    expect(library.sha).toMatch(/^[a-f0-9]{40}$/)
    if (library.offering) {
      expect(library.offering.evidenceUrl).toMatch(/^https:\/\//)
      expect(library.offering.caveat).not.toBe('')
      expect(library.skills.length === 0).toBe(!!library.offering.external)
    }
  }
})

function hostSkillFixture() {
  const hostId = '00000000-0000-4000-8000-000000000001'
  const workspacePath = `host:${hostId}/machine`
  const invoke = vi
    .fn()
    .mockImplementation(async (channel) =>
      channel === 'hosts:skills'
        ? useSkillsStore.getState().byWorkspace[workspacePath]
        : { content: 'skill text', binary: false, size: 10 },
    )
  vi.stubGlobal('phosphor', { invoke })
  useSkillsStore.setState({
    tab: 'discover',
    selectedDir: null,
    byWorkspace: {
      [workspacePath]: {
        skills: [
          {
            name: 'remote-skill',
            description: 'Remote skill',
            dir: `${workspacePath}/skill:remote-skill`,
            scope: 'user',
            source: 'host',
            origin: 'top-level',
            writable: false,
            borrowed: false,
            draft: false,
            files: [
              { path: 'SKILL.md', size: 10 },
              { path: 'references/guide.md', size: 1014 },
            ],
            totalSize: 1024,
            warnings: [],
          },
        ],
        probe: 'rpc',
        userRoot: workspacePath,
      },
    },
  })
  return { hostId, workspacePath, invoke }
}
it('keeps remote skills read-only, gates capability and never offers local installation', async () => {
  const useRemoteLanesStore = remoteSelection
  const { hostId, workspacePath, invoke } = hostSkillFixture()
  useRemoteLanesStore.setState({ hosts: {}, filter: hostId })
  await act(async () => root.render(<SkillsPage workspacePath={workspacePath} />))
  expect(container.textContent).toContain('Machine not connected. Wait for reconnection.')
  const host = {
    connectionToken: 'test-connection-1',
    state: 'ready' as const,
    capabilities: ['skills.read'] as const,
    repositories: [],
    lanes: [],
  }
  await act(async () =>
    useRemoteLanesStore.setState({
      hosts: { [hostId]: { ...host, capabilities: [...host.capabilities] } },
    }),
  )
  expect(container.textContent).toContain('Remote skill')
  expect(container.textContent).not.toContain('Discover')
  expect(container.textContent).not.toContain('New skill')
  expect(container.textContent).not.toContain('Upload')
  // Spelled as Host Files' and Machine files' tag.
  expect(container.textContent).toContain('Read only')
  await act(async () => useSkillsStore.getState().select(`${workspacePath}/skill:remote-skill`))
  expect(invoke).toHaveBeenCalledWith(
    'skills:readFile',
    `${workspacePath}/skill:remote-skill`,
    'SKILL.md',
  )
  for (const label of ['Delete', 'Edit', 'Publish', 'Update'])
    expect(container.textContent).not.toContain(label)
  // The Host's files, with real sizes; never the made-up skill path.
  expect(container.textContent).toContain('2 files · 1.0 KB')
  expect(container.textContent).not.toContain('skill:remote-skill')
  await act(async () => button('Files').click())
  expect(container.textContent).toContain('references')
  await act(async () => button('references/guide.md').click())
  expect(invoke).toHaveBeenCalledWith(
    'skills:readFile',
    `${workspacePath}/skill:remote-skill`,
    'references/guide.md',
  )
  await act(async () => button('Files').click())
  await act(async () => button('SKILL.md').click())
  await act(async () =>
    useRemoteLanesStore.setState({
      hosts: {
        [hostId]: {
          ...host,
          ops: true,
          configFiles: true,
          capabilities: ['skills.read', 'sessions.control', 'machine.configure'],
        },
      },
    }),
  )
  await act(async () => button('Source').click())
  await act(async () => button('Edit source').click())
  invoke.mockResolvedValueOnce({ status: 'ok', text: 'Edited.', applies: 'reload' })
  await act(async () => button('Save source').click())
  expect(invoke).toHaveBeenCalledWith(
    'ops:run',
    { kind: 'remote', hostId },
    {
      op: 'skill.edit',
      args: { scope: 'user', name: 'remote-skill', file: 'SKILL.md', content: 'skill text' },
    },
  )
  expect(container.textContent).not.toContain('Undo')
  // Export keeps a copy on this device, so a read-only Host skill offers it too.
  expect(container.textContent).toContain('Export')
  await act(async () => useRemoteLanesStore.setState({ hosts: {} }))
  expect(container.textContent).toContain('Machine not connected. Wait for reconnection.')
})

it('switches to machine-wide skills and shows that machines models/providers without local calls', async () => {
  const { useRemoteLanesStore } = await import('@/stores/remoteLanes')
  const { useMachinePagesStore } = await import('@/stores/machinePages')
  const { useSessionsStore } = await import('@/stores/sessions')
  const { mockRemoteHosts, MOCK_HOST_ID } = await import('@/dev/mockRemoteLanes')
  useMachinePagesStore.setState({ skillsMachine: null })
  useSessionsStore.setState({ live: {}, activeSessionId: null })
  const host = mockRemoteHosts[MOCK_HOST_ID]
  if (!host) throw new Error('Missing host')
  useRemoteLanesStore.setState({
    hosts: { [MOCK_HOST_ID]: { ...host, capabilities: ['skills.read'] } },
  })
  const invoke = vi.fn(async (method: string) =>
    method === 'hosts:skills'
      ? { skills: [], probe: 'rpc', userRoot: 'opaque' }
      : method === 'hosts:models'
        ? { models: [{ id: 'm', name: 'Host model', provider: 'p', reasoning: false }] }
        : [{ id: 'p', name: 'Host provider', status: 'ready' }],
  )
  vi.stubGlobal('phosphor', { invoke })
  await act(async () => root.render(<SkillsPage workspacePath="/repo" />))
  Element.prototype.scrollIntoView = vi.fn()
  const picker = container.querySelector<HTMLButtonElement>('button[aria-label="Machine"]')
  expect(picker?.textContent).toContain('This computer')
  await act(async () => picker?.click())
  const hostOption = [...container.querySelectorAll<HTMLButtonElement>('[role=option]')].find((o) =>
    o.textContent?.includes(MOCK_HOST_ID),
  )
  await act(async () => hostOption?.click())
  expect(container.textContent).toContain('Host model')
  expect(container.textContent).toContain('Host provider: Signed in')
  expect(
    invoke.mock.calls.map(([channel]) => channel).filter((c) => c.startsWith('hosts:')),
  ).toEqual(['hosts:skills', 'hosts:models', 'hosts:providers'])
  expect(container.textContent).not.toContain('Upload')
  useMachinePagesStore.setState({ skillsMachine: null })
})

it('does not restart a delayed catalogue on unchanged periodic snapshots', async () => {
  const { useRemoteLanesStore } = await import('@/stores/remoteLanes')
  const { useMachinePagesStore } = await import('@/stores/machinePages')
  const { mockRemoteHosts, MOCK_HOST_ID } = await import('@/dev/mockRemoteLanes')
  useMachinePagesStore.setState({ skillsMachine: MOCK_HOST_ID })
  const host = mockRemoteHosts[MOCK_HOST_ID]!
  useRemoteLanesStore.setState({
    hosts: { [MOCK_HOST_ID]: { ...host, capabilities: ['skills.read'] } },
  })
  let finish!: (value: unknown) => void
  const invoke = vi.fn().mockImplementation(async (method) => {
    if (method === 'hosts:skills')
      return new Promise((resolve) => {
        finish = resolve
      })
    if (method === 'hosts:models')
      return { models: [{ id: 'm', name: 'Delayed model', provider: 'p', reasoning: false }] }
    return [{ id: 'p', name: 'Provider', status: 'ready' }]
  })
  vi.stubGlobal('phosphor', { invoke })
  await act(async () => root.render(<SkillsPage workspacePath="/repo" />))
  const first = finish
  for (let tick = 0; tick < 3; tick++)
    await act(async () => {
      useRemoteLanesStore.setState({ hosts: structuredClone(useRemoteLanesStore.getState().hosts) })
    })
  await act(async () => first({ skills: [], probe: 'rpc', userRoot: 'opaque' }))
  expect(container.textContent).toContain('Delayed model')
  expect(invoke).toHaveBeenCalledTimes(3)
  useMachinePagesStore.setState({ skillsMachine: null })
})

it('reloads after a coalesced ready-to-ready reconnect and ignores the old failure', async () => {
  const { useRemoteLanesStore } = await import('@/stores/remoteLanes')
  const { useMachinePagesStore } = await import('@/stores/machinePages')
  const { useMachineCataloguesStore } = await import('@/stores/machineCatalogues')
  const { mockRemoteHosts, MOCK_HOST_ID } = await import('@/dev/mockRemoteLanes')
  useMachinePagesStore.setState({ skillsMachine: MOCK_HOST_ID })
  useRemoteLanesStore.setState({
    hosts: { [MOCK_HOST_ID]: { ...mockRemoteHosts[MOCK_HOST_ID]!, capabilities: ['skills.read'] } },
  })
  let fail!: (error: Error) => void
  const invoke = vi
    .fn()
    .mockImplementation(async (method) => {
      if (method === 'hosts:skills') return { skills: [], probe: 'rpc', userRoot: 'opaque' }
      if (method === 'hosts:models')
        return { models: [{ id: 'm', name: 'Reconnected model', provider: 'p', reasoning: false }] }
      return [{ id: 'p', name: 'Provider', status: 'ready' }]
    })
    .mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject
        }),
    )
  vi.stubGlobal('phosphor', { invoke })
  await act(async () => root.render(<SkillsPage workspacePath="/repo" />))
  await act(async () => {
    useRemoteLanesStore.setState((s) => ({
      hosts: {
        ...s.hosts,
        [MOCK_HOST_ID]: { ...s.hosts[MOCK_HOST_ID]!, connectionToken: 'reconnected' },
      },
    }))
    fail(new Error('Connection closed.'))
  })
  expect(container.textContent).toContain('Reconnected model')
  expect(invoke.mock.calls.filter(([c]) => c === 'hosts:skills')).toHaveLength(2)
  expect(Object.values(useMachineCataloguesStore.getState().catalogues).some((c) => c.error)).toBe(
    false,
  )
  useMachinePagesStore.setState({ skillsMachine: null })
})

it.each([
  ['local', 'bee1', 'local'],
  ['bee1', 'local', 'bee1'],
])('Skills uses only the selected machine across %j', async (...sequence) => {
  const { useMachinePagesStore } = await import('@/stores/machinePages')
  useMachinePagesStore.setState({ skillsMachine: null })
  vi.stubGlobal('phosphor', {
    invoke: vi.fn().mockResolvedValue({ skills: [], probe: 'rpc', userRoot: 'opaque' }),
  })
  vi.spyOn(useSkillsStore.getState(), 'refresh').mockResolvedValue(undefined)
  for (const id of sequence) {
    await act(async () => {
      remoteSelection.getState().setFilter(id)
      root.render(<SkillsPage workspacePath="/repo" />)
    })
    if (id === 'local') {
      expect(container.textContent).toContain('This computer')
      expect(container.textContent).not.toContain('Not available on remote lanes yet.')
    } else {
      expect(container.querySelector('[aria-label=Machine]')?.textContent).toContain('bee1')
      expect(container.textContent).toContain('Machine not connected. Wait for reconnection.')
      expect(container.textContent).not.toContain('New skill')
    }
  }
})

const deletionDir = '/repo/.pi/skills/my-bundle'

async function renderDeletionDetail(): Promise<ReturnType<typeof vi.fn>> {
  const invoke = await render()
  invoke.mockResolvedValue({ content: '# Bundle', binary: false, size: 8 })
  await act(async () => {
    useSkillsStore.setState({
      selectedDir: deletionDir,
      byWorkspace: {
        '/repo': {
          skills: [
            {
              name: 'my-bundle',
              description: 'A bundle',
              dir: deletionDir,
              scope: 'project',
              source: 'scan',
              origin: 'top-level',
              writable: true,
              borrowed: false,
              draft: false,
              files: [{ path: 'SKILL.md', size: 8 }],
              totalSize: 8,
              warnings: [],
            },
          ],
          probe: 'scan',
          userRoot: '/agent/skills',
        },
      },
    })
    root.render(
      <>
        <SkillsPage workspacePath="/repo" />
        <PromptHost />
      </>,
    )
  })
  invoke.mockClear()
  vi.mocked(useSkillsStore.getState().refresh).mockClear()
  return invoke
}

function choiceButton(label: string): HTMLButtonElement {
  const match = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
    (node) => node.textContent === label,
  )
  expect(match, `dialog choice ${label}`).toBeDefined()
  return match!
}

it.each(['Cancel', 'Escape', 'backdrop'])(
  'does not delete on the initial click or %s dismissal',
  async (dismissal) => {
    const invoke = await renderDeletionDetail()
    await act(async () => {
      button('Delete').click()
      button('Delete').click()
    })
    expect(invoke).not.toHaveBeenCalledWith('skills:delete', deletionDir, '/repo')
    expect(usePromptStore.getState().requests).toHaveLength(1)
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('my-bundle')
    expect(choiceButton('Move to Trash')).toBeDefined()
    expect(button('Delete').disabled).toBe(true)
    await act(async () => {
      if (dismissal === 'Cancel') choiceButton('Cancel').click()
      else if (dismissal === 'Escape')
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      else document.querySelector<HTMLElement>('[data-modal-overlay]')!.click()
    })
    expect(usePromptStore.getState().requests).toHaveLength(0)
    expect(invoke).not.toHaveBeenCalledWith('skills:delete', deletionDir, '/repo')
    expect(useSkillsStore.getState().selectedDir).toBe(deletionDir)
    expect(useSkillsStore.getState().refresh).not.toHaveBeenCalled()
    expect(button('Delete').disabled).toBe(false)
  },
)

it('sends one confirmed delete and navigates back only after it succeeds', async () => {
  const invoke = await renderDeletionDetail()
  let finish!: () => void
  invoke.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  await act(async () => {
    button('Delete').click()
    button('Delete').click()
  })
  expect(usePromptStore.getState().requests).toHaveLength(1)
  await act(async () => {
    const confirm = choiceButton('Move to Trash')
    confirm.click()
    confirm.click()
  })
  expect(invoke).toHaveBeenCalledExactlyOnceWith('skills:delete', deletionDir, '/repo')
  expect(useSkillsStore.getState().selectedDir).toBe(deletionDir)
  expect(button('Delete').disabled).toBe(true)
  await act(async () => finish())
  expect(useSkillsStore.getState().selectedDir).toBeNull()
  expect(useSkillsStore.getState().refresh).toHaveBeenCalledExactlyOnceWith('/repo')
})

it('retains the detail and surfaces a failed Trash operation, allowing retry', async () => {
  const invoke = await renderDeletionDetail()
  invoke.mockRejectedValueOnce(new Error('Trash unavailable'))
  await act(async () => button('Delete').click())
  await act(async () => choiceButton('Move to Trash').click())
  expect(invoke).toHaveBeenCalledExactlyOnceWith('skills:delete', deletionDir, '/repo')
  expect(useSkillsStore.getState().selectedDir).toBe(deletionDir)
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('Trash unavailable')
  expect(useSkillsStore.getState().refresh).not.toHaveBeenCalled()
  expect(button('Delete').disabled).toBe(false)
  await act(async () => button('Delete').click())
  await act(async () => choiceButton('Move to Trash').click())
  expect(invoke).toHaveBeenCalledTimes(2)
  expect(useSkillsStore.getState().selectedDir).toBeNull()
})

it('characterizes the neutral Skills filter selection and styling', async () => {
  await render()
  expect(button('Discover').getAttribute('aria-pressed')).toBe('true')
  expect(button('Discover').className).toContain('bg-bg-secondary text-text font-medium')
  expect(button('Yours').getAttribute('aria-pressed')).toBe('false')
  await act(async () => button('Yours').click())
  expect(useSkillsStore.getState().tab).toBe('yours')
  expect(button('Yours').getAttribute('aria-pressed')).toBe('true')
  expect(button('Discover').getAttribute('aria-pressed')).toBe('false')
})

it('loads the owner skill catalogue instead of in-app skills for a default This Mac selection', async () => {
  const { hostId, workspacePath, invoke } = hostSkillFixture()
  remoteSelection.setState({
    filter: 'local',
    hosts: {
      [hostId]: {
        local: true,
        state: 'ready',
        capabilities: ['skills.read'],
        repositories: [],
        lanes: [],
        connectionToken: 'owner',
      },
    },
  })
  await act(async () => root.render(<SkillsPage workspacePath="/local" />))
  expect(invoke).toHaveBeenCalledWith('hosts:skills', hostId)
  expect(container.textContent).not.toContain('Upload')
  expect(useSkillsStore.getState().byWorkspace[workspacePath]).toBeDefined()
})
