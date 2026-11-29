import { KeyboardAvoidingView, Platform, StatusBar, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Back, LaneScreen } from './LaneScreen'
import type { MobileShellProps } from './model'
import { NewLane } from './NewLane'
import { ink, s } from './primitives'
import { TabPages } from './TabPages'
import { useDrafts } from './useDrafts'
import { useMobileNavigation } from './useMobileNavigation'

/** Mount under a SafeAreaProvider and key by account. This component imports no fixture. */
export function MobileShell({
  data,
  contextLabel,
  contextDescription,
  onCreate,
  onSend,
}: MobileShellProps) {
  const insets = useSafeAreaInsets()
  const nav = useMobileNavigation(data)
  const { route } = nav
  const draft = useDrafts()
  const lane = route.to === 'lane' ? data.lanes.find((l) => l.key === route.key) : undefined
  const machine =
    route.to === 'new'
      ? data.machines.find((m) => m.id === route.machine && m.canCreate && m.folders.length)
      : undefined
  const folder =
    route.to === 'new' && machine
      ? (machine.folders.find((f) => f.id === route.folder) ?? machine.folders[0])
      : undefined
  return (
    <ScreenFrame bottom={route.to === 'tabs' ? 0 : insets.bottom}>
      {route.to === 'tabs' ? (
        <TabPages
          nav={nav}
          data={data}
          context={contextLabel}
          description={contextDescription}
          bottom={insets.bottom}
        />
      ) : route.to === 'new' ? (
        <NewLane
          machines={data.machines}
          machine={machine}
          folderId={folder?.id}
          context={contextLabel}
          pickMachine={nav.start}
          pickFolder={nav.pickFolder}
          draft={draft(JSON.stringify(['new', machine?.id, folder?.id]))}
          create={async (prompt) => {
            if (!machine || !folder) throw new Error('No folder available')
            const key = await onCreate({ machineId: machine.id, folderId: folder.id, prompt })
            nav.created(key, machine.id, folder.id)
          }}
          back={nav.back}
        />
      ) : lane ? (
        <LaneScreen
          key={lane.key}
          lane={lane}
          machine={data.machines.find((m) => m.id === lane.machineId)}
          pane={route.pane}
          switchPane={nav.pane}
          back={nav.back}
          draft={draft(JSON.stringify(['lane', lane.key]))}
          send={(text) => onSend(lane.key, text)}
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
