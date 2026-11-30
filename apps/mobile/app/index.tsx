import { WebShell } from '../src/shell/WebShell'

/** `/`: the shared compact shell in the packaged WebView realm, over the native broker. */
export default function IndexRoute() {
  return <WebShell />
}
