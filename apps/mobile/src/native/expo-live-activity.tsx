import { Text, VStack } from '@expo/ui/swift-ui'
import {
  createLiveActivity,
  type LiveActivity,
  type LiveActivityEnvironment,
  type LiveActivityFactory,
  type LiveActivityLayout,
} from 'expo-widgets'
import { AppState, Platform } from 'react-native'
import type { ActivityHandle, LaneActivityProps, LiveActivityPorts } from './live-activity'

/**
 * Rendered by the widget extension from a serialized copy (the `'widget'`
 * directive): it may use only its arguments and @expo/ui components. Counts
 * only; nothing here identifies a lane, repository or machine.
 */
function PhosphorLanesLayout(
  props: LaneActivityProps,
  environment: LiveActivityEnvironment,
): LiveActivityLayout {
  'widget'
  const running = `${props.running} running`
  const waiting = props.waiting === 1 ? '1 needs you' : `${props.waiting} need you`
  const summary = environment.isStale ? 'Open Phosphor to refresh' : `${running} · ${waiting}`
  return {
    banner: (
      <VStack alignment="leading" spacing={2}>
        <Text>Phosphor</Text>
        <Text>{summary}</Text>
      </VStack>
    ),
    compactLeading: <Text>{`${props.running}`}</Text>,
    compactTrailing: <Text>{`${props.waiting}`}</Text>,
    minimal: <Text>{`${props.running + props.waiting}`}</Text>,
    expandedCenter: <Text>{summary}</Text>,
  }
}

let factory: LiveActivityFactory<LaneActivityProps> | null | undefined
function laneFactory(): LiveActivityFactory<LaneActivityProps> | null {
  if (factory !== undefined) return factory
  try {
    factory =
      Platform.OS === 'ios' ? createLiveActivity('PhosphorLanes', PhosphorLanesLayout) : null
  } catch {
    factory = null
  }
  return factory
}

const handle = (activity: LiveActivity<LaneActivityProps>): ActivityHandle => ({
  update: (props, staleDate) => activity.update(props, staleDate),
  end: (props) => activity.end('default', props),
})

export const platformLiveActivity: LiveActivityPorts = {
  supported: () => laneFactory() !== null,
  start(props, url, staleDate) {
    const lanes = laneFactory()
    if (!lanes) throw new Error('live-activity-unsupported')
    return handle(lanes.start(props, url, staleDate))
  },
  existing: () => laneFactory()?.getInstances().map(handle) ?? [],
  foreground: () => AppState.currentState === 'active',
  now: () => Date.now(),
}
