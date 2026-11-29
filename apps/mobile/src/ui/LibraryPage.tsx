import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { ArtifactSource } from './LaneResources'
import { Button } from './actions'
import { Icon } from './icons'
import { libraryPages, type MobileData, type LibraryPage } from './model'
import { Choices, Label, ink, s, Tap } from './primitives'
import type { Navigation } from './useMobileNavigation'
function LibrarySwitcher({ value, pick }: { value: LibraryPage; pick: (p: LibraryPage) => void }) {
  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignSelf: 'center',
        borderRadius: 8,
        backgroundColor: ink.sidebar,
        padding: 3,
      }}
    >
      {libraryPages.map((p) => (
        <Tap
          key={p}
          accessibilityRole="tab"
          accessibilityLabel={p}
          accessibilityState={{ selected: p === value }}
          onPress={() => pick(p)}
          style={{
            minHeight: 44,
            justifyContent: 'center',
            paddingHorizontal: 8,
            borderRadius: 6,
            backgroundColor: p === value ? ink.raised : ink.sidebar,
          }}
        >
          <Text style={p === value ? s.body : s.secondary}>{p}</Text>
        </Tap>
      ))}
    </View>
  )
}
interface LibraryProps {
  watch?: (id: string) => void | (() => void)
  data: MobileData
  nav: Navigation
  value: LibraryPage
  select: (v: LibraryPage) => void
}
export function Library({ data, value, select, nav, watch }: LibraryProps) {
  const [expanded, setExpanded] = useState<string>()
  const [scope, setScope] = useState<string>()
  useEffect(() => {
    if (expanded) return watch?.(expanded)
  }, [watch, expanded])
  const all = data.library[value],
    items = scope ? all.filter((item) => item.machineId === scope) : all
  return (
    <>
      <LibrarySwitcher
        value={value}
        pick={(p) => {
          select(p)
          setExpanded(undefined)
          setScope(undefined)
        }}
      />
      {all.some((item) => item.machineId) && (
        <Choices
          label="Library on"
          value={scope ?? ''}
          options={[{ id: '', name: 'All machines' }, ...data.machines]}
          pick={(id) => {
            setScope(id || undefined)
            setExpanded(undefined)
          }}
        />
      )}
      <Label>
        {value} · {items.length}
      </Label>
      {!!data.libraryStatus?.[value] && (
        <Text style={s.secondary}>{data.libraryStatus[value]}</Text>
      )}
      {!data.libraryStatus?.[value] && !items.length && (
        <Text style={s.secondary}>No {value.toLowerCase()} to show.</Text>
      )}
      {items.map((item) => (
        <View key={item.id}>
          <Tap
            accessibilityLabel={item.title}
            accessibilityState={{ expanded: expanded === item.id }}
            style={s.listRow}
            onPress={() => setExpanded(expanded === item.id ? undefined : item.id)}
          >
            <View style={s.flex}>
              <Text style={s.body}>{item.title}</Text>
              {item.machineId && (
                <Text style={s.secondary}>
                  {data.machines.find((m) => m.id === item.machineId)?.name ??
                    'Machine unavailable'}
                </Text>
              )}
            </View>
            <Icon name="next" size={16} color={ink.secondary} />
          </Tap>
          {expanded === item.id && (
            <View>
              <Text selectable style={s.secondary}>
                {item.detail}
              </Text>
              {item.artifact && <ArtifactSource artifact={item.artifact} />}
              {data.lanes
                .filter((l) => l.key === item.laneKey)
                .map((l) => (
                  <Button key={l.key} title="Open lane" onPress={() => nav.open(l)} />
                ))}
            </View>
          )}
        </View>
      ))}
    </>
  )
}
