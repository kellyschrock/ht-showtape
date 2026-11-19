/**
 * What the timeline is synchronised to.
 *
 * Every source is a clock: something that can say where in the show we are
 * now. Plain time is the first. An audio file's playhead, MIDI timecode and
 * SMPTE will be the others; a chasing source (timecode from outside) will
 * ignore play and seek and report what it hears instead, which is why the
 * transport asks the clock for the time rather than counting itself.
 */
export interface Clock {
  readonly kind: string
  /** Position on the timeline in milliseconds. */
  now(): number
  readonly running: boolean
  play(): void
  pause(): void
  seek(ms: number): void
  /** How fast the show runs against real time, 1 being as drawn. */
  readonly rate: number
  setRate(rate: number): void
}

/** Wall-clock time from the moment play was pressed, scaled by the rate. */
export class InternalClock implements Clock {
  readonly kind = 'time'
  /** Show time at `since`, or where it is held while paused. */
  private held = 0
  private since = 0
  running = false
  rate = 1

  constructor(private readonly timeSource: () => number = () => performance.now()) {}

  now(): number {
    return this.running ? this.held + (this.timeSource() - this.since) * this.rate : this.held
  }

  play(): void {
    if (this.running) return
    this.since = this.timeSource()
    this.running = true
  }

  pause(): void {
    if (!this.running) return
    this.held = this.now()
    this.running = false
  }

  seek(ms: number): void {
    this.held = Math.max(0, ms)
    this.since = this.timeSource()
  }

  /** Changes speed from where the show is now, without a jump. */
  setRate(rate: number): void {
    if (!(rate > 0)) return
    this.held = this.now()
    this.since = this.timeSource()
    this.rate = rate
  }
}
