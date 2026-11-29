import { useState } from 'react'
import { Text, View } from 'react-native'
import { ArtifactSource } from './LaneResources'
import { Button } from './actions'
import { Icon } from './icons'
import { libraryPages, type MobileData, type LibraryPage } from './model'
import { Choices, Label, ink, s, Tap } from './primitives'
import type { Navigation } from './useMobileNavigation'
export function Library({
  data,
  value,
  select,
  nav,
}: {
  data: MobileData
  nav: Navigation
  value: LibraryPage
  select: (v: LibraryPage) => void
}) {
  const [expanded, setExpanded] = useState<string>()
  return (
    <>
      <Choices
        label="Library"
        options={libraryPages.map((id) => ({ id, name: id }))}
        value={value}
        pick={(id) => {
          const page = libraryPages.find((p) => p === id)
          if (page) {
            select(page)
            setExpanded(undefined)
          }
        }}
      />
      <Label>
        {value} · {data.library[value].length}
      </Label>
      {!!data.libraryStatus?.[value] && (
        <Text style={s.secondary}>{data.libraryStatus[value]}</Text>
      )}
      {!data.libraryStatus?.[value] && !data.library[value].length && (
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
