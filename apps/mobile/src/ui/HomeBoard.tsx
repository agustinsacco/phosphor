import { Text, useWindowDimensions, View } from 'react-native'
import { homeSections, type Lane, type MobileData } from './model'
import { Choices, ink, Label, s, Tap } from './primitives'

export function MachineFilters({
  data,
  scope,
  pick,
}: {
  data: MobileData
  scope?: string
  pick: (id?: string) => void
}) {
  if (data.machines.length < 2 && !scope) return null
  return (
    <Choices
      label="Lanes on"
      options={[
        { id: '', name: 'All machines' },
        ...data.machines.map((m) => ({ ...m, dot: m.online ? ink.green : ink.muted })),
      ]}
      value={scope ?? ''}
      pick={(id) => pick(id || undefined)}
    />
  )
}
function LaneRow({ lane, where, open }: { lane: Lane; where?: string; open: () => void }) {
  const { width, fontScale } = useWindowDimensions()
  const stack = width / fontScale < 300
  const color =
    lane.state === 'attention' ? ink.warning : lane.state === 'working' ? ink.green : ink.muted
  return (
    <Tap
      onPress={open}
      accessibilityLabel={[lane.title, lane.subtitle, where].filter(Boolean).join(', ')}
      style={s.listRow}
    >
      <View style={{ width: 16, alignItems: 'center' }}>
        <View
          style={[
            s.dot,
            {
              borderWidth: 1,
              borderColor: color,
              backgroundColor: lane.state === 'recent' ? 'transparent' : color,
            },
          ]}
        />
      </View>
      <View style={s.flex}>
        <Text numberOfLines={stack ? undefined : 2} style={[s.body, { fontWeight: '500' }]}>
          {lane.title}
        </Text>
        <View
          style={{
            flexDirection: stack ? 'column' : 'row',
            alignItems: stack ? 'flex-start' : 'center',
            gap: 4,
            paddingTop: 2,
          }}
        >
          <Text
            style={[s.secondary, !stack && { flex: 1 }, lane.state === 'attention' && { color }]}
          >
            {lane.subtitle}
          </Text>
          {where && (
            <View
              style={{
                maxWidth: stack ? '100%' : '50%',
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: 4,
                backgroundColor: ink.chip,
              }}
            >
              <Text
                numberOfLines={stack ? undefined : 1}
                style={{ fontSize: 11, color: ink.secondary }}
              >
                {where}
              </Text>
            </View>
          )}
        </View>
      </View>
    </Tap>
  )
}
export function HomeBoard({
  data,
  scope,
  open,
}: {
  data: MobileData
  scope?: string
  open: (lane: Lane) => void
}) {
  const machine = data.machines.find((m) => m.id === scope)
  const scoped = data.lanes.filter((l) => l.machineId === scope)
  const groups = scope
    ? (machine?.folders.map((f) => ({
        title: f.name,
        lanes: scoped.filter((l) => l.folderId === f.id),
      })) ?? [])
    : homeSections(data.lanes)
  return (
    <>
      {scope && (
        <Text style={s.body}>
          {machine ? `${machine.name} · ${machine.status}` : 'Machine unavailable.'}
        </Text>
      )}
      {!groups.some((g) => g.lanes.length) && <Text style={s.secondary}>No lanes to show.</Text>}
      {groups
        .filter((g) => g.lanes.length)
        .map((group) => (
          <View key={group.title} style={{ paddingHorizontal: 4 }}>
            <Label>
              {group.title} · {group.lanes.length}
            </Label>
            {group.lanes.map((l) => {
              const host = data.machines.find((m) => m.id === l.machineId)
              const folder = host?.folders.find((f) => f.id === l.folderId)
              return (
                <LaneRow
                  key={l.key}
                  lane={l}
                  where={
                    !scope ? [host?.name, folder?.name].filter(Boolean).join(' · ') : undefined
                  }
                  open={() => open(l)}
                />
              )
            })}
          </View>
        ))}
    </>
  )
}
