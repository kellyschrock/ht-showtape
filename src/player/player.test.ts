import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { degreesToPosition, positionDegrees } from '@ht/protocol'
import { newChannel, newShow } from '../show/model'
import type { OutputBus } from '../playback/output'
import { Player } from './player'

function showWith(...keys: Array<[number, number]>) {
  const show = newShow()
  show.source.durationMs = 1000
  show.channels = [{ ...newChannel(0), keys: keys.map(([t, v], i) => ({ id: `${i}`, t, v, ease: 'linear' as const })) }]
  return show
}

function fakeBus(degrees: number | null) {
  const writes: Array<{ servoId: number; degrees: number }> = []
  const at = new Map<number, number>()
  const bus: OutputBus = {
    run: (work) => work(),
    ensureSpeed: vi.fn(async () => {}),
    write: vi.fn(async (to, _addr, value) => {
      writes.push({ servoId: to.servoId, degrees: positionDegrees(value) })
    }),
    // Positions go out as raw CAN 2.0A frames: 96 id addr 02 lo hi chk.
    send: vi.fn(async ({ data: d }) => {
      writes.push({ servoId: d[1]!, degrees: positionDegrees(d[4]! | (d[5]! << 8)) })
      at.set(d[1]!, d[4]! | (d[5]! << 8))
    }),
    // Servos that go where they are sent at once.
    tryRead: vi.fn(async (to) => at.get(to.servoId) ?? (degrees == null ? null : degreesToPosition(degrees))),
  }
  return { bus, writes }
}

/** The biggest move between two writes to one servo. */
function biggestStep(writes: ReadonlyArray<{ degrees: number }>): number {
  let most = 0
  for (let i = 1; i < writes.length; i++) most = Math.max(most, Math.abs(writes[i]!.degrees - writes[i - 1]!.degrees))
  return most
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'performance'] })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('Player', () => {
  it('eases to the first pose, plays, then eases back to rest', async () => {
    const show = showWith([0, 20], [1000, 40])
    const { bus, writes } = fakeBus(0)
    const player = new Player(bus, show, { homeSpeed: 60 })
    const played = player.play()

    // 20 degrees at 60 deg/s takes a third of a second; nothing has played yet.
    await vi.advanceTimersByTimeAsync(200)
    expect(player.state).toBe('homing')
    expect(player.runs).toBe(0)
    await vi.advanceTimersByTimeAsync(300)
    expect(player.state).toBe('playing')

    await vi.advanceTimersByTimeAsync(3000)
    await played
    expect(player.state).toBe('idle')
    expect(writes.some((w) => w.degrees >= 39)).toBe(true)
    expect(writes.at(-1)!.degrees).toBeCloseTo(0, 1)
    // Homing and resting never move faster than 60 deg/s at 50 Hz.
    expect(biggestStep(writes)).toBeLessThanOrEqual(60 / 50 + 0.1)
  })

  it('loops until stopped, then comes to rest', async () => {
    const show = showWith([0, 0], [1000, 10])
    const { bus, writes } = fakeBus(0)
    const player = new Player(bus, show, { loop: true, gapMs: 200, homeSpeed: 60 })
    const played = player.play()

    await vi.advanceTimersByTimeAsync(3000)
    expect(player.runs).toBeGreaterThanOrEqual(3)
    expect(player.state).not.toBe('idle')

    const stopped = player.stop()
    await vi.advanceTimersByTimeAsync(1000)
    await stopped
    await played
    expect(player.state).toBe('idle')
    expect(writes.at(-1)!.degrees).toBeCloseTo(0, 1)
  })

  it('eases back to the first pose between runs, rather than jumping', async () => {
    const show = showWith([0, 0], [1000, 40])
    show.channels[0]!.maxSpeed = 0
    const { bus, writes } = fakeBus(0)
    const player = new Player(bus, show, { loop: true, gapMs: 100, homeSpeed: 30 })
    const played = player.play()
    // Played through once (40 deg in 1 s), then 40 deg back at 30 deg/s, eased: 2 s.
    await vi.advanceTimersByTimeAsync(1300)
    const before = writes.length
    await vi.advanceTimersByTimeAsync(1000)
    expect(player.state).toBe('homing')
    expect(player.runs).toBe(1)
    expect(biggestStep(writes.slice(before))).toBeLessThanOrEqual(30 / 50 + 0.05)
    await vi.advanceTimersByTimeAsync(1500)
    expect(player.runs).toBe(2)
    const stopped = player.stop()
    await vi.advanceTimersByTimeAsync(5000)
    await stopped
    await played
  })

  it('holds a blocked servo and carries on, rather than waiting for it to arrive', async () => {
    const show = showWith([0, 0], [500, 40], [1500, 40])
    const { bus, writes } = fakeBus(0)
    // Something in the way at 25 degrees.
    const answer = vi.mocked(bus.tryRead).getMockImplementation()!
    vi.mocked(bus.tryRead).mockImplementation(async (to, addr, options) => {
      const at = await answer(to, addr, options)
      return at == null ? null : degreesToPosition(Math.min(positionDegrees(at), 25))
    })
    const log: string[] = []
    const player = new Player(bus, show, { homeSpeed: 60, log: (m) => log.push(m) })
    const played = player.play()
    await vi.advanceTimersByTimeAsync(1500)
    expect(log.some((m) => /Channel 1 stalled at 25\.0 deg/.test(m))).toBe(true)
    const since = writes.length
    await vi.advanceTimersByTimeAsync(2000)
    await played
    expect(player.state).toBe('idle')
    // Held at the obstruction from then on, through playing and resting.
    for (const w of writes.slice(since)) expect(w.degrees).toBeCloseTo(25, 0)
  })

  it('can be stopped while still homing', async () => {
    const show = showWith([0, 60])
    const { bus } = fakeBus(0)
    const player = new Player(bus, show, { homeSpeed: 10 })
    const played = player.play()
    await vi.advanceTimersByTimeAsync(500)
    const stopped = player.stop()
    await vi.advanceTimersByTimeAsync(2000)
    await stopped
    await played
    expect(player.runs).toBe(0)
    expect(player.state).toBe('idle')
  })

  it('homes and plays without a servo that never answers, sending it nothing', async () => {
    const show = showWith([0, 20], [1000, 40])
    show.channels.push({ ...newChannel(1), keys: [{ id: 'k', t: 0, v: 30, ease: 'linear' }] })
    const { bus, writes } = fakeBus(0)
    // Servo 2 never answers a position read.
    const answer = vi.mocked(bus.tryRead).getMockImplementation()!
    vi.mocked(bus.tryRead).mockImplementation(async (to, addr, options) => (to.servoId === 2 ? null : answer(to, addr, options)))
    const log: string[] = []
    const player = new Player(bus, show, { homeSpeed: 60, log: (m) => log.push(m) })
    const played = player.play()
    await vi.advanceTimersByTimeAsync(800)
    expect(player.state).toBe('playing')
    await vi.advanceTimersByTimeAsync(3000)
    await played
    expect(writes.some((w) => w.servoId === 2)).toBe(false)
    expect(log.some((m) => m.includes('Channel 2') && m.includes('sent nothing'))).toBe(true)
  })

  it('plays every channel even when the show was saved with one soloed', async () => {
    const show = showWith([0, 0])
    show.channels.push({ ...newChannel(1), solo: true })
    const { bus, writes } = fakeBus(0)
    const log: string[] = []
    const player = new Player(bus, show, { log: (m) => log.push(m) })
    const played = player.play()
    await vi.advanceTimersByTimeAsync(3000)
    await played
    expect(new Set(writes.map((w) => w.servoId))).toEqual(new Set([1, 2]))
    expect(log.some((m) => m.includes('Solo'))).toBe(true)
  })

  describe('a production', () => {
    function named(name: string, show: ReturnType<typeof showWith>) {
      show.name = name
      return show
    }

    it('plays its shows in order, easing from one to the next, then rests', async () => {
      const a = named('A', showWith([0, 0], [1000, 40]))
      const b = named('B', showWith([0, 0], [1000, -20]))
      for (const s of [a, b]) s.channels[0]!.maxSpeed = 0
      const { bus, writes } = fakeBus(0)
      const log: string[] = []
      const player = new Player(bus, [{ show: a, gapMs: 200 }, { show: b }], { homeSpeed: 30, log: (m) => log.push(m) })
      const played = player.play()
      await vi.advanceTimersByTimeAsync(1100)
      expect(player.showIndex).toBe(0)
      // A ends at 40, B starts at 0: held for the gap, then eased there.
      await vi.advanceTimersByTimeAsync(300)
      expect(player.state).toBe('homing')
      expect(player.showIndex).toBe(1)
      const before = writes.length
      await vi.advanceTimersByTimeAsync(1500)
      expect(biggestStep(writes.slice(before))).toBeLessThanOrEqual(30 / 50 + 0.05)
      await vi.advanceTimersByTimeAsync(5000)
      await played
      expect(player.state).toBe('idle')
      expect(player.runs).toBe(2)
      expect(writes.some((w) => w.degrees <= -19)).toBe(true)
      expect(writes.at(-1)!.degrees).toBeCloseTo(0, 1)
      expect(log).toEqual(expect.arrayContaining(['Playing 1/2: A', 'Moving to B', 'Playing 2/2: B', 'Production ended']))
    })

    it('holds a servo at rest through a show that leaves it out', async () => {
      const a = named('A', showWith([0, 10], [500, 10]))
      const b = named('B', showWith([0, 10], [500, 10]))
      b.channels.push({ ...newChannel(1), rest: 5, keys: [{ id: 'k', t: 0, v: 30, ease: 'linear' }] })
      const { bus, writes } = fakeBus(5)
      const player = new Player(bus, [{ show: a }, { show: b }], { homeSpeed: 60 })
      const played = player.play()
      // Servo 2 is read and kept at its rest of 5 while A plays.
      await vi.advanceTimersByTimeAsync(400)
      expect(player.showIndex).toBe(0)
      const during = writes.filter((w) => w.servoId === 2)
      expect(during.length).toBeGreaterThan(0)
      for (const w of during) expect(w.degrees).toBeCloseTo(5, 1)
      await vi.advanceTimersByTimeAsync(5000)
      await played
      expect(writes.some((w) => w.servoId === 2 && w.degrees >= 29)).toBe(true)
    })

    it('goes round again from the first show when it loops', async () => {
      const a = named('A', showWith([0, 0], [300, 0]))
      const b = named('B', showWith([0, 0], [300, 0]))
      const { bus } = fakeBus(0)
      const player = new Player(bus, [{ show: a }, { show: b }], { loop: true })
      const played = player.play()
      // Each show runs its full second.
      await vi.advanceTimersByTimeAsync(2500)
      expect(player.rounds).toBeGreaterThanOrEqual(2)
      expect(player.runs).toBeGreaterThanOrEqual(3)
      const stopped = player.stop()
      await vi.advanceTimersByTimeAsync(1000)
      await stopped
      await played
    })

    it('keeps a stalled servo held into the next show', async () => {
      const a = named('A', showWith([0, 0], [500, 40], [1000, 40]))
      const b = named('B', showWith([0, 40], [1000, 0]))
      const { bus, writes } = fakeBus(0)
      const answer = vi.mocked(bus.tryRead).getMockImplementation()!
      vi.mocked(bus.tryRead).mockImplementation(async (to, addr, options) => {
        const at = await answer(to, addr, options)
        return at == null ? null : degreesToPosition(Math.min(positionDegrees(at), 25))
      })
      const player = new Player(bus, [{ show: a }, { show: b }], { homeSpeed: 60 })
      const played = player.play()
      await vi.advanceTimersByTimeAsync(1100)
      const since = writes.length
      await vi.advanceTimersByTimeAsync(4000)
      await played
      expect(player.runs).toBe(2)
      for (const w of writes.slice(since)) expect(w.degrees).toBeCloseTo(25, 0)
    })
  })

  it('fails when the bus does', async () => {
    const show = showWith([0, 0])
    const { bus } = fakeBus(0)
    bus.send = vi.fn(async () => {
      throw new Error('adapter gone')
    })
    const player = new Player(bus, show)
    const played = player.play()
    const outcome = expect(played).rejects.toThrow('adapter gone')
    await vi.advanceTimersByTimeAsync(500)
    await outcome
    expect(player.state).toBe('idle')
  })
})
