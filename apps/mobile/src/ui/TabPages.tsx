import { useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { Icon } from './icons'
import { HomeBoard, MachineFilters } from './HomeBoard'
import { libraryPages, type MobileData, type LibraryPage } from './model'
import { Heading, ink, Label, s, Tap } from './primitives'
import { NewLaneButton, TabBar } from './TabBar'
import type { Navigation } from './useMobileNavigation'

function Library({
  data,
  value,
  select,
}: {
  data: MobileData
  value: LibraryPage
  select: (v: LibraryPage) => void
}) {
  const [expanded, setExpanded] = useState<string>()
  return (
    <>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignSelf: 'center',
          borderRadius: 8,
          backgroundColor: ink.sidebar,
          padding: 3,
        }}
      >
        {libraryPages.map((v) => (
          <Tap
            key={v}
            accessibilityState={{ selected: v === value }}
            onPress={() => {
              select(v)
              setExpanded(undefined)
            }}
            style={{
              minHeight: 44,
              justifyContent: 'center',
              paddingHorizontal: 8,
              borderRadius: 6,
              backgroundColor: v === value ? ink.raised : ink.sidebar,
            }}
          >
            <Text style={v === value ? s.body : s.secondary}>{v}</Text>
          </Tap>
        ))}
      </View>
      <Label>
        {value} · {data.library[value].length}
      </Label>
      {!data.library[value].length && (
        <Text style={s.secondary}>No {value.toLowerCase()} to show.</Text>
      )}
      {data.library[value].map((item) => (
        <View key={item.id}>
          <Tap
            accessibilityState={{ expanded: expanded === item.id }}
            style={s.listRow}
            onPress={() => setExpanded(expanded === item.id ? undefined : item.id)}
          >
            <Text style={[s.body, s.flex]}>{item.title}</Text>
            <Icon name="next" size={16} color={ink.secondary} />
          </Tap>
          {expanded === item.id && (
            <Text selectable style={s.secondary}>
              {item.detail}
            </Text>
          )}
        </View>
      ))}
    </>
  )
}
interface TabProps {
  data: MobileData
  nav: Navigation
  context: string
  description: string
  bottom: number
}
export function TabPages({ data, nav, context, description, bottom }: TabProps) {
  const title = nav.tab === 'Home' && nav.scope ? 'Lanes' : nav.tab
  return (
    <>
      <View style={s.flex}>
        <Heading title={title} context={context} />
        {nav.tab === 'Home' && <MachineFilters data={data} scope={nav.scope} pick={nav.filter} />}
        <ScrollView
          key={`${nav.tab}:${nav.scope}`}
          style={s.flex}
          contentContainerStyle={[s.page, { paddingBottom: 94 }]}
        >
          {nav.tab === 'Home' && <HomeBoard data={data} scope={nav.scope} open={nav.open} />}
          {nav.tab === 'Machines' && (
            <>
              <Label>Hosts · {data.machines.length}</Label>
              {!data.machines.length && <Text style={s.secondary}>No machines to show.</Text>}
              {data.machines.map((m) => (
                <Tap key={m.id} style={s.listRow} onPress={() => nav.filter(m.id)}>
                  <Icon name="Machines" color={ink.secondary} />
                  <View style={s.flex}>
                    <Text style={s.body}>{m.name}</Text>
                    <Text style={s.secondary}>
                      {m.status} · {data.lanes.filter((l) => l.machineId === m.id).length} lanes
                    </Text>
                  </View>
                  <Icon name="next" size={16} color={ink.secondary} />
                </Tap>
              ))}
            </>
          )}
          {nav.tab === 'Library' && (
            <Library data={data} value={nav.library} select={nav.setLibrary} />
          )}
          {nav.tab === 'Settings' && (
            <>
              <Label>About</Label>
              <Text style={[s.body, { fontWeight: '600' }]}>Phosphor</Text>
              <Text style={s.secondary}>{description}</Text>
            </>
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
