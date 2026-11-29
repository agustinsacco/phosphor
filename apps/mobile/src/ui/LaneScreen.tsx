import { useRef, type ComponentRef } from 'react'
import { ScrollView, Text, TextInput, View } from 'react-native'
import type { Lane, Machine } from './model'
import { Icon } from './icons'
import { ink, Label, mono, s, Tap } from './primitives'
import type { ComposerDraft } from './useDrafts'
export type Pane = 'Chat' | 'Details' | 'Changes'

export function Back({ go }: { go: () => void }) {
  return (
    <Tap
      onPress={go}
      accessibilityLabel="Back"
      style={{ width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
    >
      <Icon name="back" color={ink.text} />
    </Tap>
  )
}
function Composer({
  lane,
  draft,
  send,
}: {
  lane: Lane
  draft: ComposerDraft
  send: (text: string) => Promise<void>
}) {
  if (!lane.canSend)
    return <Text style={[s.secondary, { padding: 12 }]}>Read-only lane · {lane.access}</Text>
  return (
    <View style={{ paddingHorizontal: 10, paddingVertical: 6 }}>
      {draft.error && (
        <Text accessibilityRole="alert" style={{ color: ink.danger }}>
          {draft.error}
        </Text>
      )}
      <View
        style={[
          s.row,
          {
            alignItems: 'flex-end',
            backgroundColor: ink.surface,
            borderWidth: 1,
            borderColor: ink.rim,
            borderRadius: 12,
            padding: 4,
          },
        ]}
      >
        <TextInput
          accessibilityLabel="Message"
          placeholder="Message…"
          placeholderTextColor={ink.secondary}
          value={draft.text}
          onChangeText={draft.change}
          multiline
          style={[s.body, { flex: 1, padding: 8, fontSize: 16, minHeight: 44, maxHeight: 140 }]}
        />
        <Tap
          accessibilityLabel={draft.busy ? 'Sending' : 'Send message'}
          disabled={!draft.text.trim() || draft.busy}
          onPress={() => void draft.submit(send)}
          style={[s.action, { width: 44 }]}
        >
          <Icon name="send" color={ink.dark} />
        </Tap>
      </View>
    </View>
  )
}
function Transcript({ lane }: { lane: Lane }) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const atEnd = useRef(true)
  return (
    <ScrollView
      ref={scroll}
      style={s.flex}
      keyboardShouldPersistTaps="handled"
      onScroll={({ nativeEvent: e }) => {
        atEnd.current = e.contentSize.height - e.contentOffset.y - e.layoutMeasurement.height < 48
      }}
      scrollEventThrottle={32}
      onContentSizeChange={() => {
        if (atEnd.current) scroll.current?.scrollToEnd({ animated: false })
      }}
      contentContainerStyle={{ padding: 12, gap: 14 }}
    >
      {!lane.messages.length && <Text style={s.secondary}>No messages yet.</Text>}
      {lane.messages.map((m) => (
        <View
          key={m.id}
          style={
            m.role === 'user'
              ? {
                  alignSelf: 'flex-end',
                  maxWidth: '94%',
                  backgroundColor: ink.user,
                  borderRadius: 8,
                  padding: 10,
                }
              : undefined
          }
        >
          <Text style={[s.secondary, { fontWeight: '600' }]}>
            {m.role === 'user' ? 'You' : 'Assistant'}
          </Text>
          <Text selectable style={s.body}>
            {m.text}
          </Text>
        </View>
      ))}
    </ScrollView>
  )
}
function Changes({ lane }: { lane: Lane }) {
  return (
    <ScrollView contentContainerStyle={s.page}>
      <Label>Changes · {lane.changes.length}</Label>
      {!lane.changes.length && <Text style={s.secondary}>No file changes.</Text>}
      {lane.changes.map((f) => (
        <View key={f.path} style={{ gap: 6 }}>
          <Text selectable style={[s.body, { fontWeight: '600' }]}>
            {f.path}
          </Text>
          <ScrollView horizontal contentContainerStyle={{ backgroundColor: ink.code, padding: 8 }}>
            <Text selectable style={{ fontFamily: mono, fontSize: 13, color: ink.secondary }}>
              {f.patch.split('\n').map((line, i) => (
                <Text
                  key={i}
                  style={{
                    color: line.startsWith('+')
                      ? ink.green
                      : line.startsWith('-')
                        ? ink.danger
                        : ink.secondary,
                  }}
                >
                  {i ? '\n' : ''}
                  {line}
                </Text>
              ))}
            </Text>
          </ScrollView>
        </View>
      ))}
    </ScrollView>
  )
}
interface LaneProps {
  lane: Lane
  machine?: Machine
  pane: Pane
  switchPane: (p: Pane) => void
  back: () => void
  draft: ComposerDraft
  send: (text: string) => Promise<void>
}
export function LaneScreen({ lane, machine, pane, switchPane, back, draft, send }: LaneProps) {
  const folder = machine?.folders.find((f) => f.id === lane.folderId)?.name
  return (
    <>
      <View
        style={[
          s.row,
          {
            paddingRight: 12,
            paddingVertical: 4,
            borderBottomWidth: 1,
            borderBottomColor: ink.border,
          },
        ]}
      >
        <Back go={back} />
        {pane === 'Chat' ? (
          <Tap
            accessibilityLabel={`${lane.title}, lane details`}
            style={[s.flex, s.row]}
            onPress={() => switchPane('Details')}
          >
            <View style={s.flex}>
              <Text numberOfLines={2} style={[s.body, { fontWeight: '600' }]}>
                {lane.title}
              </Text>
              <Text style={s.secondary}>
                {machine?.name} · {lane.access}
              </Text>
            </View>
            <Icon name="next" size={16} color={ink.secondary} />
          </Tap>
        ) : (
          <Text accessibilityRole="header" style={s.body}>
            {pane === 'Details' ? 'Lane details' : 'Changes'}
          </Text>
        )}
      </View>
      {pane === 'Details' ? (
        <ScrollView contentContainerStyle={s.page}>
          <Text style={s.title}>{lane.title}</Text>
          <Label>Location</Label>
          <Text style={s.body}>
            {machine?.name} · {folder}
          </Text>
          <Label>Session</Label>
          <Text style={s.body}>
            {lane.subtitle} · {lane.access}
          </Text>
          <Tap onPress={() => switchPane('Changes')} style={s.listRow}>
            <Text style={[s.body, s.flex]}>Changes · {lane.changes.length}</Text>
            <Icon name="next" color={ink.secondary} />
          </Tap>
        </ScrollView>
      ) : pane === 'Changes' ? (
        <Changes lane={lane} />
      ) : (
        <>
          <Transcript lane={lane} />
          <Composer lane={lane} draft={draft} send={send} />
        </>
      )}
    </>
  )
}
