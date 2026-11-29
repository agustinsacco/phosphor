import { Text, useWindowDimensions, View } from 'react-native'
import { Icon, tabs, type Tab } from './icons'
import { ink, s, Tap } from './primitives'

export function TabBar({
  active,
  count,
  bottom,
  pick,
}: {
  active: Tab
  count: number
  bottom: number
  pick: (tab: Tab) => void
}) {
  const { width, fontScale } = useWindowDimensions()
  const wrap = width / fontScale < 215
  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        paddingHorizontal: 8,
        paddingTop: 4,
        paddingBottom: Math.max(4, bottom),
        borderTopWidth: 1,
        borderTopColor: ink.border,
        backgroundColor: ink.sidebar,
      }}
    >
      {tabs.map((tab) => {
        const selected = tab === active
        return (
          <Tap
            key={tab}
            accessibilityRole="tab"
            accessibilityLabel={tab === 'Home' && count ? `Home, ${count} need you` : tab}
            accessibilityState={{ selected }}
            onPress={() => pick(tab)}
            style={{
              width: wrap ? '50%' : '25%',
              alignItems: 'center',
              gap: 2,
              paddingTop: 4,
              paddingBottom: 2,
              minHeight: 44,
            }}
          >
            <View
              style={{
                width: 56,
                minHeight: 28,
                borderRadius: 20,
                backgroundColor: selected ? ink.soft : 'transparent',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name={tab} color={selected ? ink.amber : ink.secondary} />
              {tab === 'Home' && count > 0 && <TabBadge count={count} />}
            </View>
            <Text
              style={{
                fontSize: 11,
                color: selected ? ink.text : ink.secondary,
                fontWeight: '500',
                textAlign: 'center',
              }}
            >
              {tab}
            </Text>
          </Tap>
        )
      })}
    </View>
  )
}
export function NewLaneButton({ open }: { open: () => void }) {
  return (
    <Tap
      onPress={open}
      style={[
        s.action,
        s.row,
        { position: 'absolute', bottom: 14, right: 16, minHeight: 48, elevation: 5 },
      ]}
    >
      <Icon name="plus" size={18} color={ink.dark} />
      <Text style={s.actionText}>New lane</Text>
    </Tap>
  )
}

function TabBadge({ count }: { count: number }) {
  return (
    <View
      style={{
        position: 'absolute',
        right: 4,
        top: -3,
        paddingHorizontal: 4,
        borderRadius: 12,
        backgroundColor: ink.warning,
      }}
    >
      <Text style={{ fontSize: 10, color: ink.dark, fontWeight: '700' }}>{count}</Text>
    </View>
  )
}
