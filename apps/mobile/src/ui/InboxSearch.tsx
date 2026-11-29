import { useEffect, useState } from 'react'
import { ScrollView, Text, TextInput, View } from 'react-native'
import { AlertText, Button, Buttons, RequestButton, useRequest } from './actions'
import { LaneHeader, laneControls } from './LaneScreen'
import { libraryPages, type MobileActions, type MobileData } from './model'
import { ink, Label, mono, s } from './primitives'
import type { Navigation } from './useMobileNavigation'

interface Props {
  data: MobileData
  nav: Navigation
  actions?: MobileActions
}
export function ReviewPage({
  data,
  actions,
  nav,
  laneKey,
  reviewId,
}: Props & { laneKey: string; reviewId: string }) {
  const watch = actions?.watchReviewSurface
  useEffect(() => watch?.(laneKey, reviewId), [watch, laneKey, reviewId])
  const lane = data.lanes.find((l) => l.key === laneKey),
    machine = data.machines.find((m) => m.id === lane?.machineId)
  const review = lane?.reviews?.find((r) => r.id === reviewId),
    controls = lane && laneControls(lane, !!machine?.online, actions)
  const req = useRequest(),
    [resolved, setResolved] = useState(false)
  const can = !req.busy && !resolved && !!review?.canDecide && !!controls?.allowed('review')
  return (
    <>
      <LaneHeader back={nav.back} title="Review" />
      <ScrollView contentContainerStyle={s.page}>
        <Label>
          {machine?.name} · {lane?.title}
        </Label>
        {!review ? (
          <Text style={s.secondary}>Request no longer pending.</Text>
        ) : (
          <>
            <Text style={s.title}>{review.title}</Text>
            <Text selectable style={[s.body, { fontFamily: mono }]}>
              {review.detail}
            </Text>
            <AlertText text={req.error} />
            {!can && !req.busy && (
              <Text style={s.secondary}>
                {resolved
                  ? 'Decision accepted.'
                  : 'Decision unavailable · Check connection and lane control.'}
              </Text>
            )}
            <Buttons>
              {(['approve', 'deny'] as const).map((decision) => (
                <Button
                  key={decision}
                  title={decision === 'approve' ? 'Approve' : 'Deny'}
                  disabled={!can}
                  onPress={() =>
                    void req.run(async () => {
                      await controls!.run({ type: 'review', reviewId, decision })
                      setResolved(true)
                    })
                  }
                />
              ))}
            </Buttons>
          </>
        )}
      </ScrollView>
    </>
  )
}
export function InboxPage({ data, actions, nav }: Props) {
  const watch = actions?.watchReviewSurface
  useEffect(() => watch?.(), [watch])
  return (
    <>
      <LaneHeader title="Notification inbox" back={nav.back} />
      <ScrollView contentContainerStyle={s.page}>
        {!data.notices?.length && (
          <Text style={s.secondary}>
            {data.notices ? 'No notifications.' : 'Notification history unavailable.'}
          </Text>
        )}
        {data.notices?.map((n) => {
          const lane = data.lanes.find((l) => l.key === n.laneKey)
          return (
            <View key={n.id} style={{ gap: 4, paddingVertical: 6 }}>
              <Label>
                {n.unread ? 'Unread' : 'Read'}
                {lane && ` · ${lane.title}`}
              </Label>
              <Text style={s.body}>{n.title}</Text>
              <Text selectable style={s.secondary}>
                {n.detail}
              </Text>
              <Buttons>
                {n.machineReview?.canDecide &&
                  actions?.machineDecision &&
                  (['Approve', 'Deny'] as const).map((title) => (
                    <RequestButton
                      key={title}
                      title={title}
                      confirm={`Confirm this decision on the originating machine?`}
                      action={() => actions.machineDecision!(n.id, title === 'Approve')}
                    />
                  ))}
                {!lane && n.laneKey && <Text style={s.secondary}>Lane unavailable.</Text>}
                {n.reviewId && lane ? (
                  <Button title="Review" onPress={() => nav.review(lane.key, n.reviewId!)} />
                ) : (
                  lane && <Button title="Open lane" onPress={() => nav.open(lane)} />
                )}
                {actions?.markRead && n.unread && !n.machineReview && (
                  <RequestButton title="Mark read" action={() => actions.markRead!(n.id)} />
                )}
              </Buttons>
            </View>
          )
        })}
      </ScrollView>
    </>
  )
}
export function SearchPage({ data, nav }: Props) {
  const q = nav.query.trim().toLocaleLowerCase(),
    matches = (s: string) => s.toLocaleLowerCase().includes(q)
  const lanes = data.lanes
    .filter((l) =>
      matches(
        [
          l.title,
          l.subtitle,
          data.machines.find((m) => m.id === l.machineId)?.name,
          data.machines.find((m) => m.id === l.machineId)?.folders.find((f) => f.id === l.folderId)
            ?.name,
        ].join(' '),
      ),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
  return (
    <>
      <LaneHeader title="Search lanes and pages" back={nav.back} />
      <TextInput
        autoFocus
        accessibilityLabel="Search lanes and pages"
        value={nav.query}
        onChangeText={nav.setQuery}
        placeholder="Lane, machine, folder or page…"
        placeholderTextColor={ink.secondary}
        style={[s.entry, { marginHorizontal: 12 }]}
      />
      <ScrollView
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.page}
      >
        <Label>Pages</Label>
        <Buttons>
          {(['Home', 'Machines', ...libraryPages, 'Settings'] as const).filter(matches).map((p) => (
            <Button
              key={p}
              title={p}
              onPress={() => {
                if (p === 'Skills' || p === 'Routines' || p === 'Artifacts') {
                  nav.setLibrary(p)
                  nav.pick('Library')
                } else nav.pick(p)
              }}
            />
          ))}
        </Buttons>
        <Label>Lanes · {lanes.length}</Label>
        {!lanes.length && <Text style={s.secondary}>No matching lanes.</Text>}
        {lanes.slice(0, 80).map((l) => (
          <Button
            key={l.key}
            title={`${l.title} · ${data.machines.find((m) => m.id === l.machineId)?.name ?? 'Machine unavailable'}`}
            onPress={() => nav.open(l)}
          />
        ))}
        {lanes.length > 80 && (
          <Text style={s.secondary}>Showing 80 matches. Narrow your search.</Text>
        )}
      </ScrollView>
    </>
  )
}
