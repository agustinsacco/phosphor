import { FINISH_SOUNDS } from '@shared/models'
import { section, type SettingEntry } from '../settingEntry'

/** Lanes: this device's lane display and branch naming, whichever machine is chosen. */
export const LANES_ROWS: SettingEntry[] = [
  ...section('lanes', null, [
    ['Lane markers', 'emoji icon'],
    ['PR status on lanes', 'github pull request checks'],
  ]),
  ...section(
    'lanes',
    ['Sounds', 'audio notification'],
    [
      ['Finish sound', `${FINISH_SOUNDS.join(' ')} done complete audio beep`],
      ['Volume', 'loud quiet sound audio'],
      ['When a lane finishes', 'sound done complete'],
      ['When a lane stops with an error', 'sound failed'],
      ['When a lane needs your input', 'sound question attention'],
      ['Sound for the lane on screen', 'audio notification focused'],
    ],
  ),
  ...section(
    'lanes',
    ['New lanes', 'sessions workspaces'],
    [
      ['Give each chat its own branch', 'worktree git isolate', 'localLanes'],
      ['Branch prefix', 'git'],
      ['Branch name length', 'slug git'],
    ],
  ),
]
