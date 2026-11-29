import { Text, View } from 'react-native'
import { Button, RequestButton } from './actions'
import { OptionPicker } from './LaneScreen'
import { type MobileActions, type MobileData } from './model'
import { Label, s } from './primitives'
export function SettingsPage({
  data,
  actions,
  description,
  inbox,
}: {
  data: MobileData
  actions?: MobileActions
  description: string
  inbox: () => void
}) {
  return (
    <>
      <Label>Connection</Label>
      <Text style={s.secondary}>{description}</Text>
      {actions?.refresh && (
        <RequestButton title="Refresh machines" action={() => actions.refresh!()} />
      )}
      <Label>Notifications</Label>
      <Button title="Notification inbox" onPress={inbox} />
      <Text style={s.secondary}>
        {data.notificationStatus ?? 'Device notifications unavailable.'}
      </Text>
      {actions?.notificationPermission && (
        <RequestButton title="Notification permission" action={actions.notificationPermission} />
      )}
      <Label>Configure</Label>
      {!data.settings?.length && (
        <Text style={s.secondary}>No settings available to configure.</Text>
      )}
      {data.settings?.map((setting) => (
        <View key={JSON.stringify([setting.machineId, setting.id])}>
          <OptionPicker
            title={[data.machines.find((m) => m.id === setting.machineId)?.name, setting.title]
              .filter(Boolean)
              .join(' · ')}
            selector={setting}
            choose={
              actions?.setting &&
              (!setting.machineId ||
                data.machines.some((m) => m.id === setting.machineId && m.online))
                ? (value) => actions.setting!(setting.id, value, setting.machineId)
                : undefined
            }
          />
          {setting.detail && <Text style={s.secondary}>{setting.detail}</Text>}
        </View>
      ))}
      <Label>Account</Label>
      {actions?.signOut ? (
        <RequestButton
          title="Sign out"
          confirm="Sign out and clear this session’s drafts?"
          action={actions.signOut}
        />
      ) : (
        <Text style={s.secondary}>Account actions unavailable.</Text>
      )}
    </>
  )
}
