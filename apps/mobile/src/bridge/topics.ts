import type { PhosphorApi } from '@phosphor/shared/ipc'

/** Every `window.phosphor` subscription. A new one fails to compile until it has a row below. */
export type PhosphorSubscription = Extract<keyof PhosphorApi, `on${string}`>

/** The lane stream's topic per handle (`onSessionPush`), as the adapter names it. */
export const LANE_TOPIC_PREFIX = 'pi:event:'
export const laneTopic = (handle: string) => `${LANE_TOPIC_PREFIX}${handle}`

type Row =
  | { forward: true; topic: string }
  /** Never forwarded: the realm's subscription returns a no-op unsubscribe and never fires. */
  | { forward: false }

const forward = (topic: string): Row => ({ forward: true, topic })
const never: Row = { forward: false }

/** Contract §1.5. Topic names are the remote adapter's event names. */
export const EXPO_SUBSCRIPTIONS = {
  onAccountChanged: forward('account'),
  onMachinesChanged: forward('machines'),
  onHostsChanged: forward('hosts'),
  onHostResourceChanged: forward('hostResource'),
  onHostAttention: forward('attention'),
  onRoutinesChanged: forward('routines'),
  // Push and link taps arrive here too, after the broker admits the Host.
  onHostOpenLane: forward('openLane'),
  onFileDownloadProgress: forward('file-download'),
  // The adapter never emits it today; admitted so agent control can.
  onOpsChanged: forward('ops'),
  // Per handle, `pi:event:<handle>`: the streaming hot path.
  onSessionPush: forward(LANE_TOPIC_PREFIX),
  onPiCommandsChanged: never,
  onSessionsChanged: never,
  onFsChanged: never,
  onPackagesJobOutput: never,
  onPackagesJobExit: never,
  onPtyData: never,
  onPtyExit: never,
  onPtyStatus: never,
  onUpdateEvent: never,
  onMcpAuthState: never,
  onPiLoginState: never,
  onClaudeLoginState: never,
  onVoiceStatus: never,
  onLocalMachineChanged: never,
} satisfies Record<PhosphorSubscription, Row>

/** The fixed-name topics the broker subscribes to once per adapter (not the per-lane one). */
export const EXPO_GLOBAL_TOPICS = (
  Object.entries(EXPO_SUBSCRIPTIONS) as [PhosphorSubscription, Row][]
).flatMap(([member, row]) =>
  row.forward && member !== 'onSessionPush'
    ? [{ member: member as Exclude<PhosphorSubscription, 'onSessionPush'>, topic: row.topic }]
    : [],
)

/** Whether a topic may be posted to the realm. */
export function forwardedTopic(topic: string): boolean {
  return (
    (topic.startsWith(LANE_TOPIC_PREFIX) && topic.length > LANE_TOPIC_PREFIX.length) ||
    EXPO_GLOBAL_TOPICS.some((row) => row.topic === topic)
  )
}
