import { useEffect } from 'react'
import { InboxPage, ReviewPage, SearchPage } from './InboxSearch'
import { KeyboardAvoidingView, Platform, StatusBar, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Back, LaneScreen } from './LaneScreen'
import type { MobileShellProps } from './model'
import { NewLane } from './NewLane'
import { ink, s } from './primitives'
import { TabPages } from './TabPages'
import { useDrafts } from './useDrafts'
import { useMobileNavigation, type Navigation } from './useMobileNavigation'

/** Mount under a SafeAreaProvider and key by account. This component imports no fixture. */
export function MobileShell({
  data,
  contextLabel,
  contextDescription,
  actions,
  onCreate,
  onSend,
  navigationHint,
}: MobileShellProps) {
  const insets = useSafeAreaInsets()
  const nav = useMobileNavigation(data, navigationHint)
  const { route } = nav
  const draft = useDrafts()
  const key = route.to === 'lane' || route.to === 'review' ? route.key : undefined
  const lane = key === undefined ? undefined : data.lanes.find((l) => l.key === key)
  const machine = lane && data.machines.find((m) => m.id === lane.machineId)
  const watch = actions?.watchLane,
    online = !!machine?.online
  const pane = route.to === 'lane' ? route.pane : 'Chat',
    item = route.to === 'lane' ? route.item : undefined
  useEffect(() => {
    if (online && key !== undefined) return watch?.(key, pane, item)
  }, [online, key, pane, item, watch])
  return (
    <ScreenFrame bottom={route.to === 'tabs' ? 0 : insets.bottom}>
      {route.to === 'tabs' ? (
        <TabPages
          nav={nav}
          actions={actions}
          data={data}
          context={contextLabel}
          description={contextDescription}
          bottom={insets.bottom}
        />
      ) : route.to === 'inbox' ? (
        <InboxPage nav={nav} data={data} actions={actions} />
      ) : route.to === 'review' ? (
        <ReviewPage
          key={JSON.stringify([route.key, route.reviewId])}
          nav={nav}
          data={data}
          actions={actions}
          laneKey={route.key}
          reviewId={route.reviewId}
        />
      ) : route.to === 'search' ? (
        <SearchPage nav={nav} data={data} />
      ) : route.to === 'new' ? (
        <StartLanePage
          nav={nav}
          data={data}
          contextLabel={contextLabel}
          actions={actions}
          onCreate={onCreate}
          draft={draft}
        />
      ) : route.to === 'lane' && lane ? (
        <LaneScreen
          key={lane.key}
          lane={lane}
          machine={machine}
          actions={actions}
          item={item}
          review={nav.review}
          pane={route.pane}
          switchPane={nav.pane}
          back={nav.back}
          draft={draft(JSON.stringify(['lane', lane.key]))}
          send={(text, attachments) => onSend(lane.key, text, attachments)}
        />
      ) : (
        <>
          <Back go={nav.back} />
          <Text style={s.secondary}>Lane unavailable.</Text>
        </>
      )}
    </ScreenFrame>
  )
}

function StartLanePage({
  nav,
  data,
  contextLabel,
  actions,
  onCreate,
  draft,
}: Pick<MobileShellProps, 'data' | 'actions' | 'onCreate' | 'contextLabel'> & {
  nav: Navigation
  draft: ReturnType<typeof useDrafts>
}) {
  const { route } = nav
  const machine =
    route.to === 'new'
      ? data.machines.find(
          (m) => m.id === route.machine && m.online && m.canCreate && m.folders.length,
        )
      : undefined
  const folder =
    route.to === 'new' && machine
      ? (machine.folders.find((f) => f.id === route.folder) ?? machine.folders[0])
      : undefined
  return (
    <NewLane
      machines={data.machines}
      machine={machine}
      folderId={folder?.id}
      context={contextLabel}
      pickMachine={nav.start}
      pickFolder={nav.pickFolder}
      draft={draft(JSON.stringify(['new', machine?.id, folder?.id]))}
      pickAttachment={actions?.pickAttachment}
      create={async (prompt, attachments) => {
        if (!machine || !folder) throw new Error('No folder available')
        const key = await onCreate({
          machineId: machine.id,
          folderId: folder.id,
          prompt,
          ...(attachments ? { attachments } : {}),
        })
        nav.created(key, machine.id, folder.id)
      }}
      back={nav.back}
    />
  )
}

function ScreenFrame({ children, bottom }: { children: React.ReactNode; bottom: number }) {
  const insets = useSafeAreaInsets()
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[s.flex, { backgroundColor: ink.bg }]}
    >
      <StatusBar barStyle="light-content" />
      <View
        style={[
          s.flex,
          {
            paddingTop: insets.top,
            paddingLeft: insets.left,
            paddingRight: insets.right,
            paddingBottom: bottom,
          },
        ]}
      >
        {children}
      </View>
    </KeyboardAvoidingView>
  )
}
