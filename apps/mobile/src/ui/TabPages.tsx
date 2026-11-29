import { Library } from './LibraryPage'
import { ScrollView, Text, View } from 'react-native'
import { SettingsPage } from './SettingsPage'
import { Button, Buttons, RequestButton } from './actions'
import { Icon } from './icons'
import { HomeBoard, MachineFilters } from './HomeBoard'
import { type MobileData, type MobileActions } from './model'
import { Heading, ink, Label, s, Tap } from './primitives'
import { NewLaneButton, TabBar } from './TabBar'
import type { Navigation } from './useMobileNavigation'

interface TabProps {
  data: MobileData
  nav: Navigation
  context: string
  actions?: MobileActions
  description: string
  bottom: number
}
export function TabPages({ data, nav, context, description, bottom, actions }: TabProps) {
  const title = nav.tab === 'Home' && nav.scope ? 'Lanes' : nav.tab
  return (
    <>
      <View style={s.flex}>
        <Heading title={title} context={context} />

        <ScrollView
          keyboardShouldPersistTaps="handled"
          key={`${nav.tab}:${nav.scope}`}
          style={s.flex}
          contentContainerStyle={[s.page, { paddingBottom: 94 }]}
        >
          {nav.tab === 'Home' && (
            <>
              <MachineFilters data={data} scope={nav.scope} pick={nav.filter} />
              <Buttons>
                <Button title="Search lanes and pages" onPress={nav.search} />
                <Button
                  title={`Inbox${data.notices?.some((n) => n.unread) ? ` · ${data.notices.filter((n) => n.unread).length}` : ''}`}
                  onPress={nav.inbox}
                />
              </Buttons>
            </>
          )}
          {nav.tab === 'Home' && <HomeBoard data={data} scope={nav.scope} open={nav.open} />}
          {nav.tab === 'Machines' && <MachinesPage data={data} nav={nav} actions={actions} />}
          {nav.tab === 'Library' && (
            <Library
              watch={actions?.watchLibrary}
              nav={nav}
              data={data}
              value={nav.library}
              select={nav.setLibrary}
            />
          )}
          {nav.tab === 'Settings' && (
            <SettingsPage
              data={data}
              description={description}
              inbox={nav.inbox}
              actions={actions}
            />
          )}
        </ScrollView>
        <NewLaneButton open={() => nav.start()} />
      </View>
      <TabBar
        active={nav.tab}
        count={data.lanes.filter((l) => l.state === 'attention').length}
        bottom={bottom}
        pick={nav.pick}
      />
    </>
  )
}

function MachinesPage({ data, nav, actions }: Pick<TabProps, 'data' | 'nav' | 'actions'>) {
  return (
    <>
      <Label>Hosts · {data.machines.length}</Label>
      {!data.machines.length && <Text style={s.secondary}>No machines to show.</Text>}
      {data.machines.map((m) => (
        <View key={m.id}>
          <Tap
            accessibilityLabel={`${m.name}, ${m.status}, open lanes`}
            style={s.listRow}
            onPress={() => nav.filter(m.id)}
          >
            <Icon name="Machines" color={ink.secondary} />
            <View style={s.flex}>
              <Text style={s.body}>{m.name}</Text>
              <Text style={s.secondary}>
                {m.status} · {data.lanes.filter((l) => l.machineId === m.id).length} lanes
              </Text>
            </View>
            <Icon name="next" size={16} color={ink.secondary} />
          </Tap>
          <Buttons>
            {actions?.refresh && (
              <RequestButton title={`Refresh ${m.name}`} action={() => actions.refresh!(m.id)} />
            )}
            {m.online && m.canCreate && m.folders.length > 0 && (
              <Button title={`New lane on ${m.name}`} onPress={() => nav.start(m.id)} />
            )}
          </Buttons>
        </View>
      ))}
    </>
  )
}
