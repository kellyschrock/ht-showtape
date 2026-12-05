import { describe, expect, it } from 'vitest'
import { degreesToPosition } from '@ht/protocol'
import { newChannel, type Channel } from './model'
import { channelRangeFrom, compareLimits, fromServo, servoRangeFor } from './servoLimits'

function channel(patch: Partial<Channel> = {}): Channel {
  return { ...newChannel(0), min: -45, max: 30, trim: 0, invert: false, ...patch }
}

const range = (min: number, max: number) => ({ min: degreesToPosition(min), max: degreesToPosition(max) })

describe('servoRangeFor', () => {
  it('puts the channel limits into counts', () => {
    expect(servoRangeFor(channel())).toEqual(range(-45, 30))
  })

  it('applies trim', () => {
    expect(servoRangeFor(channel({ trim: 10 }))).toEqual(range(-35, 40))
  })

  it('swaps the ends when inverted', () => {
    expect(servoRangeFor(channel({ invert: true }))).toEqual(range(-30, 45))
    expect(servoRangeFor(channel({ invert: true, trim: 5 }))).toEqual(range(-25, 50))
  })

  it('stays within a turn', () => {
    expect(servoRangeFor(channel({ min: -180, max: 180, trim: 20 }))).toEqual({ min: degreesToPosition(-160), max: 16383 })
  })
})

describe('channelRangeFrom', () => {
  it('undoes trim and invert', () => {
    const c = channel({ invert: true, trim: 5 })
    expect(channelRangeFrom(c, servoRangeFor(c))).toEqual({ min: -45, max: 30 })
  })

  it('rounds to a tenth', () => {
    // 1000 counts either side of center is ±21.97°.
    expect(channelRangeFrom(channel(), { min: 8192 - 1000, max: 8192 + 1000 })).toEqual({ min: -22, max: 22 })
  })
})

describe('compareLimits', () => {
  it('matches limits written from the channel', () => {
    for (const patch of [{}, { trim: 7.5 }, { invert: true }, { invert: true, trim: -3 }]) {
      const c = channel(patch)
      expect(compareLimits(c, servoRangeFor(c)).kind).toBe('match')
    }
  })

  it('reports a servo that stops short, with what it lets through', () => {
    expect(compareLimits(channel(), range(-30, 30))).toEqual({ kind: 'clipped', allowed: { min: -30, max: 30 } })
    // Inverted, the servo's low end is the channel's high end.
    expect(compareLimits(channel({ invert: true }), range(-20, 45))).toEqual({ kind: 'clipped', allowed: { min: -45, max: 20 } })
  })

  it('reports a servo that allows more than the channel', () => {
    expect(compareLimits(channel(), range(-90, 90))).toEqual({ kind: 'wider', allowed: { min: -90, max: 90 } })
  })

  it('reports no limits when min is not below max', () => {
    expect(compareLimits(channel(), { min: 0, max: 0 }).kind).toBe('unset')
    expect(compareLimits(channel(), { min: 9000, max: 8000 }).kind).toBe('unset')
  })
})

describe('fromServo', () => {
  it('is where a servo position lands on the channel, outside its limits too', () => {
    expect(fromServo(channel({ trim: 10 }), 70)).toBe(60)
    expect(fromServo(channel({ invert: true, trim: 10 }), 70)).toBe(-60)
  })
})
