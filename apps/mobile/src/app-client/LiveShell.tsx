import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { inspectRun, mergeAgents } from './subagents'
import { parseRemoteLaneKey } from '@phosphor/shared/remote-host'
import { MobileShell } from '../ui/MobileShell'
import { MobileActionError, type MobileActions } from '../ui/model'
import type { MobileClient, MobileSnapshot } from '../data/mobile-client'
import type { NativeRuntime } from '../native/runtime'
import type { Session } from './session'
import { type navigationHint, verifiedHint } from './links'
import { useLaneSurface } from './useLaneSurface'
import { readKey, useRead, catalogs, laneRead } from './reads'
import { bindCommands, changed } from './commands'
import { project } from './project'
import { attachmentPicker, pickerAvailable } from './picker'

interface Props {
  runtime: NativeRuntime
  session: Session
  client: MobileClient
  clientId: string
  revision: number
  message: string
  hint: ReturnType<typeof navigationHint>
}
export function LiveShell({ runtime, session, client, clientId, revision, message, hint }: Props) {
  const snap = useSyncExternalStore(client.subscribe, client.getSnapshot),
    surface = useLaneSurface(client)
  const [local, bump] = useState(0),
    reload = () => bump((v) => v + 1)
  const prefix = readKey(snap, revision) + ':' + local,
    all = useRead(prefix + ':' + (hint?.inbox ?? 0), () => catalogs(client, snap))?.value
  const data = project(snap, clientId, all, pickerAvailable),
    route = surface.route,
    row = data.lanes.find((l) => l.key === route?.key)
  usePaneData(runtime, client, snap, prefix, surface, row)
  const watchLibrary = useLibrarySource(client, prefix, data, route, row)
  const active = () =>
    session.active() &&
    session.snapshot().client === client &&
    runtime.account.session()?.clientId === clientId
  const picker = useMemo(
    () =>
      attachmentPicker(
        runtime.identity.randomUUID,
        () => session.scope.current() && runtime.account.session()?.clientId === clientId,
      ),
    [session, runtime, clientId],
  )
  const { reviewGuard, watchReviewSurface } = useReviewSurface()
  const commands = bindCommands({
    reviewGuard,
    client,
    snapshot: snap,
    data,
    runtime,
    catalogs: all,
    active,
    picker,
    reload,
    terminal: surface.terminal,
  })
  const device = useDeviceActions(runtime, session, clientId, data.lanes)
  const actions: MobileActions = {
    ...device.actions,
    ...commands,
    watchLane: surface.watch,
    watchReviewSurface,
    watchLibrary,
    pickAttachment: pickerAvailable ? picker.pick : undefined,
    refresh: session.refresh,
  }
  data.notificationStatus = device.notificationStatus
  data.settings = device.settings
  return (
    <MobileShell
      data={data}
      navigationHint={verifiedHint(hint, data)}
      contextLabel={runtime.account.state().status === 'signed-in' ? 'Signed in' : 'Account'}
      contextDescription={message}
      actions={actions}
      onCreate={commands.create}
      onSend={commands.send}
    />
  )
}
import type { Lane, MobileSetting } from '../ui/model'
function useDeviceActions(
  runtime: NativeRuntime,
  session: Session,
  clientId: string,
  lanes: readonly Lane[],
) {
  const [enabled, setEnabled] = useState(false),
    [push, setPush] = useState('Not enabled.')
  const running = lanes.filter((l) => l.state === 'working').length,
    waiting = lanes.filter((l) => l.state === 'attention').length
  useEffect(() => {
    runtime.laneActivity.show({ running, waiting }, enabled && session.active())
  }, [runtime, session, running, waiting, enabled])
  useEffect(() => () => runtime.laneActivity.end(), [runtime])
  const settings: MobileSetting[] = runtime.activitySupported()
    ? [
        {
          id: 'laneActivity',
          title: 'Lock screen lane counts',
          detail: 'This session only. Shows counts, never lane names.',
          value: enabled ? 'on' : 'off',
          options: [
            { id: 'off', name: 'Off' },
            { id: 'on', name: 'On' },
          ],
        },
      ]
    : []
  const actions: MobileActions = {
    signOut: () => {
      if (!session.scope.current()) changed()
      return runtime.account.signOut()
    },
    setting: async (id, value) => {
      if (
        !session.active() ||
        !settings.some((s) => s.id === id && s.options.some((o) => o.id === value))
      )
        changed()
      setEnabled(value === 'on')
    },
    notificationPermission: runtime.config.nativePush
      ? async () => {
          const scoped = runtime.scope(
            () => session.active() && runtime.account.session()?.clientId === clientId,
          )
          if (!scoped.current()) changed()
          const result = await scoped.push.enable()
          if (!scoped.current()) changed()
          setPush(result)
          if (result !== 'registered')
            throw new MobileActionError('Push registration not confirmed.')
        }
      : undefined,
  }
  return {
    actions,
    settings,
    notificationStatus: runtime.config.nativePush
      ? push
      : 'Device push relay unavailable in this build.',
  }
}

function useLibrarySource(
  client: MobileClient,
  prefix: string,
  data: ReturnType<typeof project>,
  route: ReturnType<typeof useLaneSurface>['route'],
  row: Lane | undefined,
) {
  const [expanded, setExpanded] = useState<string>(),
    watchLibrary = useCallback((id: string) => {
      setExpanded(id)
      return () => setExpanded(undefined)
    }, [])
  const itemId = route?.pane === 'Artifacts' ? route.item : expanded
  const artifact = data.library.Artifacts.find(
    (a) => a.id === itemId && (route?.pane !== 'Artifacts' || a.laneKey === row?.key),
  )
  const skill = data.library.Skills.find((a) => a.id === expanded)
  const source = useRead(
    artifact?.revision ? JSON.stringify([prefix, artifact.id, artifact.revision]) : null,
    () =>
      client.resources.artifactVersions(artifact!.machineId!, artifact!.id, artifact!.revision!),
  )
  if (artifact?.artifact) {
    artifact.artifact.versions = source?.value ?? []
    if (row?.artifacts)
      row.artifacts = row.artifacts.map((a) => (a.id === artifact.id ? artifact.artifact! : a))
    if (source?.failed) artifact.detail += ' · Source unavailable.'
  }
  const skillText = useRead(skill ? JSON.stringify([prefix, skill.id]) : null, () =>
    client.resources.skill(skill!.machineId!, skill!.title, 'SKILL.md'),
  )
  if (skill && skillText?.value && !skillText.value.binary)
    skill.detail += '\n\n' + skillText.value.content
  return watchLibrary
}

function usePaneData(
  runtime: NativeRuntime,
  client: MobileClient,
  snap: MobileSnapshot,
  prefix: string,
  surface: ReturnType<typeof useLaneSurface>,
  row: Lane | undefined,
) {
  const route = surface.route,
    ids = route && parseRemoteLaneKey(route.key)
  const paneKey =
    row && ids && route ? JSON.stringify([prefix, row.key, route.pane, route.item]) : null
  const pane = useRead(paneKey, () =>
    laneRead(client, ids!.hostId, ids!.laneId, route!.pane, route!.item),
  )
  const run =
    route?.pane === 'Subagents' ? row?.subagents?.find((a) => a.id === route.item) : undefined
  const inspection = useRead(run && paneKey ? paneKey + ':inspect' : null, (signal) =>
    inspectRun(client, ids!.hostId, ids!.laneId, run!.id, runtime.identity.randomUUID(), signal),
  )
  if (row && route) {
    if (route.pane === 'Subagents')
      mergeAgents(
        row,
        pane?.value?.subagents,
        run?.id,
        inspection?.failed ? 'Inspection unavailable.' : inspection?.value,
      )
    else Object.assign(row, pane?.value)
    if (!pane || pane.failed)
      row.paneStatus = {
        ...row.paneStatus,
        [route.pane]: pane?.failed ? 'Host read unavailable.' : 'Reading…',
      }
    row.terminals = surface.terminalRows(
      row,
      snap.hosts.find((h) => h.id === row.machineId)?.view?.connectionToken,
    )
  }
}

function useReviewSurface() {
  const mounted = useRef<{ laneKey?: string; id?: string }>(undefined)
  const watchReviewSurface = useCallback((laneKey?: string, id?: string) => {
    const page = { laneKey, id }
    mounted.current = page
    return () => {
      if (mounted.current === page) mounted.current = undefined
    }
  }, [])
  function reviewGuard(laneKey?: string, id?: string) {
    const page = mounted.current
    return () => {
      if (!page || page !== mounted.current || page.laneKey !== laneKey || page.id !== id) changed()
    }
  }
  return { watchReviewSurface, reviewGuard }
}
