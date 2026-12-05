import { CMD, REG, degreesToPosition, positionDegrees, writeFrame, type Address } from '@ht/protocol'
import type { Bus, Target } from '@ht/services/bus'
import { audibleChannels, effectiveProtocol, type Channel, type Show } from '../show/model'
import { clamp, sampleChannel, servoDegrees, slew } from '../show/sample'

/**
 * Sends the show to the servos.
 *
 * Each update samples every channel that should move, limits how far it may
 * travel since the last update, and writes the target position. All of a
 * update's writes go in one bus transaction. If the bus has not finished the
 * previous update when the next is due, the new one is dropped rather than
 * queued: a late position is worse than a skipped one, and a queue would
 * fall further behind the music with every update.
 *
 * Nothing on the bus acknowledges a write, so an unchanged position is
 * still resent now and then, in case a frame was lost.
 *
 * An update's positions go out back to back, without the pause ht-servo's
 * Bus.write leaves after each write. That pause is 10 ms, so three servos
 * took longer than a 50 Hz update, every other update was dropped, and each
 * servo moved in uneven steps. The scan sends frames back to back too.
 *
 * A limp channel has its motor released so it can be moved by hand. It is
 * sent nothing; its position is read instead, a few times a second.
 *
 * Going live, nobody chose where the figure starts from, so each servo is
 * ramped from where it is read to be to where the show has it: eased in
 * and out, at no more than the show's approach speed, and timed so every
 * servo arrives together. The figure passes through in-between poses
 * rather than each joint finishing on its own. A servo whose position
 * cannot be read is sent nothing at all, since there is nothing to ramp
 * from; it is asked again every few seconds (each unanswered read holds the
 * bus for its timeout), and ramped in when it answers.
 *
 * The same goes for any other sudden change in where the show has a servo
 * while it is not playing: holding a pose, letting go of one, a click on
 * the ruler. The figure is being put somewhere, not performing, so it is
 * ramped there the same way rather than sent at the channel's max speed.
 * Playing, the curve is followed as drawn; its moves were chosen.
 *
 * Each update also reads one servo's actual position, in turn. A servo that
 * stays well short of where it was sent, by more than its speed explains,
 * is blocked: against a table, a person, or a stop. It is stalled: held
 * where it actually is, and sent nothing else until it is released, rather
 * than left pushing. Pushing is what breaks things, and a servo that cuts
 * out against an obstruction and grabs again will hammer at it.
 *
 * onLog, when set, is told everything sent and read, a line at a time.
 */

/** The part of ht-servo's Bus this needs, so tests can stand in for it. */
export type OutputBus = Pick<Bus, 'run' | 'ensureSpeed' | 'write' | 'send' | 'tryRead'>

const RESEND_MS = 500
const LIMP_READ_MS = 100
const UNREAD_RETRY_MS = 3000
/** Closer than this, a servo is already where the show has it and needs no ramp. */
const RAMP_MIN_DEG = 0.05
/** A ramp that ends this far from where the show now has the servo is followed by another. */
const RERAMP_DEG = 0.5
/** A target that jumps this far from where the servo was told to be is ramped to. */
const JUMP_DEG = 2
const POSITION_MASK = 16383
/** How far short of where it was sent, beyond what its speed explains, a servo may sit. */
export const STALL_DEG = 3
/** How long a moving servo may trail what it is sent, in seconds of that speed. */
const STALL_LAG_S = 0.15
/** How long it may stay short before it is stalled. */
export const STALL_MS = 400

const fixed = (degrees: number) => degrees.toFixed(2)

export interface OutputStats {
  /** Updates whose writes reached the bus in the last second. */
  achievedHz: number
  /** Updates dropped because the bus was still busy, since arming. */
  dropped: number
  /** Writes sent since arming. */
  writes: number
}

export function channelTarget(show: Show, channel: Channel): Target {
  return {
    protocol: effectiveProtocol(show, channel),
    servoId: channel.servo.servoId,
    nodeId: channel.servo.nodeId,
    speedCode: show.bus.speedCode,
  }
}

export interface PlannedWrite {
  channelId: string
  target: Target
  /** Where the show has the servo, in degrees at the servo. */
  want: number
  degrees: number
  counts: number
}

/** One servo's move from where it was found to where the show has it. Degrees at the servo. */
export interface Ramp {
  from: number
  to: number
  startAt: number
  durationMs: number
}

/** The ramp's top speed for a channel: the show's approach speed, or the channel's own limit if lower. */
export function approachSpeed(show: Show, channel: Channel): number {
  return channel.maxSpeed > 0 ? Math.min(channel.maxSpeed, show.approachSpeed) : show.approachSpeed
}

/**
 * Ramps from `from` to where the show has each channel at `t`, all ending
 * together. Smoothstep peaks at 1.5 times its average speed, so each needs
 * 1.5 × distance / speed; the slowest sets the time for all of them.
 * Channels already in place get none.
 */
export function planRamps(
  show: Show,
  channels: readonly Channel[],
  t: number,
  from: ReadonlyMap<string, number>,
  startAt: number
): Map<string, Ramp> {
  const moves: Array<{ id: string; from: number; to: number }> = []
  let durationMs = 0
  for (const channel of channels) {
    const start = from.get(channel.id)
    if (start == null) continue
    const to = servoDegrees(channel, sampleChannel(channel, t))
    const distance = Math.abs(to - start)
    if (distance < RAMP_MIN_DEG) continue
    moves.push({ id: channel.id, from: start, to })
    durationMs = Math.max(durationMs, (1.5 * distance * 1000) / approachSpeed(show, channel))
  }
  return new Map(moves.map((m) => [m.id, { from: m.from, to: m.to, startAt, durationMs }]))
}

/** Where a ramp has the servo at `at`. */
export function rampDegrees(ramp: Ramp, at: number): number {
  const u = clamp((at - ramp.startAt) / ramp.durationMs, 0, 1)
  return ramp.from + (ramp.to - ramp.from) * u * u * (3 - 2 * u)
}

/**
 * Where each channel should be told to go at `t`, given where it was last
 * told to go `dtMs` ago. Pure, so the limits can be tested without a bus.
 * Muted channels are left out: they hold wherever they last were.
 */
export function plan(show: Show, t: number, last: ReadonlyMap<string, number>, dtMs: number): PlannedWrite[] {
  return audibleChannels(show).map((channel) => {
    const want = servoDegrees(channel, sampleChannel(channel, t))
    const prev = last.get(channel.id)
    const degrees = prev == null ? want : slew(prev, want, channel.maxSpeed, dtMs)
    return { channelId: channel.id, target: channelTarget(show, channel), want, degrees, counts: degreesToPosition(degrees) }
  })
}

function nameOf(show: Show, channelId: string): string {
  return show.channels.find((c) => c.id === channelId)?.name ?? channelId
}

export class ServoOutput {
  private timer: ReturnType<typeof setInterval> | null = null
  private busy = false
  private lastDegrees = new Map<string, number>()
  private lastSent = new Map<string, { counts: number; at: number }>()
  private lastTickAt = 0
  private completions: number[] = []
  private stats_: OutputStats = { achievedHz: 0, dropped: 0, writes: 0 }
  private silent_: string[] = []
  private limp = new Set<string>()
  private lastLimpRead = 0
  private ramps = new Map<string, Ramp>()
  private lastUnreadTry = 0
  /** Where the show had each servo on the last update, to tell a jump from a move. */
  private lastWant = new Map<string, number>()
  /** Stalled channels, and where each is held. */
  private stalled = new Map<string, number>()
  /** When each channel was first read to be short of where it was sent. */
  private shortSince = new Map<string, number>()
  /** How fast each channel is being sent, in degrees a second. */
  private sendSpeed = new Map<string, number>()
  private checkNext = 0
  private armedAt = 0

  /** Called when a servo is stalled, with where it is held and where it had been sent, in degrees at the servo. */
  onStall: ((channelId: string, held: number, sent: number) => void) | null = null
  /** Called with a line of text for everything sent and read, for a log. */
  onLog: ((line: string) => void) | null = null

  /** Called with each limp channel's position as it is read, in degrees at the servo. */
  onLimpPosition: ((channelId: string, degrees: number) => void) | null = null

  /**
   * Whether a sudden jump in where the show has a servo is ramped to, as
   * going live is. True unless the show is playing, when the curve rules.
   */
  rampJumps: () => boolean = () => true

  constructor(
    private readonly bus: OutputBus,
    private readonly getShow: () => Show,
    private readonly getTime: () => number,
    private readonly onError: (error: unknown) => void = () => {},
    private readonly wallClock: () => number = () => performance.now()
  ) {}

  get armed(): boolean {
    return this.timer != null
  }

  get stats(): OutputStats {
    return this.stats_
  }

  /** True while any servo is still ramping in from where it was found. */
  get ramping(): boolean {
    return this.ramps.size > 0
  }

  /**
   * Names of the channels whose servo has not answered a position read
   * since arming. They are sent nothing until it does. Usually a channel
   * pointed at an address nothing is on.
   */
  get silent(): readonly string[] {
    return this.silent_
  }

  /** The channels whose motor is released. */
  get limpChannels(): ReadonlySet<string> {
    return this.limp
  }

  /** Stalled channels, and where each is held, in degrees at the servo. */
  get stalledChannels(): ReadonlyMap<string, number> {
    return this.stalled
  }

  /** Where each channel was last told to go, in degrees at the servo. */
  get positions(): ReadonlyMap<string, number> {
    return this.lastDegrees
  }

  /**
   * Starts sending. Each servo's present position is read first, so the
   * speed limit eases it from where it actually is rather than snapping it
   * to the show on the first update.
   */
  async arm(): Promise<void> {
    if (this.timer) return
    const show = this.getShow()
    this.lastDegrees.clear()
    this.lastSent.clear()
    this.ramps.clear()
    this.lastWant.clear()
    this.stalled.clear()
    this.shortSince.clear()
    this.sendSpeed.clear()
    this.stats_ = { achievedHz: 0, dropped: 0, writes: 0 }
    this.armedAt = this.wallClock()
    this.log(`arm ${show.channels.length} channels, ${show.outputHz} Hz, go-live ${show.approachSpeed} deg/s`)
    const silent: string[] = []
    await this.bus.run(async () => {
      for (const channel of show.channels) {
        const target = channelTarget(show, channel)
        await this.bus.ensureSpeed(target.speedCode)
        const counts = await this.bus.tryRead(target, REG.POSITION, { tries: 3 })
        if (counts != null) this.lastDegrees.set(channel.id, positionDegrees(counts & POSITION_MASK))
        else silent.push(channel.name)
        this.log(`read ${channel.name} ${counts == null ? 'no reply' : fixed(positionDegrees(counts & POSITION_MASK))}`)
      }
    })
    this.silent_ = silent
    this.lastTickAt = this.wallClock()
    this.lastUnreadTry = this.lastTickAt
    // Read again, since the reads took time and a pose or the playhead may have moved.
    const now = this.getShow()
    this.ramps = planRamps(now, audibleChannels(now), this.getTime(), this.lastDegrees, this.lastTickAt)
    this.logRamps(now, this.ramps)
    this.timer = setInterval(() => this.tick(), 1000 / show.outputHz)
  }

  /**
   * Drops every ramp, leaving each servo to the channel's max speed from
   * wherever it has gotten to. For when where the show wants the figure has
   * changed completely, as when the player is stopped while homing.
   */
  cancelRamps(): void {
    this.ramps.clear()
  }

  /**
   * Ramps every servo that is more than a small step from where the show
   * has it now, as a jump while paused is. For just before playing, when a
   * held pose or the Move slider has let go and the figure is elsewhere.
   * True if any servo has a ramp to finish, new or already under way.
   */
  easeToShow(): boolean {
    const show = this.getShow()
    const t = this.getTime()
    const at = this.wallClock()
    const planned = plan(show, t, this.lastDegrees, 0).filter((w) => !this.limp.has(w.channelId) && this.lastDegrees.has(w.channelId))
    const off: Channel[] = []
    for (const w of planned) {
      this.lastWant.set(w.channelId, w.want)
      if (this.ramps.has(w.channelId) || this.stalled.has(w.channelId)) continue
      if (Math.abs(w.want - this.lastDegrees.get(w.channelId)!) <= JUMP_DEG) continue
      const channel = show.channels.find((c) => c.id === w.channelId)
      if (channel) off.push(channel)
    }
    const ramps = planRamps(show, off, t, this.lastDegrees, at)
    for (const [id, ramp] of ramps) this.ramps.set(id, ramp)
    this.logRamps(show, ramps)
    return this.ramping
  }

  /**
   * Lets a stalled channel follow the show again, ramped from where it was
   * held. Clear whatever blocked it first.
   */
  release(channelId: string): void {
    const held = this.stalled.get(channelId)
    if (held == null) return
    this.stalled.delete(channelId)
    this.shortSince.delete(channelId)
    const show = this.getShow()
    const channel = show.channels.find((c) => c.id === channelId)
    this.log(`release ${channel?.name ?? channelId}`)
    if (!channel) return
    const ramps = planRamps(show, [channel], this.getTime(), new Map([[channelId, held]]), this.wallClock())
    for (const [id, ramp] of ramps) this.ramps.set(id, ramp)
    this.logRamps(show, ramps)
  }

  disarm(): void {
    if (this.timer) this.log('disarm')
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** Releases a channel's motor so it can be moved by hand. */
  async goLimp(channelId: string): Promise<void> {
    const show = this.getShow()
    const channel = show.channels.find((c) => c.id === channelId)
    if (!channel || this.limp.has(channelId)) return
    const target = channelTarget(show, channel)
    // Marked first, so no update sends it a position after the release.
    this.limp.add(channelId)
    this.ramps.delete(channelId)
    this.stalled.delete(channelId)
    this.shortSince.delete(channelId)
    try {
      await this.bus.run(async () => {
        await this.bus.ensureSpeed(target.speedCode)
        await this.bus.write(target as Address, REG.POWER_CONTROL, CMD.POWER_FREE)
      })
    } catch (error) {
      this.limp.delete(channelId)
      throw error
    }
  }

  /**
   * Turns a limp channel's motor back on where it now is. Its target is set
   * to that position first, or it would spring back to the last one it was
   * sent.
   */
  async engage(channelId: string): Promise<void> {
    if (!this.limp.has(channelId)) return
    const show = this.getShow()
    const channel = show.channels.find((c) => c.id === channelId)
    if (!channel) {
      this.limp.delete(channelId)
      return
    }
    const target = channelTarget(show, channel)
    await this.bus.run(async () => {
      await this.bus.ensureSpeed(target.speedCode)
      const counts = await this.bus.tryRead(target, REG.POSITION, { tries: 3 })
      if (counts != null) this.lastDegrees.set(channelId, positionDegrees(counts & POSITION_MASK))
      const held = this.lastDegrees.get(channelId)
      if (held != null) {
        const heldCounts = degreesToPosition(held)
        await this.bus.write(target as Address, REG.POS_NEW, heldCounts)
        this.lastSent.set(channelId, { counts: heldCounts, at: this.wallClock() })
      }
      await this.bus.write(target as Address, REG.POWER_CONTROL, CMD.POWER_ON)
    })
    this.limp.delete(channelId)
  }

  /** Engages every limp channel. */
  async engageAll(): Promise<void> {
    for (const id of [...this.limp]) await this.engage(id)
  }

  /** Public for tests; the interval calls it. */
  tick(): void {
    const at = this.wallClock()
    if (this.busy) {
      this.stats_ = { ...this.stats_, dropped: this.stats_.dropped + 1 }
      return
    }
    const dtMs = at - this.lastTickAt
    this.lastTickAt = at
    const show = this.getShow()
    const t = this.getTime()
    // A servo never read is sent nothing: there is nowhere known to ease it from.
    const planned = plan(show, t, this.lastDegrees, dtMs).filter((w) => !this.limp.has(w.channelId) && this.lastDegrees.has(w.channelId))
    this.rampJumped(show, planned, t, at)
    const writes = planned.map((w) => {
      const held = this.stalled.get(w.channelId)
      return held == null ? this.ramped(show, w, at) : { ...w, degrees: held, counts: degreesToPosition(held) }
    })
    // A channel muted, soloed out or gone since its ramp began drops it.
    for (const id of this.ramps.keys()) if (!planned.some((w) => w.channelId === id)) this.ramps.delete(id)
    for (const w of writes) {
      const prev = this.lastDegrees.get(w.channelId)
      if (prev != null && dtMs > 0) {
        const speed = (Math.abs(w.degrees - prev) * 1000) / dtMs
        this.sendSpeed.set(w.channelId, ((this.sendSpeed.get(w.channelId) ?? speed) + speed) / 2)
      }
      this.lastDegrees.set(w.channelId, w.degrees)
    }
    // One servo's actual position an update, in turn, to catch one that is blocked.
    const checkable = writes.filter((w) => !this.stalled.has(w.channelId))
    const check = checkable.length ? checkable[this.checkNext++ % checkable.length]! : null

    const due = writes.filter((w) => {
      const sent = this.lastSent.get(w.channelId)
      return !sent || sent.counts !== w.counts || at - sent.at >= RESEND_MS
    })
    const readLimp = this.limp.size > 0 && at - this.lastLimpRead >= LIMP_READ_MS
    const unread = audibleChannels(show).filter((c) => !this.lastDegrees.has(c.id) && !this.limp.has(c.id))
    const readUnread = unread.length > 0 && at - this.lastUnreadTry >= UNREAD_RETRY_MS
    if (due.length === 0 && !readLimp && !readUnread && !check) return this.completed(at)
    if (readLimp) this.lastLimpRead = at
    if (readUnread) this.lastUnreadTry = at

    this.busy = true
    void this.bus
      .run(async () => {
        for (const w of due) {
          await this.bus.ensureSpeed(w.target.speedCode)
          await this.bus.send(writeFrame(w.target as Address, REG.POS_NEW, w.counts))
          this.lastSent.set(w.channelId, { counts: w.counts, at })
          if (this.onLog) this.log(`send ${nameOf(show, w.channelId)} ${fixed(w.degrees)} want ${fixed(w.want)}`, at)
        }
        if (check) await this.checkStall(show, check, this.sendSpeed.get(check.channelId) ?? 0)
        if (readLimp) await this.readLimp(show)
        if (readUnread) await this.readUnread(show, unread)
      })
      .then(
        () => {
          this.stats_ = { ...this.stats_, writes: this.stats_.writes + due.length }
          this.completed(this.wallClock())
        },
        (error: unknown) => {
          this.disarm()
          this.onError(error)
        }
      )
      .finally(() => {
        this.busy = false
      })
  }

  /**
   * Starts ramps, timed to arrive together, for the servos whose target has
   * just jumped away from where they were told to be. One already ramping
   * finishes first, and ramps again from there if it needs to.
   */
  private rampJumped(show: Show, planned: readonly PlannedWrite[], t: number, at: number): void {
    const guard = this.rampJumps()
    const jumped: Channel[] = []
    for (const w of planned) {
      const before = this.lastWant.get(w.channelId)
      this.lastWant.set(w.channelId, w.want)
      // No target before: just unmuted or soloed in, which is a jump too.
      if (!guard || before === w.want || this.ramps.has(w.channelId) || this.stalled.has(w.channelId)) continue
      const told = this.lastDegrees.get(w.channelId)
      if (told == null || Math.abs(w.want - told) <= JUMP_DEG) continue
      const channel = show.channels.find((c) => c.id === w.channelId)
      if (channel) jumped.push(channel)
    }
    if (jumped.length === 0) return
    const ramps = planRamps(show, jumped, t, this.lastDegrees, at)
    for (const [id, ramp] of ramps) this.ramps.set(id, ramp)
    this.logRamps(show, ramps)
  }

  /** A planned write, replaced by the ramp's position while the channel has one. */
  private ramped(show: Show, w: PlannedWrite, at: number): PlannedWrite {
    const ramp = this.ramps.get(w.channelId)
    if (!ramp) return w
    let degrees: number
    if (at < ramp.startAt + ramp.durationMs) {
      degrees = rampDegrees(ramp, at)
    } else {
      // Arrived. If the show has moved on meanwhile, a scrub or a pose,
      // ramp again rather than leave the gap to the channel's max speed.
      this.ramps.delete(w.channelId)
      degrees = ramp.to
      if (Math.abs(w.want - ramp.to) > RERAMP_DEG) {
        const channel = show.channels.find((c) => c.id === w.channelId)
        const next = channel && planRamps(show, [channel], this.getTime(), new Map([[w.channelId, ramp.to]]), at).get(w.channelId)
        if (next) this.ramps.set(w.channelId, next)
      }
    }
    return { ...w, degrees, counts: degreesToPosition(degrees) }
  }

  /**
   * Reads where a servo actually is, and stalls it if it has stayed short
   * of where it was sent for too long.
   */
  private async checkStall(show: Show, w: PlannedWrite, speed: number): Promise<void> {
    await this.bus.ensureSpeed(w.target.speedCode)
    const counts = await this.bus.tryRead(w.target, REG.POSITION, { tries: 1 })
    if (counts == null || this.limp.has(w.channelId) || this.stalled.has(w.channelId)) return
    const actual = positionDegrees(counts & POSITION_MASK)
    const at = this.wallClock()
    const short = Math.abs(w.degrees - actual) - speed * STALL_LAG_S
    this.log(`actual ${nameOf(show, w.channelId)} ${fixed(actual)} sent ${fixed(w.degrees)} speed ${speed.toFixed(1)}`, at)
    if (short <= STALL_DEG) {
      this.shortSince.delete(w.channelId)
      return
    }
    const since = this.shortSince.get(w.channelId) ?? at
    this.shortSince.set(w.channelId, since)
    if (at - since < STALL_MS) return
    this.stalled.set(w.channelId, actual)
    this.shortSince.delete(w.channelId)
    this.ramps.delete(w.channelId)
    this.lastDegrees.set(w.channelId, actual)
    this.log(`STALL ${nameOf(show, w.channelId)} held at ${fixed(actual)}, was sent ${fixed(w.degrees)}`, at)
    this.onStall?.(w.channelId, actual, w.degrees)
  }

  /** Adds a line to the log, timed like the output's own: what the editor did, say. */
  note(text: string): void {
    this.log(text)
  }

  private log(text: string, at = this.wallClock()): void {
    this.onLog?.(`${((at - this.armedAt) / 1000).toFixed(3)} t=${Math.round(this.getTime())} ${text}`)
  }

  private logRamps(show: Show, ramps: ReadonlyMap<string, Ramp>): void {
    for (const [id, r] of ramps) this.log(`ramp ${nameOf(show, id)} ${fixed(r.from)} -> ${fixed(r.to)} in ${Math.round(r.durationMs)} ms`)
  }

  /** Asks the servos not yet heard from where they are, and ramps in any that answer. */
  private async readUnread(show: Show, channels: readonly Channel[]): Promise<void> {
    const found = new Map<string, number>()
    for (const channel of channels) {
      const target = channelTarget(show, channel)
      await this.bus.ensureSpeed(target.speedCode)
      const counts = await this.bus.tryRead(target, REG.POSITION, { tries: 1 })
      if (counts != null) found.set(channel.id, positionDegrees(counts & POSITION_MASK))
    }
    if (found.size === 0) return
    for (const [id, degrees] of found) this.lastDegrees.set(id, degrees)
    const answered = channels.filter((c) => found.has(c.id))
    this.silent_ = this.silent_.filter((name) => !answered.some((c) => c.name === name))
    const now = this.wallClock()
    for (const name of answered.map((c) => c.name)) this.log(`answered ${name}`)
    const ramps = planRamps(show, answered, this.getTime(), found, now)
    for (const [id, ramp] of ramps) this.ramps.set(id, ramp)
    this.logRamps(show, ramps)
  }

  private async readLimp(show: Show): Promise<void> {
    for (const channel of show.channels) {
      if (!this.limp.has(channel.id)) continue
      const target = channelTarget(show, channel)
      await this.bus.ensureSpeed(target.speedCode)
      const counts = await this.bus.tryRead(target, REG.POSITION, { tries: 1 })
      // Engaged while this read was waiting: the engage has the last word.
      if (counts == null || !this.limp.has(channel.id)) continue
      const degrees = positionDegrees(counts & POSITION_MASK)
      this.lastDegrees.set(channel.id, degrees)
      this.onLimpPosition?.(channel.id, degrees)
    }
  }

  private completed(at: number): void {
    this.completions.push(at)
    while (this.completions.length && at - this.completions[0]! > 1000) this.completions.shift()
    this.stats_ = { ...this.stats_, achievedHz: this.completions.length }
  }
}
