import { degreesToPosition, positionDegrees } from '@ht/protocol'
import type { Channel } from './model'
import { roundDegrees } from './sample'

/**
 * A channel's limits against the ones stored in its servo.
 *
 * The channel's limits are in channel degrees, before invert and trim. The
 * servo's, POSITION/MIN (0xB2) and POSITION/MAX (0xB0), are absolute
 * positions, 0..16383 with 8192 at centre, the same counts a position is
 * sent in. The servo clamps every position it is sent into them, whatever
 * sends it, so they are what protects a mechanism when Motion Studio is not
 * the one driving it.
 */

export const POSITION_MIN_REG = 0xb2
export const POSITION_MAX_REG = 0xb0

/** The servo's stored limits, in counts. Min not below max means none are set. */
export interface ServoRange {
  min: number
  max: number
}

export interface DegreeRange {
  min: number
  max: number
}

/** Readings closer than this are the same limit: a count is 0.022°, keys are kept to 0.1°. */
const TOLERANCE = 0.1

const COUNTS_MAX = 16383

/** Degrees at the servo for a channel value, without the channel's clamp. */
export function atServo(channel: Channel, v: number): number {
  return (channel.invert ? -v : v) + channel.trim
}

/** The channel value for degrees at the servo, without the channel's clamp. */
export function fromServo(channel: Channel, degrees: number): number {
  const untrimmed = degrees - channel.trim
  return channel.invert ? -untrimmed : untrimmed
}

/** Where the channel's limits land at the servo. Invert swaps the ends. */
export function channelRangeAtServo(channel: Channel): DegreeRange {
  const a = atServo(channel, channel.min)
  const b = atServo(channel, channel.max)
  return { min: Math.min(a, b), max: Math.max(a, b) }
}

/** The servo limits that match the channel's, in counts. */
export function servoRangeFor(channel: Channel): ServoRange {
  const r = channelRangeAtServo(channel)
  const counts = (d: number) => Math.max(0, Math.min(COUNTS_MAX, degreesToPosition(d)))
  return { min: counts(r.min), max: counts(r.max) }
}

export function hasLimits(range: ServoRange): boolean {
  return range.min < range.max
}

/** The servo's limits in degrees at the servo. */
export function servoDegreeRange(range: ServoRange): DegreeRange {
  return { min: positionDegrees(range.min), max: positionDegrees(range.max) }
}

/**
 * The channel limits that match the servo's, in channel degrees, to the
 * nearest tenth. That is within the tolerance either way, so they compare
 * as a match, and a whole degree written to the servo comes back whole.
 */
export function channelRangeFrom(channel: Channel, range: ServoRange): DegreeRange {
  const d = servoDegreeRange(range)
  const a = fromServo(channel, d.min)
  const b = fromServo(channel, d.max)
  return { min: roundDegrees(Math.min(a, b)), max: roundDegrees(Math.max(a, b)) }
}

export type LimitCheck =
  /** The servo has no limits stored, so only the channel's protect the mechanism. */
  | { kind: 'unset' }
  | { kind: 'match' }
  /** The servo stops short of the channel's range. `allowed` is what it lets through, in channel degrees. */
  | { kind: 'clipped'; allowed: DegreeRange }
  /** The servo allows more than the channel, so it only protects while Motion Studio drives it. */
  | { kind: 'wider'; allowed: DegreeRange }

export function compareLimits(channel: Channel, range: ServoRange): LimitCheck {
  if (!hasLimits(range)) return { kind: 'unset' }
  const servo = servoDegreeRange(range)
  const want = channelRangeAtServo(channel)
  const allowed = channelRangeFrom(channel, range)
  if (want.min < servo.min - TOLERANCE || want.max > servo.max + TOLERANCE) return { kind: 'clipped', allowed }
  if (want.min > servo.min + TOLERANCE || want.max < servo.max - TOLERANCE) return { kind: 'wider', allowed }
  return { kind: 'match' }
}
