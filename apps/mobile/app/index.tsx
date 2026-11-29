import { nativeConfig } from '../src/native/expo-account-ports'
import { WebShell } from '../src/shell/WebShell'
import MobileApp from '../src/ui/MobileApp'

/** `/`: the React Native screens, or the shared shell in a WebView when `shell` is `web`. */
export default function IndexRoute() {
  return nativeConfig()?.shell === 'web' ? <WebShell /> : <MobileApp />
}
