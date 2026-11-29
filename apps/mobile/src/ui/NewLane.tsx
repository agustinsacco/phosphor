import { ScrollView, Text, TextInput, View } from 'react-native'
import { Back } from './LaneScreen'
import { Choices, ink, Label, s, Tap } from './primitives'
import { PendingAttachments } from './LaneChat'
import type { Machine, Attachment, MobileActions } from './model'
import type { ComposerDraft } from './useDrafts'
interface NewProps {
  machines: readonly Machine[]
  machine?: Machine
  folderId?: string
  context: string
  pickMachine: (id: string) => void
  pickFolder: (id: string) => void
  draft: ComposerDraft
  pickAttachment?: MobileActions['pickAttachment']
  create: (text: string, attachments?: readonly Attachment[]) => Promise<void>
  back: () => void
}
export function NewLane({
  machines,
  machine,
  folderId,
  context,
  pickMachine,
  pickFolder,
  draft,
  create,
  pickAttachment,
  back,
}: NewProps) {
  return (
    <>
      <View style={s.row}>
        <Back go={back} />
        <Text accessibilityRole="header" style={s.title}>
          New lane
        </Text>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.page}>
        <Text style={s.secondary}>{context}</Text>
        {!machine ? (
          <Text style={s.body}>No machine available to start a lane.</Text>
        ) : (
          <>
            <Label>Machine</Label>
            <Choices
              label="Machine"
              options={machines.filter((m) => m.online && m.canCreate && m.folders.length)}
              value={machine.id}
              pick={pickMachine}
            />
            <Label>Folder</Label>
            <Choices label="Folder" options={machine.folders} value={folderId} pick={pickFolder} />
            <Label>First message</Label>
            <TextInput
              accessibilityLabel="First message"
              placeholder="What would you like to work on?"
              placeholderTextColor={ink.secondary}
              multiline
              value={draft.text}
              onChangeText={draft.change}
              style={[s.entry, { minHeight: 90, maxHeight: 200 }]}
            />
            <PendingAttachments
              draft={draft}
              pick={machine.canAttach ? pickAttachment : undefined}
            />
            {draft.error && (
              <Text style={{ color: ink.danger }} accessibilityRole="alert">
                {draft.error}
              </Text>
            )}
            <Tap
              onPress={() => void draft.submit(create)}
              disabled={
                (!draft.text.trim() && !draft.attachments.length) ||
                (!!draft.attachments.length && !(machine.canAttach && pickAttachment)) ||
                draft.busy
              }
              style={[s.action, { alignSelf: 'flex-end' }]}
            >
              <Text style={s.actionText}>{draft.busy ? 'Creating…' : 'Create lane'}</Text>
            </Tap>
          </>
        )}
      </ScrollView>
    </>
  )
}
