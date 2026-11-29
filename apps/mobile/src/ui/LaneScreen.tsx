import { ScrollView, Text, View } from 'react-native'
import { AlertText, Button, Buttons, RequestButton, useRequest } from './actions'
import { Composer, Transcript, type LaneControls } from './LaneChat'
import { LaneResources } from './LaneResources'
import { Icon } from './icons'
import {
  MobileActionError,
  type Attachment,
  type Lane,
  type Machine,
  type MobileActions,
  type Pane,
  type Selector,
} from './model'
import { ink, Label, s, Tap } from './primitives'
import type { ComposerDraft } from './useDrafts'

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
export function LaneHeader({ title, back }: { title: string; back: () => void }) {
  return (
    <View style={s.row}>
      <Back go={back} />
      <Text accessibilityRole="header" style={[s.flex, s.body, { fontWeight: '600' }]}>
        {title}
      </Text>
    </View>
  )
}
export function laneControls(lane: Lane, online: boolean, actions?: MobileActions): LaneControls {
  const allowed: LaneControls['allowed'] = (type) =>
    !!(online && actions?.lane && lane.commands?.includes(type))
  return {
    allowed,
    run: async (command) => {
      if (!allowed(command.type)) throw new MobileActionError('Action unavailable.')
      await actions!.lane!(lane.key, command)
    },
  }
}
export function OptionPicker({
  title,
  selector,
  choose,
}: {
  title: string
  selector?: Selector
  choose?: (id: string) => Promise<void>
}) {
  const req = useRequest()
  return (
    <View>
      <Label>{title}</Label>
      {selector && !!choose && selector.options.length > 0 ? (
        <Buttons>
          {selector.options.map((o) => (
            <Button
              key={o.id}
              title={o.name}
              selected={selector.value === o.id}
              disabled={req.busy || selector.value === o.id}
              onPress={() => void req.run(() => choose(o.id))}
            />
          ))}
        </Buttons>
      ) : (
        <Text style={s.secondary}>
          {selector?.options.find((o) => o.id === selector.value)?.name ??
            selector?.value ??
            'Unavailable'}
        </Text>
      )}
      <AlertText text={req.error} />
    </View>
  )
}
interface LaneProps {
  lane: Lane
  machine?: Machine
  pane: Pane
  item?: string
  switchPane: (p: Pane, item?: string) => void
  back: () => void
  draft: ComposerDraft
  send: (text: string, attachments?: readonly Attachment[]) => Promise<void>
  actions?: MobileActions
  review: (key: string, id: string) => void
}
function SessionDetails({
  lane,
  machine,
  switchPane,
  controls,
}: Pick<LaneProps, 'lane' | 'machine' | 'switchPane'> & { controls: LaneControls }) {
  return (
    <>
      <Label>
        {machine?.name} · {machine?.folders.find((f) => f.id === lane.folderId)?.name}
      </Label>
      <Text style={s.title}>{lane.title}</Text>
      <Text style={s.secondary}>
        {lane.subtitle} · {lane.access}
      </Text>
      <Label>Lane panes</Label>
      <Buttons>
        {(['Files', 'Changes', 'Artifacts', 'Subagents', 'Terminal'] as const).map((p) => (
          <Button key={p} title={p} onPress={() => switchPane(p)} />
        ))}
      </Buttons>
      <Label>Control</Label>
      {controls.allowed('takeControl') ? (
        <RequestButton
          title="Take control"
          confirm="Take control of this lane from its current controller?"
          action={() => controls.run({ type: 'takeControl' })}
        />
      ) : controls.allowed('releaseControl') ? (
        <RequestButton
          title="Release control"
          action={() => controls.run({ type: 'releaseControl' })}
        />
      ) : (
        <Text style={s.secondary}>Controller changes unavailable.</Text>
      )}
      {(['model', 'thinking'] as const).map((type) => (
        <OptionPicker
          key={type}
          title={type === 'model' ? 'Model' : 'Thinking'}
          selector={lane[type]}
          choose={controls.allowed(type) ? (value) => controls.run({ type, value }) : undefined}
        />
      ))}
    </>
  )
}
function PaneHeader({ lane, machine, pane, switchPane, back }: LaneProps) {
  return pane === 'Chat' ? (
    <View
      style={[s.row, { paddingRight: 12, borderBottomWidth: 1, borderBottomColor: ink.border }]}
    >
      <Back go={back} />
      <Tap
        accessibilityLabel={`${lane.title}, lane details`}
        style={[s.flex, s.row, { minHeight: 44 }]}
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
        <Icon name="next" color={ink.secondary} size={16} />
      </Tap>
    </View>
  ) : (
    <LaneHeader back={back} title={pane === 'Details' ? 'Lane details' : pane} />
  )
}
export function LaneScreen(props: LaneProps) {
  const { lane, machine, pane, item, switchPane, draft, send, actions, review } = props
  const controls = laneControls(lane, !!machine?.online, actions)
  return (
    <>
      <PaneHeader {...props} />
      {!!lane.paneStatus?.[pane] && (
        <Text accessibilityLiveRegion="polite" style={[s.secondary, { padding: 8 }]}>
          {lane.paneStatus[pane]}
        </Text>
      )}
      {pane === 'Chat' ? (
        <>
          {(lane.reviews ?? []).slice(0, 1).map((r) => (
            <Button
              key={r.id}
              title={`Review · ${r.title}`}
              onPress={() => review(lane.key, r.id)}
            />
          ))}
          <Transcript lane={lane} />
          <Composer
            lane={lane}
            online={!!machine?.online}
            draft={draft}
            controls={controls}
            send={send}
            pick={actions?.pickAttachment}
          />
        </>
      ) : (
        <ScrollView
          key={`${pane}:${item ?? ''}`}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={s.page}
        >
          {pane === 'Details' ? (
            <>
              <SessionDetails {...props} controls={controls} />
              {lane.reviews?.map((r) => (
                <Button
                  key={r.id}
                  title={`Review · ${r.title}`}
                  onPress={() => review(lane.key, r.id)}
                />
              ))}
            </>
          ) : (
            <LaneResources
              lane={lane}
              pane={pane}
              item={item}
              controls={controls}
              open={switchPane}
            />
          )}
        </ScrollView>
      )}
    </>
  )
}
