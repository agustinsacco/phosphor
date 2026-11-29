import { useState } from 'react'
import { Text, TextInput, View } from 'react-native'
import { AlertText, Button, Buttons, RequestButton, useRequest } from './actions'
import type { Artifact, Lane, LaneFile, Pane } from './model'
import type { LaneControls } from './LaneChat'
import { SourcePage } from './SourcePage'
import { Label, mono, s } from './primitives'

export function ArtifactSource({ artifact }: { artifact: Artifact }) {
  const [version, setVersion] = useState<string>()
  const selected =
    artifact.versions.find((v) => v.id === version) ??
    artifact.versions[artifact.versions.length - 1]
  return (
    <View style={{ gap: 6 }}>
      <Label>{artifact.title}</Label>
      <Text style={s.secondary}>
        Code · Source only. Scripts, links and embedded content do not run.
      </Text>
      <Buttons>
        {artifact.versions.map((v) => (
          <Button
            key={v.id}
            selected={v.id === selected?.id}
            title={v.id}
            onPress={() => setVersion(v.id)}
          />
        ))}
      </Buttons>
      {selected ? (
        <SourcePage key={selected.id} text={selected.source} />
      ) : (
        <Text style={s.secondary}>Source unavailable.</Text>
      )}
    </View>
  )
}
function FileView({ file, controls }: { file: LaneFile; controls: LaneControls }) {
  const [edit, setEdit] = useState<{ revision: string; text: string }>(),
    req = useRequest()
  const canEdit =
    controls.allowed('saveFile') && file.revision !== undefined && file.text !== undefined
  return (
    <View style={{ gap: 6 }}>
      <Label>{file.path}</Label>
      {edit ? (
        <TextInput
          accessibilityLabel="File contents"
          autoCapitalize="none"
          autoCorrect={false}
          multiline
          value={edit.text}
          editable={canEdit && !req.busy}
          onChangeText={(text) => setEdit({ ...edit, text })}
          style={[s.entry, { fontFamily: mono }]}
        />
      ) : file.text !== undefined ? (
        <SourcePage text={file.text} />
      ) : (
        <Text style={s.secondary}>Text unavailable.</Text>
      )}
      <AlertText text={req.error} />
      {edit ? (
        <Buttons>
          <Button
            title="Save"
            disabled={!canEdit || req.busy || edit.revision !== file.revision}
            onPress={() =>
              void req.run(async () => {
                await controls.run({ type: 'saveFile', id: file.id, ...edit })
                setEdit(undefined)
              })
            }
          />
          <Button title="Cancel edit" disabled={req.busy} onPress={() => setEdit(undefined)} />
        </Buttons>
      ) : canEdit ? (
        <Button
          title="Edit file"
          onPress={() => setEdit({ revision: file.revision!, text: file.text! })}
        />
      ) : (
        <Text style={s.secondary}>Read only</Text>
      )}
      {edit && edit.revision !== file.revision && (
        <Text style={s.secondary}>File changed on Host. Cancel edit to read the new revision.</Text>
      )}
    </View>
  )
}
type Terminal = NonNullable<Lane['terminals']>[number]
function TerminalView({ terminal, controls }: { terminal: Terminal; controls: LaneControls }) {
  const [line, setLine] = useState(''),
    req = useRequest(),
    canInput = terminal.canInput && controls.allowed('terminalInput')
  return (
    <View style={{ gap: 6 }}>
      <Label>{terminal.title}</Label>
      <SourcePage tail text={terminal.output} />
      <AlertText text={req.error} />
      {canInput ? (
        <>
          <Text style={s.secondary}>
            Line input · Visible on this device. Don’t enter secrets here.
          </Text>
          <TextInput
            autoComplete="off"
            importantForAutofill="no"
            accessibilityLabel="Terminal input"
            value={line}
            onChangeText={setLine}
            autoCorrect={false}
            autoCapitalize="none"
            style={[s.entry, { fontFamily: mono }]}
          />
          <Buttons>
            <Button
              title="Send line"
              disabled={req.busy}
              onPress={() =>
                void req.run(async () => {
                  await controls.run({ type: 'terminalInput', id: terminal.id, input: line + '\r' })
                  setLine((prev) => (prev === line ? '' : prev))
                })
              }
            />
            <Button
              title="Ctrl-C"
              disabled={req.busy}
              onPress={() =>
                void req.run(() =>
                  controls.run({ type: 'terminalInput', id: terminal.id, input: '\u0003' }),
                )
              }
            />
          </Buttons>
        </>
      ) : (
        <Text style={s.secondary}>Terminal input unavailable.</Text>
      )}
    </View>
  )
}
interface ResourceProps {
  lane: Lane
  pane: Pane
  item?: string
  open: (p: Pane, id: string) => void
  controls: LaneControls
}
function resourceRows(lane: Lane, pane: Pane) {
  switch (pane) {
    case 'Changes':
      return lane.changes.map((f) => ({ id: f.path, title: f.path }))
    case 'Files':
      return lane.files?.map((f) => ({ id: f.id, title: f.path }))
    case 'Artifacts':
      return lane.artifacts
    case 'Subagents':
      return lane.subagents
    case 'Terminal':
      return lane.terminals
  }
}
export function LaneResources({ lane, pane, item, open, controls }: ResourceProps) {
  const list = resourceRows(lane, pane)
  if (item !== undefined) {
    const f = lane.files?.find((v) => v.id === item),
      diff = lane.changes.find((v) => v.path === item),
      art = lane.artifacts?.find((v) => v.id === item),
      agent = lane.subagents?.find((v) => v.id === item),
      term = lane.terminals?.find((v) => v.id === item)
    if (pane === 'Files' && f) return <FileView file={f} controls={controls} />
    if (pane === 'Changes' && diff)
      return (
        <>
          <Label>{diff.path}</Label>
          <SourcePage patch text={diff.patch} />
        </>
      )
    if (pane === 'Artifacts' && art) return <ArtifactSource artifact={art} />
    if (pane === 'Subagents' && agent)
      return (
        <>
          <Label>{agent.title}</Label>
          <Text style={s.body}>{agent.status}</Text>
          {agent.detail && <SourcePage text={agent.detail} />}
        </>
      )
    if (pane === 'Terminal' && term) return <TerminalView terminal={term} controls={controls} />
    return <Text style={s.secondary}>Item unavailable.</Text>
  }
  return (
    <>
      <Label>
        {pane}
        {list && ` · ${list.length}`}
      </Label>
      {!list?.length && !lane.paneStatus?.[pane] && (
        <Text style={s.secondary}>{list ? 'Nothing to show.' : `${pane} unavailable.`}</Text>
      )}
      {list?.map((v) => (
        <Button
          key={v.id}
          title={'status' in v ? `${v.title} · ${v.status}` : v.title}
          onPress={() => open(pane, v.id)}
        />
      ))}
      {pane === 'Terminal' && controls.allowed('openTerminal') && (
        <RequestButton
          title="Open terminal"
          action={() => controls.run({ type: 'openTerminal' })}
        />
      )}
    </>
  )
}
