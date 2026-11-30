import { Directory, File, Paths } from 'expo-file-system'
import { Alert, Linking } from 'react-native'
import { createBrokerStorage } from '../bridge/broker-storage'
import type { DevicePorts } from '../bridge/device-effects'

/**
 * Expo's half of the broker's device effects. `share` is absent: the build has no file-share
 * module yet, so a save answers "Saving files isn't available in the phone app yet."
 */
export const expoDevicePorts: DevicePorts = {
  confirmOpen: (url) =>
    new Promise<boolean>((resolve) =>
      Alert.alert(
        'Open in browser?',
        new URL(url).host,
        [
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Open', onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      ),
    ),
  openUrl: async (url) => {
    await Linking.openURL(url)
  },
}

/**
 * Broker storage in `documentDirectory/phosphor/broker-prefs.json` (contract §3.5), or
 * undefined when the file can't be opened: the broker then keeps preferences in memory and
 * clears page storage once per launch (fail closed).
 */
export function openBrokerStorage() {
  try {
    const folder = new Directory(Paths.document, 'phosphor')
    folder.create({ idempotent: true, intermediates: true })
    const file = new File(folder, 'broker-prefs.json')
    return createBrokerStorage({
      get exists() {
        return file.exists
      },
      textSync: () => file.textSync(),
      write: (text) => file.write(text),
    })
  } catch {
    return undefined
  }
}
