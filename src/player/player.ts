import { InternalClock, type Clock } from '../clock/clock'
import { audibleChannels, type Show } from '../show/model'
import { sampleChannel, servoDegrees } from '../show/sample'
import { ServoOutput, type OutputBus } from '../playback/output'

/**
 * Plays a finished show on the figure, with nobody at a screen.
 *
 * It sends through the same ServoOutput as the editor's Servos live, so a
 * show moves the figure exactly as it did while it was being made. What it
 * adds is what an unattended figure needs around the show itself:
 *
 * - It eases every servo to the show's first pose before starting, slowly,
 *   from wherever the servos were left. A figure powered up mid-gesture
 *   should not snap.
 * - It eases them back to rest when it is stopped, before letting go.
 * - It loops, with a pause between runs if asked.
 *
 * Solo is ignored: it is an editing aid, and a show saved with one channel
 * soloed should still move the whole figure. Mute is kept, since muting a
 * channel is how a show leaves out a servo that is not fitted.
 */

export interface PlayerOptions {
  /** Start again when the show ends. */
  loop?: boolean
  /** Pause between runs when looping, in milliseconds. */
  gapMs?: number
  /** The fastest homing and resting may move a servo, in degrees per second. The show's approach speed if not given. */
  homeSpeed?: number
  log?: (message: string) => void
  /** Told everything the output sends and reads, a line at a time, for a log file. */
  trace?: (line: string) => void
}

/**
 * How close counts as arrived. The speed limit lands exactly on its target,
 * so this only absorbs rounding; any looser and the figure stops short.
 */
const ARRIVED_DEG = 1e-6
const WATCH_MS = 20

type Phase = 'idle' | 'homing' | 'playing' | 'gap' | 'resting'

/** The show with every channel slowed to `speed` at most, for moving to and from it. */
function gentle(show: Show, speed: number): Show {
  return {
    ...show,
    channels: show.channels.map((c) => ({ ...c, maxSpeed: c.maxSpeed > 0 ? Math.min(c.maxSpeed, speed) : speed })),
  }
}

/** The show with every channel at rest: no keys, so each samples its rest value. */
function atRest(show: Show): Show {
  return { ...show, channels: show.channels.map((c) => ({ ...c, keys: [] })) }
}

export class Player {
  private readonly show: Show
  private readonly output: ServoOutput
  private readonly clock: Clock = new InternalClock()
  private readonly options: Required<Omit<PlayerOptions, 'homeSpeed' | 'trace'>> & Pick<PlayerOptions, 'trace'>
  private phase: Phase = 'idle'
  private watch: ReturnType<typeof setInterval> | null = null
  private failure: unknown = null
  private settle: (() => void) | null = null
  private finished: (() => void) | null = null
  /** How many times the show has started. */
  runs = 0

  constructor(bus: OutputBus, show: Show, options: PlayerOptions = {}) {
    const { homeSpeed, ...rest } = options
    this.options = { loop: false, gapMs: 0, log: () => {}, ...rest }
    if (show.channels.some((c) => c.solo)) this.options.log('Solo is set in this show; playing every channel anyway.')
    // Homing is the output's ramp in, so it runs at the approach speed.
    const approachSpeed = homeSpeed ?? show.approachSpeed
    this.show = { ...show, approachSpeed, channels: show.channels.map((c) => ({ ...c, solo: false })) }

    const toStart = gentle(this.show, approachSpeed)
    const toRest = gentle(atRest(this.show), approachSpeed)
    this.output = new ServoOutput(
      bus,
      () => (this.phase === 'homing' ? toStart : this.phase === 'resting' ? toRest : this.show),
      () => (this.phase === 'playing' || this.phase === 'gap' ? this.clock.now() : 0),
      (error) => this.fail(error)
    )
    // Homing, resting and the jump back to the start between runs are ramped; the show plays as drawn.
    this.output.rampJumps = () => this.phase !== 'playing' && this.phase !== 'gap'
    if (this.options.trace) this.output.onLog = this.options.trace
    // Held where it stopped for the rest of the run: nobody is there to clear what is in the way.
    this.output.onStall = (id, held, sent) => {
      const name = this.show.channels.find((c) => c.id === id)?.name ?? id
      this.options.log(`${name} stalled at ${held.toFixed(1)} deg, short of ${sent.toFixed(1)}: something is in the way, or its servo's own limit. Held there until showtape-play is restarted.`)
    }
  }

  get state(): Phase {
    return this.phase
  }

  /**
   * Homes the figure and plays. Resolves when a show that does not loop has
   * ended, or when stop() has brought the figure to rest. Rejects if the
   * bus fails.
   */
  async play(): Promise<void> {
    const done = new Promise<void>((resolve) => (this.finished = resolve))
    this.phase = 'homing'
    await this.output.arm()
    const unread = this.show.channels.filter((c) => !this.output.positions.has(c.id))
    for (const c of unread) {
      this.options.log(`Could not read where ${c.name} is (servo ${c.servo.servoId}). It is sent nothing until it answers, then eased in.`)
    }
    this.options.log('Moving to the first pose')
    await this.arrive()
    if (this.phase !== 'homing') return this.outcome(done)

    this.start()
    this.watch = setInterval(() => this.tick(), WATCH_MS)
    return this.outcome(done)
  }

  /** Eases the figure to rest and lets go of the servos. Safe to call at any point. */
  async stop(): Promise<void> {
    if (this.phase === 'idle' || this.phase === 'resting') return
    this.clearWatch()
    this.clock.pause()
    // Stopped while homing: that wait gives way to this one.
    this.settle?.()
    if (this.output.armed) {
      // A ramp toward the first pose would finish before turning back.
      this.output.cancelRamps()
      this.phase = 'resting'
      this.options.log('Moving to rest')
      await this.arrive()
    }
    this.end()
  }

  private start(): void {
    this.runs++
    this.options.log(this.runs === 1 ? 'Playing' : `Playing (run ${this.runs})`)
    this.phase = 'playing'
    this.clock.seek(0)
    this.clock.play()
  }

  private tick(): void {
    if (this.phase !== 'playing') return
    if (this.clock.now() < this.show.source.durationMs) return
    this.clock.pause()
    this.clock.seek(this.show.source.durationMs)
    if (!this.options.loop) {
      this.options.log('Show ended')
      void this.stop()
      return
    }
    // Held on the last pose through the gap, then eased back to the first
    // pose and round again. The end and the start are rarely the same pose.
    this.phase = 'gap'
    setTimeout(() => {
      if (this.phase !== 'gap') return
      this.phase = 'homing'
      void this.arrive().then(() => {
        if (this.phase === 'homing') this.start()
      })
    }, this.options.gapMs)
  }

  /** Waits until every servo has reached where the current phase wants it, or the bus fails. */
  private arrive(): Promise<void> {
    const show = this.phase === 'resting' ? atRest(this.show) : this.show
    const wanted = new Map(audibleChannels(show).map((c) => [c.id, servoDegrees(c, sampleChannel(c, 0))]))
    return new Promise((resolve) => {
      const check = () => {
        if (!this.output.armed) return done()
        for (const [id, want] of wanted) {
          const at = this.output.positions.get(id)
          // A servo never read is not being sent anything, so it cannot arrive; nor can a stalled one.
          if (at != null && !this.output.stalledChannels.has(id) && Math.abs(at - want) > ARRIVED_DEG) return
        }
        done()
      }
      const timer = setInterval(check, WATCH_MS)
      const done = () => {
        clearInterval(timer)
        this.settle = null
        resolve()
      }
      this.settle = done
      check()
    })
  }

  private fail(error: unknown): void {
    this.failure = error
    this.clearWatch()
    this.settle?.()
    this.end()
  }

  private end(): void {
    this.output.disarm()
    this.phase = 'idle'
    this.finished?.()
  }

  private clearWatch(): void {
    if (this.watch) clearInterval(this.watch)
    this.watch = null
  }

  private async outcome(done: Promise<void>): Promise<void> {
    await done
    if (this.failure != null) throw this.failure
  }
}
