import { create } from 'zustand'
import type { DegreeRange } from '../show/servoLimits'
import { clamp, roundDegrees } from '../show/sample'
import type { Jog } from '../show/jog'

/** The channel being moved from the Channel tab's slider, if any. See show/jog. */
interface JogState {
  jog: Jog | null
  /** Takes the channel off the timeline, holding `value`. */
  start(channelId: string, value: number, range: DegreeRange): void
  set(value: number): void
  nudge(by: number): void
  /** Hands the channel back to the timeline. */
  stop(): void
}

export const useJog = create<JogState>((set, get) => {
  function hold(jog: Jog, value: number): void {
    set({ jog: { ...jog, value: roundDegrees(clamp(value, jog.range.min, jog.range.max)) } })
  }
  return {
    jog: null,
    start(channelId, value, range) {
      hold({ channelId, value, range }, value)
    },
    set(value) {
      const jog = get().jog
      if (jog) hold(jog, value)
    },
    nudge(by) {
      const jog = get().jog
      if (jog) hold(jog, jog.value + by)
    },
    stop() {
      if (get().jog) set({ jog: null })
    },
  }
})
