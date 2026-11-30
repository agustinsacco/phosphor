import { Directory, File, Paths } from 'expo-file-system'
import { Alert, Linking } from 'react-native'
import { createBrokerStorage } from '../bridge/broker-storage'
import { createOwnerMarker } from '../bridge/owner-marker'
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

/** `documentDirectory/phosphor/<name>`, created on first use. */
function brokerFile(name: string) {
  const folder = new Directory(Paths.document, 'phosphor')
  folder.create({ idempotent: true, intermediates: true })
  const file = new File(folder, name)
  return {
    get exists() {
      return file.exists
    },
    textSync: () => file.textSync(),
    write: (text: string) => file.write(text),
  }
}

/**
 * Broker storage in `documentDirectory/phosphor/broker-prefs.json` (contract §3.5), or
 * undefined when the file can't be opened: the broker then keeps preferences in memory.
 */
export function openBrokerStorage() {
  try {
    return createBrokerStorage(brokerFile('broker-prefs.json'))
  } catch {
    return undefined
  }
}

/**
 * The page-storage owner marker in its own file, `documentDirectory/phosphor/realm-owner`, or
 * undefined when it can't be opened: the broker then clears page storage once per launch.
 */
export function openOwnerMarker() {
  try {
    return createOwnerMarker(brokerFile('realm-owner'))
  } catch {
    return undefined
  }
}
