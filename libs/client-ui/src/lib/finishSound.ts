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

/**
 * One voice per sound: its base pitch, the gap between its two notes, how long
 * each rings, its waveform and peak level, and any overtones (pitch ratio and
 * level relative to the note) that give it a bell or wooden colour.
 */
interface Voice {
  freq: number
  gap: number
  length: number
  type: OscillatorType
  gain: number
  overtones?: Array<[ratio: number, level: number]>
}

const VOICES: Record<Exclude<FinishSound, 'off'>, Voice> = {
  chime: { freq: 880, gap: 0.14, length: 0.6, type: 'sine', gain: 0.18 },
  ping: { freq: 1318.5, gap: 0.11, length: 0.35, type: 'sine', gain: 0.16 },
  pop: { freq: 587.3, gap: 0.07, length: 0.09, type: 'triangle', gain: 0.28 },
  bell: {
    freq: 659.3,
    gap: 0.18,
    length: 1.1,
    type: 'sine',
    gain: 0.16,
    overtones: [
      [2.76, 0.35],
      [5.4, 0.12],
    ],
  },
  marimba: {
    freq: 523.3,
    gap: 0.12,
    length: 0.28,
    type: 'sine',
    gain: 0.26,
    overtones: [[4, 0.2]],
  },
  glass: {
    freq: 2093,
    gap: 0.12,
    length: 0.8,
    type: 'sine',
    gain: 0.09,
    overtones: [[1.5, 0.3]],
  },
  soft: { freq: 392, gap: 0.2, length: 0.7, type: 'sine', gain: 0.14 },
  retro: { freq: 660, gap: 0.09, length: 0.08, type: 'square', gain: 0.07 },
}

/** The notes for one sound and tone: a rising pair for done, falling for an error, a repeat for input. */
export function finishNotes(sound: Exclude<FinishSound, 'off'>, tone: FinishTone): Note[] {
  const voice = VOICES[sound]
  const shape = tone === 'done' ? [0, 7] : tone === 'error' ? [0, -5] : [0, 0]
  return shape.flatMap((semi, i) => {
    const freq = step(voice.freq, semi)
    const base = { at: i * voice.gap, length: voice.length, type: voice.type }
    return [
      { ...base, freq, gain: voice.gain },
      ...(voice.overtones ?? []).map(([ratio, level]) => ({
        ...base,
        freq: freq * ratio,
        // Overtones die away faster than the note, as on a struck bar.
        length: voice.length * 0.5,
        type: 'sine' as const,
        gain: voice.gain * level,
      })),
    ]
  })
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
 * Unlock audio on the user's first click or key press. A browser (WebKit, an
 * iOS WebView) keeps a context made outside a gesture suspended, and a lane
 * finishes outside one, so the context is made and resumed here instead.
 * Idempotent; listeners go away once audio runs.
 */
export function primeFinishSound(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window,
): void {
  if (primed || typeof target?.addEventListener !== 'function') return
  primed = true
  const unlock = (): void => {
    const ctx = audioContext()
    if (!ctx) return stop()
    ctx.resume().then(
      () => {
        if (ctx.state === 'running') stop()
      },
      () => {
        // Not a gesture the browser accepts; the next one tries again.
      },
    )
  }
  const stop = (): void => {
    for (const type of UNLOCK_EVENTS) target.removeEventListener(type, unlock, true)
  }
  for (const type of UNLOCK_EVENTS) target.addEventListener(type, unlock, true)
}

const UNLOCK_EVENTS = ['pointerdown', 'keydown'] as const
let primed = false

function schedule(
  ctx: AudioContext,
  sound: Exclude<FinishSound, 'off'>,
  tone: FinishTone,
  volume: number,
): void {
  const start = ctx.currentTime + 0.01
  const scale = Math.min(volume, 100) / 100
  for (const note of finishNotes(sound, tone)) {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = note.type
    osc.frequency.value = note.freq
    const t = start + note.at
    // A fast attack and an exponential tail: a bell, not a click.
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(Math.max(note.gain * scale, 0.0002), t + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + note.length)
    osc.connect(gain).connect(ctx.destination)
    osc.start(t)
    osc.stop(t + note.length + 0.05)
  }
}

/**
 * Play `sound` in `tone`. Returns false when it did not play: off, too soon
 * after the last one (unless `force`, for the settings preview), no audio, or
 * audio still locked.
 *
 * Nothing is scheduled on a suspended context: its clock stands still, so the
 * notes would wait and sound later on top of whatever plays next. A finish
 * while audio is locked stays silent; a preview (`force`, from a click) resumes
 * first and plays once audio runs.
 */
export function playFinishSound(
  sound: FinishSound,
  tone: FinishTone,
  {
    force = false,
    now = Date.now(),
    volume = 100,
  }: { force?: boolean; now?: number; volume?: number } = {},
): boolean {
  if (sound === 'off' || volume <= 0) return false
  if (!force && now - lastPlayedAt < FINISH_SOUND_GAP_MS) return false
  const ctx = audioContext()
  if (!ctx) return false
  if (ctx.state !== 'running') {
    if (!force) return false
    ctx.resume().then(
      () => {
        if (ctx.state === 'running') schedule(ctx, sound, tone, volume)
      },
      () => {
        // The browser refused; stay silent.
      },
    )
    lastPlayedAt = now
    return true
  }
  lastPlayedAt = now
  schedule(ctx, sound, tone, volume)
  return true
}

/** Tests only: forget the last play time, the context and the unlock listeners. */
export function resetFinishSoundForTest(): void {
  context = null
  primed = false
  lastPlayedAt = Number.NEGATIVE_INFINITY
}
