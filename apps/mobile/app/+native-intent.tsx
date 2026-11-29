import { nativeIntentPath } from '../src/native/deep-links'

/** Keep OAuth in the pending system browser session, and route lane hints to the live shell. */
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  return nativeIntentPath(path)
}
