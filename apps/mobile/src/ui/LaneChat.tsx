import { memo, useRef, useState } from 'react'
import { FlatList, ScrollView, Text, TextInput, View } from 'react-native'
import { AlertText, Button, Buttons, RequestButton } from './actions'
import type { Attachment, Lane, LaneCommand, MobileActions, TranscriptRow } from './model'
import { Icon } from './icons'
import { ink, mono, s, Tap } from './primitives'
import type { ComposerDraft } from './useDrafts'

export interface LaneControls {
  allowed(type: LaneCommand['type']): boolean
  run(command: LaneCommand): Promise<void>
}
export function PendingAttachments({
  draft,
  pick,
}: {
  draft: ComposerDraft
  pick?: MobileActions['pickAttachment']
}) {
  return (
    <Buttons>
      {draft.attachments.map((f) => (
        <Button
          key={f.id}
          title={`Remove ${f.name}`}
          disabled={draft.busy}
          onPress={() => draft.remove(f.id)}
        />
      ))}
      {pick && (
        <Button title="Attach file" disabled={draft.busy} onPress={() => void draft.attach(pick)} />
      )}
    </Buttons>
  )
}
const Row = memo(function Row({ row }: { row: TranscriptRow }) {
  const [expanded, setExpanded] = useState(false)
  const title =
    row.title ??
    { user: 'You', assistant: 'Assistant', thinking: 'Thinking', tool: 'Tool', system: 'Session' }[
      row.role
    ]
  const meta = [title, row.status].filter(Boolean).join(' · ')
  return (
    <View
      style={
        row.role === 'user'
          ? {
              alignSelf: 'flex-end',
              maxWidth: '94%',
              backgroundColor: ink.user,
              borderRadius: 6,
              padding: 10,
            }
          : undefined
      }
    >
      {row.detail ? (
        <Tap
          style={{ minHeight: 44, justifyContent: 'center' }}
          onPress={() => setExpanded(!expanded)}
          accessibilityLabel={meta}
          accessibilityState={{ expanded }}
        >
          <Text style={s.secondary}>
            {expanded ? '▾ ' : '▸ '}
            {meta}
          </Text>
        </Tap>
      ) : (
        <Text style={s.secondary}>{meta}</Text>
      )}
      {!!row.text && (
        <Text selectable style={[s.body, row.role === 'tool' && { fontFamily: mono }]}>
          {row.text}
        </Text>
      )}
      {expanded && row.detail && (
        <Text
          selectable
          style={[s.secondary, { fontFamily: mono, padding: 8, backgroundColor: ink.code }]}
        >
          {row.detail}
        </Text>
      )}
    </View>
  )
})
export function Transcript({ lane }: { lane: Lane }) {
  const scroll = useRef<FlatList<TranscriptRow>>(null),
    atEnd = useRef(true)
  return (
    <FlatList
      ref={scroll}
      style={s.flex}
      data={lane.messages}
      renderItem={({ item }) => <Row row={item} />}
      keyExtractor={(m) => m.id}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ padding: 12, gap: 14 }}
      onScroll={({ nativeEvent: e }) => {
        atEnd.current = e.contentSize.height - e.contentOffset.y - e.layoutMeasurement.height < 48
      }}
      scrollEventThrottle={32}
      onContentSizeChange={() => {
        if (atEnd.current) scroll.current?.scrollToEnd({ animated: false })
      }}
      ListEmptyComponent={
        !lane.paneStatus?.Chat ? <Text style={s.secondary}>No messages yet.</Text> : undefined
      }
      ListFooterComponent={lane.streaming ? <Text style={s.secondary}>Working…</Text> : undefined}
    />
  )
}
interface ComposerProps {
  lane: Lane
  online: boolean
  controls: LaneControls
  draft: ComposerDraft
  pick?: MobileActions['pickAttachment']
  send: (text: string, attachments?: readonly Attachment[]) => Promise<void>
}
export function Composer({ lane, online, controls, draft, pick, send }: ComposerProps) {
  const [mode, setMode] = useState<'steer' | 'followUp'>('steer')
  const selected = controls.allowed(mode) ? mode : mode === 'steer' ? 'followUp' : 'steer'
  if (!online || !lane.canSend)
    return (
      <Text style={[s.secondary, { padding: 12 }]}>
        {online ? `Read-only lane · ${lane.access}` : 'Machine offline · Read only'}
      </Text>
    )
  const streaming = !!lane.streaming
  const ready = streaming
    ? controls.allowed(selected) && !draft.attachments.length
    : !draft.attachments.length || !!(lane.canAttach && pick)
  const submitLabel = !streaming ? 'Send message' : selected === 'steer' ? 'Steer' : 'Follow-up'
  return (
    <ScrollView
      style={{ flexGrow: 0, maxHeight: '55%' }}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingHorizontal: 10, paddingVertical: 6, gap: 4 }}
    >
      <AlertText text={draft.error} />
      {streaming && (
        <Buttons>
          {(['steer', 'followUp'] as const).map((m) => (
            <Button
              key={m}
              selected={m === selected}
              disabled={!controls.allowed(m)}
              title={m === 'steer' ? 'Steer now' : 'Queue follow-up'}
              onPress={() => setMode(m)}
            />
          ))}
          {controls.allowed('stop') && (
            <RequestButton title="Stop turn" action={() => controls.run({ type: 'stop' })} />
          )}
        </Buttons>
      )}
      <PendingAttachments draft={draft} pick={!streaming && lane.canAttach ? pick : undefined} />
      {streaming && !!draft.attachments.length && (
        <Text style={s.secondary}>Send files after this turn, or remove them to steer.</Text>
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
          multiline
          submitBehavior="newline"
          placeholder={streaming ? `${submitLabel}…` : 'Message…'}
          placeholderTextColor={ink.secondary}
          value={draft.text}
          onChangeText={draft.change}
          style={[s.body, { flex: 1, padding: 8, fontSize: 16, minHeight: 44, maxHeight: 110 }]}
        />
        <Tap
          accessibilityLabel={submitLabel}
          disabled={draft.busy || !ready || (!draft.text.trim() && !draft.attachments.length)}
          onPress={() =>
            void draft.submit(streaming ? (text) => controls.run({ type: selected, text }) : send)
          }
          style={[s.action, { width: 44 }]}
        >
          <Icon name="send" color={ink.dark} />
        </Tap>
      </View>
    </ScrollView>
  )
}
