import { Button, NumberField, Row, SectionTitle, Select, Toggle } from '@/components/form'
import { LANE_PREF_LIMITS, type FinishSound, type LanePrefs } from '@shared/models'
import { playFinishSound, type FinishTone } from '@/lib/finishSound'
import { useLanePrefsStore } from '@/stores/lanePrefs'

const FINISH_SOUND_OPTIONS = [
  { value: 'off', label: 'Off' },
  { value: 'chime', label: 'Chime' },
  { value: 'ping', label: 'Ping' },
  { value: 'pop', label: 'Pop' },
  { value: 'bell', label: 'Bell' },
  { value: 'marimba', label: 'Marimba' },
  { value: 'glass', label: 'Glass' },
  { value: 'soft', label: 'Soft' },
  { value: 'retro', label: 'Retro' },
] as const satisfies ReadonlyArray<{ value: FinishSound; label: string }>

/** The moments that can make a sound, each with its own switch and a way to hear it. */
const EVENTS = [
  {
    tone: 'done',
    key: 'soundOnDone',
    title: 'When a lane finishes',
    description: 'Two rising notes.',
  },
  {
    tone: 'error',
    key: 'soundOnError',
    title: 'When a lane stops with an error',
    description: 'Two falling notes.',
  },
  {
    tone: 'input',
    key: 'soundOnInput',
    title: 'When a lane needs your input',
    description: 'One note, twice. Host lanes that ask a question.',
  },
] as const satisfies ReadonlyArray<{
  tone: FinishTone
  key: keyof LanePrefs
  title: string
  description: string
}>

/** Play a sound now, as the user set it up. The preview ignores the gap between sounds. */
function preview(lanes: LanePrefs, tone: FinishTone, sound = lanes.finishSound): void {
  playFinishSound(sound, tone, { force: true, volume: lanes.finishSoundVolume })
}

/** Settings → Lanes → Sounds: the sound a lane makes when it finishes, how loud, and when. */
export function FinishSoundSettings(): React.JSX.Element {
  const lanes = useLanePrefsStore((s) => s.lanes)
  const setLanePrefs = useLanePrefsStore((s) => s.setLanePrefs)
  const off = lanes.finishSound === 'off'
  return (
    <>
      <SectionTitle small>Sounds</SectionTitle>
      <div className="border-border bg-surface mb-2 rounded-lg border px-4">
        <Row
          title="Finish sound"
          description="The sound a lane makes when it is done with you. Picking a sound plays it."
        >
          <div className="flex items-center gap-2">
            <Select
              value={lanes.finishSound}
              options={FINISH_SOUND_OPTIONS}
              onChange={(finishSound) => {
                setLanePrefs({ finishSound })
                preview(lanes, 'done', finishSound)
              }}
            />
            <Button size="sm" disabled={off} onClick={() => preview(lanes, 'done')}>
              Play
            </Button>
          </div>
        </Row>
        <Row title="Volume" description="How loud the sound plays, as a percent.">
          <NumberField
            value={lanes.finishSoundVolume}
            min={LANE_PREF_LIMITS.finishSoundVolume.min}
            max={LANE_PREF_LIMITS.finishSoundVolume.max}
            step={10}
            suffix="%"
            onChange={(finishSoundVolume) => setLanePrefs({ finishSoundVolume })}
          />
        </Row>
        <SoundEventRows lanes={lanes} off={off} />
        <Row
          title="Sound for the lane on screen"
          description="Also play it when you are watching the lane. Off plays it only for lanes you are not looking at."
        >
          <Toggle
            on={lanes.finishSoundAlways}
            disabled={off}
            onChange={(on) => setLanePrefs({ finishSoundAlways: on })}
          />
        </Row>
      </div>
    </>
  )
}

function SoundEventRows({ lanes, off }: { lanes: LanePrefs; off: boolean }): React.JSX.Element {
  const setLanePrefs = useLanePrefsStore((s) => s.setLanePrefs)
  return (
    <>
      {EVENTS.map((event) => (
        <Row key={event.key} title={event.title} description={event.description}>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              disabled={off}
              aria-label={`Play: ${event.title}`}
              onClick={() => preview(lanes, event.tone)}
            >
              Play
            </Button>
            <Toggle
              on={lanes[event.key]}
              disabled={off}
              onChange={(on) => setLanePrefs({ [event.key]: on })}
            />
          </div>
        </Row>
      ))}
    </>
  )
}
