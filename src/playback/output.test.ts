import { describe, expect, it, vi } from 'vitest'
import { CMD, REG, degreesToPosition, positionDegrees } from '@ht/protocol'
import { newChannel, newShow } from '../show/model'
import { plan, planRamps, rampDegrees, ServoOutput, STALL_DEG, STALL_MS, type OutputBus } from './output'

function showWith(...keys: Array<[number, number]>) {
  const show = newShow()
  show.channels = [{ ...newChannel(0), maxSpeed: 100, keys: keys.map(([t, v], i) => ({ id: `${i}`, t, v, ease: 'linear' as const })) }]
  return show
}

describe('plan', () => {
  it('sends the curve as is on the first update, then limits the speed', () => {
    const show = showWith([0, 0], [100, 50])
    const first = plan(show, 100, new Map(), 20)
    expect(first[0]!.degrees).toBe(50)
    const limited = plan(show, 100, new Map([[show.channels[0]!.id, 0]]), 100)
    expect(limited[0]!.degrees).toBeCloseTo(10)
  })

  it('addresses each channel with its own protocol, or the show default', () => {
    const show = showWith()
    show.bus.protocol = 'can20b'
    show.channels.push({ ...newChannel(1), servo: { protocol: 'dronecan', servoId: 4, nodeId: 0 } })
    const [a, b] = plan(show, 0, new Map(), 20)
    expect(a!.target.protocol).toBe('can20b')
    expect(b!.target).toMatchObject({ protocol: 'dronecan', servoId: 4 })
  })
})

/** Servos that go where they are sent at once: a read gives the last position sent, or `position` before any. */
function fakeBus(position: number | null) {
  const writes: Array<{ servoId: number; addr: number; value: number }> = []
  const at = new Map<number, number>()
  const bus: OutputBus = {
    run: (work) => work(),
    ensureSpeed: vi.fn(async () => {}),
    write: vi.fn(async (to, addr, value) => {
      writes.push({ servoId: to.servoId, addr, value })
    }),
    // An update's positions go out as raw frames: 96 id addr 02 lo hi chk on
    // CAN 2.0A/B, or id addr lo hi C0 on DroneCAN.
    send: vi.fn(async ({ data: d }) => {
      if (d[0] === 0x96) writes.push({ servoId: d[1]!, addr: d[2]!, value: d[4]! | (d[5]! << 8) })
      else writes.push({ servoId: d[0]!, addr: d[1]!, value: d[2]! | (d[3]! << 8) })
      at.set(writes.at(-1)!.servoId, writes.at(-1)!.value)
    }),
    tryRead: vi.fn(async (to) => at.get(to.servoId) ?? position),
  }
  return { bus, writes }
}

/** Lets an update's bus transaction and its bookkeeping finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('ServoOutput', () => {
  it('eases from the position it reads on arming', async () => {
    const show = showWith([0, 60])
    let wall = 0
    const { bus, writes } = fakeBus(degreesToPosition(0))
    const out = new ServoOutput(bus, () => show, () => 0, undefined, () => wall)
    await out.arm()
    wall = 100
    out.disarm()
    out.tick()
    await settle()
    // Ramping in from 0, eased: 100 ms into a 6 s ramp has barely moved, not snapped to 60.
    expect(positionDegrees(writes.at(-1)!.value)).toBeGreaterThan(0)
    expect(positionDegrees(writes.at(-1)!.value)).toBeLessThan(0.5)
    // Without the ramp, the channel's max speed: 100 deg/s for 100 ms is 10 degrees.
    out.cancelRamps()
    wall = 200
    out.tick()
    await settle()
    expect(positionDegrees(writes.at(-1)!.value)).toBeCloseTo(10, 0)
  })

  it("sends an update's positions back to back, without the bus's pause after each write", async () => {
    const show = showWith([0, 20])
    show.channels.push({ ...show.channels[0]!, id: 'b', servo: { ...show.channels[0]!.servo, servoId: 2, nodeId: 2 } })
    show.channels.push({ ...show.channels[0]!, id: 'c', servo: { ...show.channels[0]!.servo, servoId: 3, nodeId: 3 } })
    const { bus, writes } = fakeBus(degreesToPosition(20))
    const out = new ServoOutput(bus, () => show, () => 0, undefined, () => 0)
    await out.arm()
    out.disarm()
    out.tick()
    await settle()
    expect(bus.write).not.toHaveBeenCalled()
    expect(writes.map((w) => w.servoId)).toEqual([show.channels[0]!.servo.servoId, 2, 3])
  })

  it('names the channels whose servo did not answer on arming', async () => {
    const show = showWith([0, 0])
    show.channels.push({ ...newChannel(1), name: 'Jaw' })
    const { bus } = fakeBus(null)
    vi.mocked(bus.tryRead).mockResolvedValueOnce(degreesToPosition(0))
    const out = new ServoOutput(bus, () => show, () => 0)
    await out.arm()
    out.disarm()
    expect(out.silent).toEqual(['Jaw'])
  })

  it('does not resend an unchanged position until the resend interval', async () => {
    const show = showWith([0, 0])
    let wall = 0
    const { bus, writes } = fakeBus(degreesToPosition(0))
    const out = new ServoOutput(bus, () => show, () => 0, undefined, () => wall)
    await out.arm()
    out.disarm()
    out.tick()
    await settle()
    wall = 20
    out.tick()
    await settle()
    expect(writes).toHaveLength(1)
    wall = 600
    out.tick()
    await settle()
    expect(writes).toHaveLength(2)
  })

  describe('going live', () => {
    /** Runs an update every 20 ms until `ms`, returning each update's position per servo ID, in degrees. */
    async function run(out: ServoOutput, writes: Array<{ servoId: number; value: number }>, setWall: (ms: number) => void, ms: number) {
      for (let at = 20; at <= ms; at += 20) {
        setWall(at)
        out.tick()
        await settle()
      }
      const by = new Map<number, number[]>()
      for (const w of writes) by.set(w.servoId, [...(by.get(w.servoId) ?? []), positionDegrees(w.value)])
      return by
    }

    it('ramps every servo in from where it was read, eased, arriving together', async () => {
      const show = showWith([0, 30])
      show.approachSpeed = 15
      show.channels.push({ ...newChannel(1), maxSpeed: 180, keys: [{ id: 'k', t: 0, v: -10, ease: 'linear' }] })
      let wall = 0
      const { bus, writes } = fakeBus(degreesToPosition(0))
      const out = new ServoOutput(bus, () => show, () => 0, undefined, () => wall)
      await out.arm()
      out.disarm()
      expect(out.ramping).toBe(true)
      // 30 degrees at 15 deg/s, eased: 1.5 x 30 / 15 = 3 s for both.
      const by = await run(out, writes, (ms) => (wall = ms), 3200)
      const a = by.get(1)!
      const b = by.get(2)!
      // Eased in: the first step is far below the top speed's 0.3 degrees per update.
      expect(a[0]!).toBeLessThan(0.05)
      // Never faster than the approach speed.
      for (let i = 1; i < a.length; i++) expect(Math.abs(a[i]! - a[i - 1]!)).toBeLessThanOrEqual(15 / 50 + 0.03)
      // Halfway in time, each is halfway there: they arrive together.
      expect(a[74]!).toBeCloseTo(15, 0)
      expect(b[74]!).toBeCloseTo(-5, 0)
      expect(a.at(-1)!).toBeCloseTo(30, 1)
      expect(b.at(-1)!).toBeCloseTo(-10, 1)
      expect(out.ramping).toBe(false)
    })

    it('sends nothing to a servo it could not read, and ramps it in once it answers', async () => {
      const show = showWith([0, 20])
      let wall = 0
      const { bus, writes } = fakeBus(null)
      const out = new ServoOutput(bus, () => show, () => 0, undefined, () => wall)
      await out.arm()
      out.disarm()
      expect(out.silent).toEqual([show.channels[0]!.name])
      await run(out, writes, (ms) => (wall = ms), 2900)
      expect(writes).toHaveLength(0)

      vi.mocked(bus.tryRead).mockResolvedValue(degreesToPosition(0))
      await run(out, writes, (ms) => (wall = 2900 + ms), 400)
      expect(out.silent).toEqual([])
      expect(out.ramping).toBe(true)
      expect(writes.length).toBeGreaterThan(0)
      expect(positionDegrees(writes[0]!.value)).toBeLessThan(0.5)
    })

    it('ramps again when the show has moved on by the time it arrives', async () => {
      const show = showWith([0, 10])
      show.approachSpeed = 30
      let wall = 0
      const { bus, writes } = fakeBus(degreesToPosition(0))
      const out = new ServoOutput(bus, () => show, () => 0, undefined, () => wall)
      await out.arm()
      out.disarm()
      // A scrub mid-ramp: the show now wants -20.
      show.channels[0]!.keys = [{ id: 'k', t: 0, v: -20, ease: 'linear' }]
      await run(out, writes, (ms) => (wall = ms), 520)
      expect(out.ramping).toBe(true)
      const by = await run(out, writes, (ms) => (wall = 520 + ms), 1600)
      const a = by.get(1)!
      for (let i = 1; i < a.length; i++) expect(Math.abs(a[i]! - a[i - 1]!)).toBeLessThanOrEqual(30 / 50 + 0.03)
      expect(a.at(-1)!).toBeCloseTo(-20, 1)
    })
  })

  describe('a jump while not playing', () => {
    async function settled(v: number) {
      const show = showWith([0, v])
      show.approachSpeed = 15
      let wall = 0
      const { bus, writes } = fakeBus(degreesToPosition(v))
      const out = new ServoOutput(bus, () => show, () => 0, undefined, () => wall)
      await out.arm()
      out.disarm()
      const tick = async (ms: number) => {
        wall += ms
        out.tick()
        await settle()
        return positionDegrees(writes.at(-1)!.value)
      }
      await tick(20)
      return { show, out, tick }
    }

    it('is ramped to, as going live is', async () => {
      const { show, out, tick } = await settled(50)
      // A pose held: the target drops 50 degrees at once.
      show.channels[0]!.keys = [{ id: 'k', t: 0, v: 0, ease: 'linear' }]
      const first = await tick(20)
      expect(out.ramping).toBe(true)
      expect(first).toBeGreaterThan(49.9)
      let prev = first
      // 1.5 x 50 / 15 = 5 s.
      for (let i = 0; i < 260; i++) {
        const at = await tick(20)
        expect(Math.abs(at - prev)).toBeLessThanOrEqual(15 / 50 + 0.03)
        prev = at
      }
      expect(prev).toBeCloseTo(0, 1)
    })

    it('is followed at max speed while playing', async () => {
      const { show, out, tick } = await settled(50)
      out.rampJumps = () => false
      show.channels[0]!.keys = [{ id: 'k', t: 0, v: 0, ease: 'linear' }]
      // The channel's 100 deg/s: 2 degrees in 20 ms.
      expect(await tick(20)).toBeCloseTo(48, 1)
      expect(out.ramping).toBe(false)
    })

    it('leaves small moves, like dragging a slider, to max speed', async () => {
      const { show, out, tick } = await settled(10)
      show.channels[0]!.keys = [{ id: 'k', t: 0, v: 11.5, ease: 'linear' }]
      expect(await tick(20)).toBeCloseTo(11.5, 1)
      expect(out.ramping).toBe(false)
    })

    it('is ramped to before playing, when play lets go of a pose', async () => {
      const { show, out, tick } = await settled(50)
      // Play drops the hold and is pressed in the same moment, so the
      // playing guard is already up when the target jumps.
      out.rampJumps = () => false
      show.channels[0]!.keys = [{ id: 'k', t: 0, v: 0, ease: 'linear' }]
      expect(out.easeToShow()).toBe(true)
      const first = await tick(20)
      expect(first).toBeGreaterThan(49.9)
      let prev = first
      for (let i = 0; i < 260; i++) {
        const at = await tick(20)
        expect(Math.abs(at - prev)).toBeLessThanOrEqual(15 / 50 + 0.03)
        prev = at
      }
      expect(out.ramping).toBe(false)
      expect(prev).toBeCloseTo(0, 1)
    })

    it('has nothing to ease when the figure is on the timeline', async () => {
      const { out } = await settled(50)
      expect(out.easeToShow()).toBe(false)
    })
  })

  describe('a blocked servo', () => {
    /**
     * One channel at 0, then sent toward `to`, on a servo whose actual
     * position `actual` makes from what it was last sent.
     */
    async function blocked(to: number, actual: (sent: number, tick: number) => number, maxSpeed = 100) {
      const show = showWith([0, 0])
      show.channels[0]!.maxSpeed = maxSpeed
      show.approachSpeed = 30
      let wall = 0
      let tickNo = 0
      const clock = { t: 0 }
      const { bus, writes } = fakeBus(degreesToPosition(0))
      const sent = () => (writes.length ? positionDegrees(writes.at(-1)!.value) : 0)
      vi.mocked(bus.tryRead).mockImplementation(async () => degreesToPosition(actual(sent(), tickNo)))
      const out = new ServoOutput(bus, () => show, () => clock.t, undefined, () => wall)
      const stalls: Array<[number, number]> = []
      out.onStall = (_id, held, was) => stalls.push([held, was])
      await out.arm()
      out.disarm()
      const tick = async () => {
        wall += 20
        tickNo++
        out.tick()
        await settle()
        return sent()
      }
      await tick()
      show.channels[0]!.keys = [{ id: 'k', t: 0, v: to, ease: 'linear' }]
      return { show, out, tick, stalls, clock }
    }

    it('is held where it is, not left pushing', async () => {
      // A desk at 40 degrees, the show at 50.
      const { out, tick, stalls } = await blocked(50, (sent) => Math.min(sent, 40))
      const after: number[] = []
      let contact = -1
      let caught = -1
      for (let i = 0; i < 400; i++) {
        const stalledBefore = stalls.length > 0
        const at = await tick()
        // Pressing into the desk by more than the allowance.
        if (contact < 0 && at > 40 + STALL_DEG + 1) contact = i
        if (caught < 0 && stalls.length) caught = i
        if (stalledBefore) after.push(at)
      }
      // Pushing hard for no more than the stall time and a few reads.
      expect((caught - contact) * 20).toBeLessThan(STALL_MS + 200)
      expect(stalls).toHaveLength(1)
      expect(stalls[0]![0]).toBeCloseTo(40, 1)
      // Caught before the ramp was far past the desk, and held there since.
      expect(stalls[0]![1]).toBeLessThan(50)
      expect(after.length).toBeGreaterThan(100)
      for (const at of after) expect(at).toBeCloseTo(40, 1)
      expect([...out.stalledChannels.values()][0]).toBeCloseTo(40, 1)
    })

    it('is held when it keeps hitting and bouncing off', async () => {
      const { tick, stalls } = await blocked(50, (sent, n) => Math.min(sent, n % 4 < 2 ? 40 : 30))
      for (let i = 0; i < 400; i++) await tick()
      expect(stalls).toHaveLength(1)
    })

    it('is not mistaken for one trailing a fast move', async () => {
      // 180 deg/s, a servo lagging 100 ms behind: 18 degrees short while it moves.
      const history: number[] = []
      const { show, out, tick, stalls, clock } = await blocked(0, (sent) => {
        history.push(sent)
        return history[Math.max(0, history.length - 6)]!
      }, 180)
      out.rampJumps = () => false
      show.channels[0]!.keys = [
        { id: 'a', t: 0, v: 0, ease: 'linear' },
        { id: 'b', t: 1000, v: 90, ease: 'linear' },
      ]
      for (let i = 0; i < 150; i++) {
        clock.t += 20
        await tick()
      }
      expect(stalls).toHaveLength(0)
    })

    it('follows the show again when released, ramped from where it was held', async () => {
      const { show, out, tick, stalls } = await blocked(50, (sent) => Math.min(sent, 40))
      for (let i = 0; i < 400; i++) await tick()
      expect(stalls).toHaveLength(1)
      show.channels[0]!.keys = [{ id: 'k', t: 0, v: 20, ease: 'linear' }]
      out.release(show.channels[0]!.id)
      expect(out.stalledChannels.size).toBe(0)
      expect(out.ramping).toBe(true)
      let prev = await tick()
      for (let i = 0; i < 200; i++) {
        const at = await tick()
        expect(Math.abs(at - prev)).toBeLessThan(1)
        prev = at
      }
      expect(prev).toBeCloseTo(20, 1)
    })

    it('logs what it sends, reads and does', async () => {
      const { out, tick } = await blocked(50, (sent) => Math.min(sent, 40))
      const lines: string[] = []
      out.onLog = (line) => lines.push(line)
      for (let i = 0; i < 400; i++) await tick()
      expect(lines.some((l) => / send Channel 1 /.test(l))).toBe(true)
      expect(lines.some((l) => / actual Channel 1 39\.99 sent /.test(l))).toBe(true)
      expect(lines.some((l) => / STALL Channel 1 held at 39\.99, was sent /.test(l))).toBe(true)
    })
  })

  describe('planRamps', () => {
    it('gives a servo already in place no ramp', () => {
      const show = showWith([0, 10])
      const id = show.channels[0]!.id
      expect(planRamps(show, show.channels, 0, new Map([[id, 10]]), 0).size).toBe(0)
    })

    it("keeps to a channel's own speed when it is lower", () => {
      const show = showWith([0, 10])
      show.approachSpeed = 15
      show.channels[0]!.maxSpeed = 5
      const id = show.channels[0]!.id
      const ramp = planRamps(show, show.channels, 0, new Map([[id, 0]]), 0).get(id)!
      expect(ramp.durationMs).toBeCloseTo(3000)
      expect(rampDegrees(ramp, 1500)).toBeCloseTo(5)
    })
  })

  describe('limp', () => {
    async function armedLimp(position: number) {
      const show = showWith([0, 20])
      const id = show.channels[0]!.id
      let wall = 0
      const { bus, writes } = fakeBus(position)
      const out = new ServoOutput(bus, () => show, () => 0, undefined, () => wall)
      await out.arm()
      out.disarm()
      await out.goLimp(id)
      return { show, id, out, writes, bus, advance: (ms: number) => (wall += ms) }
    }

    it('releases the motor and sends no positions while limp', async () => {
      const { out, writes, advance } = await armedLimp(degreesToPosition(0))
      expect(writes).toEqual([{ servoId: 1, addr: REG.POWER_CONTROL, value: CMD.POWER_FREE }])
      advance(200)
      out.tick()
      await settle()
      expect(writes.filter((w) => w.addr === REG.POS_NEW)).toHaveLength(0)
    })

    it('reports where the hand has moved it', async () => {
      const { out, id, bus, advance } = await armedLimp(degreesToPosition(0))
      const seen: Array<[string, number]> = []
      out.onLimpPosition = (channelId, degrees) => seen.push([channelId, degrees])
      vi.mocked(bus.tryRead).mockResolvedValue(degreesToPosition(33))
      advance(200)
      out.tick()
      await settle()
      expect(seen).toHaveLength(1)
      expect(seen[0]![0]).toBe(id)
      expect(seen[0]![1]).toBeCloseTo(33, 0)
    })

    it('engages where it was left: the target first, then the motor', async () => {
      const { out, id, bus, writes } = await armedLimp(degreesToPosition(0))
      vi.mocked(bus.tryRead).mockResolvedValue(degreesToPosition(-15))
      await out.engage(id)
      expect(writes.slice(-2)).toEqual([
        { servoId: 1, addr: REG.POS_NEW, value: degreesToPosition(-15) },
        { servoId: 1, addr: REG.POWER_CONTROL, value: CMD.POWER_ON },
      ])
      expect(out.limpChannels.size).toBe(0)
    })

    it('is not left marked limp when the release fails', async () => {
      const show = showWith([0, 0])
      const { bus } = fakeBus(null)
      vi.mocked(bus.write).mockRejectedValueOnce(new Error('gone'))
      const out = new ServoOutput(bus, () => show, () => 0)
      await expect(out.goLimp(show.channels[0]!.id)).rejects.toThrow('gone')
      expect(out.limpChannels.size).toBe(0)
    })
  })
})
