import { create } from 'zustand'
import { REG, decodeModel, positionDegrees } from '@ht/protocol'
import { getBus } from '@ht/stores/connection'
import { servoKey, useServos } from '@ht/stores/servos'
import { commit, readRegister } from '@ht/services/servo'
import type { Target } from '@ht/services/bus'
import type { Channel } from '../show/model'
import { POSITION_MAX_REG, POSITION_MIN_REG, fromServo, servoRangeFor, type ServoRange } from '../show/servoLimits'

/**
 * The position limits stored in the selected channel's servo, so they can
 * be checked and set from the editor instead of the config tool.
 *
 * One servo at a time: the one the Channel tab is showing. A read that
 * finishes after the selection has moved on is dropped.
 */

export interface LimitsOutcome {
  tone: 'ok' | 'warn' | 'bad'
  text: string
}

interface ServoLimitsState {
  /** servoKey of the servo the rest describes. */
  key: string | null
  range: ServoRange | null
  busy: 'reading' | 'writing' | null
  progress: string
  error: string | null
  outcome: LimitsOutcome | null

  read(target: Target): Promise<void>
  /** Writes the channel's limits to the servo, saves them, and reads them back. */
  write(channel: Channel, target: Target): Promise<void>
  /** Where the servo is now, as a channel value, ignoring the channel's limits. */
  readHere(channel: Channel, target: Target): Promise<number | null>
  forget(): void
}

const POSITION_MASK = 16383

const s16 = (v: number) => (v >= 0x8000 ? v - 0x10000 : v)

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** SR models need longer after a save. Unknown models get the longer wait. */
function isSr(target: Target): boolean {
  const entry = useServos.getState().entries.find((e) => servoKey(e) === servoKey(target))
  return entry?.productNo == null || decodeModel(entry.productNo).sr
}

export const useServoLimits = create<ServoLimitsState>((set, get) => ({
  key: null,
  range: null,
  busy: null,
  progress: '',
  error: null,
  outcome: null,

  async read(target) {
    const bus = getBus()
    const key = servoKey(target)
    if (!bus) return
    set({ key, range: null, busy: 'reading', error: null, outcome: null, progress: '' })
    try {
      const min = await readRegister(bus, target, POSITION_MIN_REG)
      const max = await readRegister(bus, target, POSITION_MAX_REG)
      if (get().key === key) set({ range: { min: s16(min), max: s16(max) } })
    } catch (error) {
      if (get().key === key) set({ error: `Could not read the servo's limits: ${message(error)}` })
    } finally {
      if (get().key === key) set({ busy: null })
    }
  },

  async write(channel, target) {
    const bus = getBus()
    const key = servoKey(target)
    if (!bus) return
    const want = servoRangeFor(channel)
    const writes = new Map([
      [POSITION_MIN_REG, want.min],
      [POSITION_MAX_REG, want.max],
    ])
    set({ key, busy: 'writing', error: null, outcome: null, progress: 'Writing' })
    try {
      const result = await commit(bus, target, writes, new Map(), {
        sr: isSr(target),
        onStep: (text) => {
          if (get().key === key) set({ progress: text })
        },
      })
      const min = await readRegister(bus, target, POSITION_MIN_REG)
      const max = await readRegister(bus, target, POSITION_MAX_REG)
      if (get().key !== key) return
      set({
        range: { min: s16(min), max: s16(max) },
        outcome: result.mismatches.length
          ? { tone: 'bad', text: 'The servo read back different limits from the ones written.' }
          : result.resetConfirmed
            ? { tone: 'ok', text: 'Saved to the servo. It reset and read back the new limits.' }
            : { tone: 'warn', text: 'The limits read back as written, but the reset could not be confirmed.' },
      })
    } catch (error) {
      if (get().key === key) set({ error: `Could not write the servo's limits: ${message(error)}` })
    } finally {
      if (get().key === key) set({ busy: null, progress: '' })
    }
  },

  async readHere(channel, target) {
    const bus = getBus()
    if (!bus) return null
    try {
      const counts = await readRegister(bus, target, REG.POSITION)
      return fromServo(channel, positionDegrees(counts & POSITION_MASK))
    } catch (error) {
      set({ error: `Could not read where the servo is: ${message(error)}` })
      return null
    }
  },

  forget() {
    set({ key: null, range: null, busy: null, progress: '', error: null, outcome: null })
  },
}))
