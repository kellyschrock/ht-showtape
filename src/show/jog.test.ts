import { describe, expect, it } from 'vitest'
import { degreesToPosition } from '@ht/protocol'
import { audibleChannels, newChannel, newShow, type Channel } from './model'
import { holdJog, jogRange, JOG_SPEED } from './jog'
import { sampleChannel, servoDegrees } from './sample'

function showWith(...patches: Array<Partial<Channel>>) {
  const show = newShow()
  show.channels = patches.map((p, i) => ({ ...newChannel(i), min: -30, max: 30, maxSpeed: 180, ...p }))
  return show
}

describe('jogRange', () => {
  it("is the servo's limits on the channel", () => {
    const c = { ...newChannel(0), trim: 5 }
    expect(jogRange(c, { min: degreesToPosition(-60), max: degreesToPosition(60) })).toEqual({ min: -65, max: 55 })
  })

  it('is a whole turn without servo limits', () => {
    const c = { ...newChannel(0), trim: 10, invert: true }
    expect(jogRange(c, null)).toEqual({ min: -170, max: 190 })
    expect(jogRange(c, { min: 0, max: 0 })).toEqual({ min: -170, max: 190 })
  })
})

describe('holdJog', () => {
  it("holds the value past the channel's limits, inside the range", () => {
    const show = showWith({ keys: [{ id: 'k', t: 0, v: 10, ease: 'linear' }] })
    const id = show.channels[0]!.id
    const held = holdJog(show, { channelId: id, value: 50, range: { min: -60, max: 60 } }).channels[0]!
    expect(sampleChannel(held, 1234)).toBe(50)
    expect(servoDegrees(held, 50)).toBe(50)
    const over = holdJog(show, { channelId: id, value: 90, range: { min: -60, max: 60 } }).channels[0]!
    expect(sampleChannel(over, 0)).toBe(60)
  })

  it('moves slowly', () => {
    const show = showWith({ maxSpeed: 180 }, { maxSpeed: 0 }, { maxSpeed: 10 })
    const range = { min: -60, max: 60 }
    const speeds = show.channels.map((c) => holdJog(show, { channelId: c.id, value: 0, range }).channels.find((x) => x.id === c.id)!.maxSpeed)
    expect(speeds).toEqual([JOG_SPEED, JOG_SPEED, 10])
  })

  it('leaves other channels alone, and moves a muted or unsoloed one', () => {
    const show = showWith({ mute: true }, { solo: true })
    const [a, b] = show.channels
    const held = holdJog(show, { channelId: a!.id, value: 0, range: { min: -60, max: 60 } })
    expect(held.channels[1]).toBe(b)
    expect(audibleChannels(held).map((c) => c.id)).toEqual([a!.id, b!.id])
  })
})
