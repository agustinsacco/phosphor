import type { FinishSound } from '@shared/models'

/**
 * The short sound a lane makes when it finishes, like Claude Code's and Claude
 * desktop's. Synthesized with Web Audio, so there are no files to ship and it
 * works the same in Electron's renderer and in the PWA.
 *
 * Best effort: a browser that blocks audio before the first gesture, or has no
 * Web Audio at all, stays silent rather than failing the notice.
 */
export type FinishTone = 'done' | 'error' | 'input'

interface Note {
  /** Hz. */
  freq: number
  /** Seconds after the sound starts. */
  at: number
  /** Seconds the note rings. */
  length: number
  type: OscillatorType
  gain: number
}

/** Semitone steps, so an error can sit lower than a success with one shape. */
const step = (freq: number, semitones: number): number => freq * 2 ** (semitones / 12)

/** The notes for one sound and tone: a rising pair for done, falling for an error, a repeat for input. */
export function finishNotes(sound: Exclude<FinishSound, 'off'>, tone: FinishTone): Note[] {
  const shape = tone === 'done' ? [0, 7] : tone === 'error' ? [0, -5] : [0, 0]
  if (sound === 'ping')
    return shape.map((semi, i) => ({
      freq: step(1318.5, semi),
      at: i * 0.11,
      length: 0.35,
      type: 'sine',
      gain: 0.16,
    }))
  if (sound === 'pop')
    return shape.map((semi, i) => ({
      freq: step(587.3, semi),
      at: i * 0.07,
      length: 0.09,
      type: 'triangle',
      gain: 0.28,
    }))
  return shape.map((semi, i) => ({
    freq: step(880, semi),
    at: i * 0.14,
    length: 0.6,
    type: 'sine',
    gain: 0.18,
  }))
}

/** Several lanes settling together make one sound, not a chord of them. */
export const FINISH_SOUND_GAP_MS = 1200

let context: AudioContext | null = null
let lastPlayedAt = Number.NEGATIVE_INFINITY

function audioContext(): AudioContext | null {
  if (context) return context
  const Ctor =
    globalThis.AudioContext ??
    (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  try {
    context = new Ctor()
  } catch {
    return null
  }
  return context
}

/**
 * Play `sound` in `tone`. Returns false when it did not play: off, too soon
 * after the last one (unless `force`, for the settings preview), or no audio.
 */
export function playFinishSound(
  sound: FinishSound,
  tone: FinishTone,
  { force = false, now = Date.now() }: { force?: boolean; now?: number } = {},
): boolean {
  if (sound === 'off') return false
  if (!force && now - lastPlayedAt < FINISH_SOUND_GAP_MS) return false
  const ctx = audioContext()
  if (!ctx) return false
  lastPlayedAt = now
  // A context made before any gesture starts suspended; resume is a no-op otherwise.
  ctx.resume().catch(() => {
    // Autoplay is blocked until the user interacts with the page. Stay silent.
  })
  const start = ctx.currentTime + 0.01
  for (const note of finishNotes(sound, tone)) {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = note.type
    osc.frequency.value = note.freq
    const t = start + note.at
    // A fast attack and an exponential tail: a bell, not a click.
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(note.gain, t + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + note.length)
    osc.connect(gain).connect(ctx.destination)
    osc.start(t)
    osc.stop(t + note.length + 0.05)
  }
  return true
}

/** Tests only: forget the last play time and the context. */
export function resetFinishSoundForTest(): void {
  context = null
  lastPlayedAt = Number.NEGATIVE_INFINITY
}
