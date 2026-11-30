import { randomUUID } from 'expo-crypto'
import { isAvailableAsync, shareAsync } from 'expo-sharing'
import { Directory, File, Paths } from 'expo-file-system'
import { Alert, Linking } from 'react-native'
import { createBrokerStorage } from '../bridge/broker-storage'
import { NOT_SENT } from '../bridge/realm-link'
import { createOwnerMarker } from '../bridge/owner-marker'
import { SAVE_UNAVAILABLE, type DevicePorts } from '../bridge/device-effects'

/** Stage a single file outside document storage, then hand it to the system share sheet. */
async function share(
  { name, mime, bytes }: Parameters<NonNullable<DevicePorts['share']>>[0],
  canPresent?: () => boolean,
) {
  if (!(await isAvailableAsync())) throw new Error(SAVE_UNAVAILABLE)
  if (canPresent && !canPresent()) throw new Error(NOT_SENT)
  // Neither a Host name nor a realm argument gets to address the filesystem.
  const safeName = name
    .replace(/[^\p{L}\p{N} ._()-]/gu, '_')
    .trim()
    .slice(-80)
  const folder = new Directory(Paths.cache, 'phosphor-share', randomUUID())
  folder.create({ intermediates: true })
  const file = new File(folder, safeName && !/^\.+$/.test(safeName) ? safeName : 'download')
  try {
    file.write(bytes)
    await shareAsync(file.uri, { mimeType: mime })
  } catch (error) {
    if (folder.exists) folder.delete()
    throw error
  }
  // Android resolves when the chooser returns, not when the recipient has read its URI.
  // Keep successful handoffs in the OS-evictable cache rather than invalidating that URI.
}

export const expoDevicePorts: DevicePorts = {
  share,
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
