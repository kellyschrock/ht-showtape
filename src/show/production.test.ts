import { describe, expect, it } from 'vitest'
import { newChannel, newShow, type Show } from './model'
import {
  newProduction,
  parseProduction,
  productionProblem,
  ProductionFormatError,
  serializeProduction,
  servoKey,
  stagesOf,
} from './production'

function show(name: string, ...channels: Array<{ index: number; v?: number; rest?: number }>): Show {
  const s = newShow()
  s.name = name
  s.channels = channels.map(({ index, v, rest }) => ({
    ...newChannel(index),
    rest: rest ?? 0,
    keys: v == null ? [] : [{ id: 'k', t: 0, v, ease: 'linear' as const }],
  }))
  return s
}

describe('parseProduction', () => {
  it('reads back what it writes', () => {
    const p = { ...newProduction('Lobby'), entries: [{ file: 'a.showtape', gapMs: 2000 }, { file: 'b.showtape', gapMs: 0 }] }
    expect(parseProduction(JSON.parse(serializeProduction(p)))).toEqual(p)
  })

  it('refuses a show file, or a production with no shows', () => {
    expect(() => parseProduction(newShow())).toThrow(ProductionFormatError)
    expect(() => parseProduction(newProduction())).toThrow(/no shows/)
  })

  it('fills in a missing gap, loop and home speed', () => {
    const p = parseProduction({ format: 'hitec-showtape-production', version: 1, entries: [{ file: 'a.showtape' }] })
    expect(p.entries[0]!.gapMs).toBe(0)
    expect(p.loop).toBe(true)
    expect(p.homeSpeed).toBeNull()
  })
})

describe('stagesOf', () => {
  it('gives every show every servo, matched by the servo it drives', () => {
    const a = show('A', { index: 0, v: 10 })
    const b = show('B', { index: 1, v: 20 }, { index: 0, v: 30 })
    const [sa, sb] = stagesOf([a, b])
    const ids = [servoKey(a.channels[0]!), servoKey(b.channels[0]!)]
    expect(sa!.channels.map((c) => c.id)).toEqual(ids)
    expect(sb!.channels.map((c) => c.id)).toEqual(ids)
    // Each show's own keys; a servo it leaves out has none, so sits at rest.
    expect(sa!.channels[1]!.keys).toEqual([])
    expect(sb!.channels[0]!.keys[0]!.v).toBe(30)
    expect(sb!.channels[1]!.keys[0]!.v).toBe(20)
  })

  it('keeps two channels in one show on the same servo apart', () => {
    const a = show('A', { index: 0 }, { index: 0 })
    const [sa] = stagesOf([a])
    expect(new Set(sa!.channels.map((c) => c.id)).size).toBe(2)
  })

  it('turns pose cues into keys before matching', () => {
    const a = show('A', { index: 0 })
    a.poses = [{ id: 'p', name: 'Up', values: { 'Channel 1': 25 } }]
    a.cues = [{ id: 'q', t: 100, poseId: 'p', holdMs: 0, ease: 'linear' }]
    const [sa] = stagesOf([a])
    expect(sa!.channels[0]!.keys.some((k) => k.v === 25)).toBe(true)
  })
})

describe('productionProblem', () => {
  it('refuses shows at different bitrates', () => {
    const a = show('A', { index: 0 })
    const b = show('B', { index: 0 })
    expect(productionProblem([{ name: 'a', show: a }, { name: 'b', show: b }])).toBeNull()
    b.bus = { ...b.bus, speedCode: a.bus.speedCode + 1 }
    expect(productionProblem([{ name: 'a', show: a }, { name: 'b', show: b }])).toMatch(/bitrate/)
  })
})
