import { describe, expect, it } from 'vitest'
import { newChannel, newShow, type Show } from './model'
import {
  checkProduction,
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

describe('checkProduction', () => {
  const entry = (name: string, s: Show | null, gapMs = 0) => ({ name, show: s, gapMs })

  it('times the move between shows as the player makes it', () => {
    const a = show('A', { index: 0, v: 40 })
    const b = show('B', { index: 0, v: -20 })
    for (const s of [a, b]) s.source.durationMs = 2000
    const check = checkProduction([entry('A', a, 1000), entry('B', b)], { loop: false, homeSpeed: 30 })
    expect(check.problems).toEqual([])
    expect(check.moves).toHaveLength(1)
    // 60 degrees at 30 deg/s, eased: 1.5 × 60 / 30 = 3 s.
    expect(check.moves[0]).toMatchObject({ from: 0, to: 1, degrees: 60, channel: 'Channel 1', ms: 3000 })
    expect(check.totalMs).toBe(2000 + 1000 + 3000 + 2000)
  })

  it('adds the move back to the start when it loops', () => {
    const a = show('A', { index: 0, v: 10 })
    const b = show('B', { index: 0, v: 20 })
    const check = checkProduction([entry('A', a), entry('B', b)], { loop: true, homeSpeed: null })
    expect(check.moves.map((m) => [m.from, m.to])).toEqual([
      [0, 1],
      [1, 0],
    ])
  })

  it('refuses a show it could not read', () => {
    const check = checkProduction([{ name: 'gone.showtape', show: null, error: 'File not found', gapMs: 0 }], { loop: false, homeSpeed: null })
    expect(check.problems).toEqual(['gone.showtape: File not found.'])
  })

  it('warns of one servo with two names, and of a servo some shows leave out', () => {
    const a = show('A', { index: 0 }, { index: 1 })
    const b = show('B', { index: 0 })
    b.channels[0]!.name = 'Shoulder'
    const { warnings } = checkProduction([entry('A', a), entry('B', b)], { loop: false, homeSpeed: null })
    expect(warnings.some((w) => /Node 1, servo 1 has different names: Channel 1 in A; Shoulder in B/.test(w))).toBe(true)
    expect(warnings.some((w) => /Channel 2 \(node 2, servo 2\) is held at its rest through B/.test(w))).toBe(true)
  })
})
