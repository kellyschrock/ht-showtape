import type { Channel, Show } from './model'
import { clamp, roundDegrees } from './sample'
import { fromServo, hasLimits, channelRangeFrom, type DegreeRange, type ServoRange } from './servoLimits'

/**
 * Moving one servo by hand from the Channel tab, to find its end stops.
 *
 * While a channel is jogged it holds the slider's value instead of
 * following the timeline, the way a held pose does, so the output and the
 * monitor move it with everything else and nothing else writes to the
 * servo. The channel's own limits are lifted for it, since finding new
 * ones means going past the old; the servo's stored limits still hold,
 * because the servo enforces those itself. It moves no faster than
 * JOG_SPEED, so creeping up on a hard stop does not slam into it.
 */

export const JOG_SPEED = 30

export interface Jog {
  channelId: string
  /** Channel degrees, before invert and trim. */
  value: number
  /** How far the slider goes, in channel degrees. */
  range: DegreeRange
}

/**
 * The slider's range: the servo's stored limits, since it stops there
 * anyway, or a whole turn when it has none or they are not known.
 */
export function jogRange(channel: Channel, servo: ServoRange | null): DegreeRange {
  if (servo && hasLimits(servo)) return channelRangeFrom(channel, servo)
  const a = fromServo(channel, -180)
  const b = fromServo(channel, 180)
  return { min: roundDegrees(Math.min(a, b)), max: roundDegrees(Math.max(a, b)) }
}

/** The show with the jogged channel holding the slider's value. */
export function holdJog(show: Show, jog: Jog): Show {
  const soloing = show.channels.some((c) => c.solo)
  return {
    ...show,
    channels: show.channels.map((c) => {
      if (c.id !== jog.channelId) return c
      const v = clamp(jog.value, jog.range.min, jog.range.max)
      return {
        ...c,
        min: jog.range.min,
        max: jog.range.max,
        rest: v,
        keys: [{ id: 'jog', t: 0, v, ease: 'step' as const }],
        maxSpeed: c.maxSpeed > 0 ? Math.min(c.maxSpeed, JOG_SPEED) : JOG_SPEED,
        // Muted or left out of a solo, it would not move at all.
        mute: false,
        solo: soloing || c.solo,
      }
    }),
  }
}
