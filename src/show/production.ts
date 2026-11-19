import type { Channel, Show } from './model'
import { resolveShow } from './poses'
import { sampleChannel, servoDegrees } from './sample'

/**
 * A production: shows played one after another on the same figure.
 *
 * The file lists show files, each with the pause after it, so a piece of
 * a figure's routine is authored once and reused. showtape-play plays the
 * list in order, easing from the end of one show to the start of the next
 * at the go-live speed, and round again if it loops.
 *
 * Plain JSON, with each show's path relative to the production file.
 */

export const PRODUCTION_FORMAT = 'hitec-showtape-production'
export const PRODUCTION_VERSION = 1

export interface ProductionEntry {
  /** The show file, relative to the production file. */
  file: string
  /** How long the figure holds the show's last pose before moving on, in ms. */
  gapMs: number
}

export interface Production {
  format: typeof PRODUCTION_FORMAT
  version: typeof PRODUCTION_VERSION
  name: string
  entries: ProductionEntry[]
  /** Start again from the first show after the last. */
  loop: boolean
  /** The fastest the figure moves between shows, to and from rest, in deg/s. Each show's go-live speed if null. */
  homeSpeed: number | null
}

export class ProductionFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProductionFormatError'
  }
}

export function isProduction(json: unknown): boolean {
  return typeof json === 'object' && json != null && (json as { format?: unknown }).format === PRODUCTION_FORMAT
}

export function newProduction(name = 'Untitled production'): Production {
  return { format: PRODUCTION_FORMAT, version: PRODUCTION_VERSION, name, entries: [], loop: true, homeSpeed: null }
}

const gap = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)

export function parseProduction(json: unknown): Production {
  if (!isProduction(json)) throw new ProductionFormatError('This is not a Motion Studio production file.')
  const o = json as Record<string, unknown>
  if (typeof o.version !== 'number' || o.version > PRODUCTION_VERSION) {
    throw new ProductionFormatError('This production was saved by a newer version of Motion Studio.')
  }
  if (!Array.isArray(o.entries)) throw new ProductionFormatError('This production lists no shows.')
  const entries = o.entries.map((raw, i): ProductionEntry => {
    const e = (raw ?? {}) as Record<string, unknown>
    if (typeof e.file !== 'string' || e.file.trim() === '') throw new ProductionFormatError(`Entry ${i + 1} names no show file.`)
    return { file: e.file, gapMs: gap(e.gapMs) }
  })
  if (entries.length === 0) throw new ProductionFormatError('This production lists no shows.')
  const homeSpeed = typeof o.homeSpeed === 'number' && Number.isFinite(o.homeSpeed) && o.homeSpeed > 0 ? o.homeSpeed : null
  return {
    format: PRODUCTION_FORMAT,
    version: PRODUCTION_VERSION,
    name: typeof o.name === 'string' ? o.name : 'Untitled production',
    entries,
    loop: o.loop !== false,
    homeSpeed,
  }
}

export function serializeProduction(production: Production): string {
  return JSON.stringify(production, null, 2) + '\n'
}

/** The servo a channel drives. Channels in different shows on the same servo are the same joint. */
export function servoKey(channel: Channel): string {
  return `servo:${channel.servo.nodeId}:${channel.servo.servoId}`
}

/**
 * Every show of a production as one figure, so one output plays them all.
 *
 * Each stage is its show with the same channels in the same order: every
 * servo any show drives, under its servo key. A servo the show does not use
 * keeps its settings from the first show that does, with no keys, so it is
 * held at its rest while that show plays. Everything else about a stage is
 * its show's own: duration, keys, limits, speeds and mute.
 *
 * Two channels in one show on the same servo stay apart, the second under a
 * key of its own, as they would in that show alone.
 */
export function stagesOf(shows: readonly Show[]): Show[] {
  const first = new Map<string, Channel>()
  const resolved = shows.map(resolveShow)
  const keyed = resolved.map((show) => {
    const seen = new Map<string, number>()
    return show.channels.map((channel) => {
      const base = servoKey(channel)
      const n = (seen.get(base) ?? 0) + 1
      seen.set(base, n)
      const id = n === 1 ? base : `${base}#${n}`
      if (!first.has(id)) first.set(id, { ...channel, id })
      return { ...channel, id }
    })
  })
  const order = [...first.keys()]
  return resolved.map((show, i) => {
    const own = new Map(keyed[i]!.map((c) => [c.id, c]))
    return {
      ...show,
      channels: order.map((id) => own.get(id) ?? { ...first.get(id)!, keys: [], solo: false }),
      // Its poses are keys by now, matched by channel name before the ids changed.
      cues: [],
    }
  })
}

/**
 * Why these shows cannot play one after another on one adapter, or null.
 * One adapter runs one bitrate.
 */
export function productionProblem(shows: ReadonlyArray<{ name: string; show: Show }>): string | null {
  const [head, ...rest] = shows
  if (!head) return 'The production lists no shows.'
  const other = rest.find((s) => s.show.bus.speedCode !== head.show.bus.speedCode)
  if (other) {
    return `${other.name} runs the bus at a different bitrate from ${head.name}. One adapter runs one bitrate, so every show in a production must use the same one (Show tab, Bus).`
  }
  return null
}

/** A move the player makes between two shows, eased, with every servo arriving together. */
export interface ProductionMove {
  /** Index of the show it leaves, and of the one it goes to. */
  from: number
  to: number
  /** The farthest any servo goes, and which channel that is, by the show it goes to. */
  degrees: number
  channel: string
  /** How long the move takes at the home speed. */
  ms: number
}

export interface ProductionCheck {
  /** Why the player would refuse it. */
  problems: string[]
  /** What it would do that may not be what was meant. */
  warnings: string[]
  moves: ProductionMove[]
  /** Once through: every show, gap and move between them. */
  totalMs: number
}

/**
 * What the player will make of a production, before it is copied to the
 * figure. `shows` are in order; a null show could not be read.
 *
 * The moves are the player's own: from where each servo is at the end of
 * one show to where the next starts it, at the home speed or below a
 * channel's own max speed, smoothstep peaking at 1.5 times its average, so
 * 1.5 × distance / speed, the slowest servo setting the time for all.
 */
export function checkProduction(
  shows: ReadonlyArray<{ name: string; show: Show | null; error?: string | null; gapMs: number }>,
  options: { loop: boolean; homeSpeed: number | null }
): ProductionCheck {
  const problems: string[] = []
  const warnings: string[] = []
  if (shows.length === 0) problems.push('Add a show to play.')
  for (const s of shows) if (!s.show) problems.push(`${s.name}: ${s.error ?? 'could not be read'}.`)
  const readable = shows.filter((s): s is typeof s & { show: Show } => s.show != null)
  if (problems.length > 0 || readable.length === 0) return { problems, warnings, moves: [], totalMs: 0 }

  const bitrate = productionProblem(readable)
  if (bitrate) problems.push(bitrate)
  if (new Set(readable.map((s) => s.show.outputHz)).size > 1) {
    warnings.push(`The shows send at different rates. All play at ${readable[0]!.show.outputHz} Hz, the first show's.`)
  }
  for (const s of readable) {
    if (s.show.channels.some((c) => c.solo)) warnings.push(`${s.name} has a channel soloed. The player ignores solo and plays every channel.`)
  }

  // One servo, called different things: poses go by name, so a pose for one would miss the other.
  const names = new Map<string, Map<string, string[]>>()
  for (const s of readable) {
    for (const c of s.show.channels) {
      const byName = names.get(servoKey(c)) ?? new Map<string, string[]>()
      byName.set(c.name, [...(byName.get(c.name) ?? []), s.name])
      names.set(servoKey(c), byName)
    }
  }
  for (const [key, byName] of names) {
    if (byName.size < 2) continue
    const [, node, servo] = key.split(':')
    const called = [...byName].map(([name, in_]) => `${name} in ${[...new Set(in_)].join(', ')}`).join('; ')
    warnings.push(`Node ${node}, servo ${servo} has different names: ${called}. It is the same joint to the player.`)
  }
  for (const [key, byName] of names) {
    const users = new Set([...byName.values()].flat())
    if (users.size === readable.length) continue
    const [, node, servo] = key.split(':')
    const left = readable.filter((s) => !users.has(s.name)).map((s) => s.name)
    warnings.push(`${[...byName.keys()][0]} (node ${node}, servo ${servo}) is held at its rest through ${left.join(', ')}, which ${left.length === 1 ? 'does' : 'do'} not use it.`)
  }

  const stages = stagesOf(readable.map((s) => s.show))
  const move = (from: number, to: number): ProductionMove => {
    const a = stages[from]!
    const b = stages[to]!
    const speed = options.homeSpeed ?? b.approachSpeed
    let ms = 0
    let degrees = 0
    let channel = ''
    b.channels.forEach((cb, i) => {
      if (cb.mute) return
      const ca = a.channels[i]!
      const d = Math.abs(servoDegrees(cb, sampleChannel(cb, 0)) - servoDegrees(ca, sampleChannel(ca, a.source.durationMs)))
      const top = cb.maxSpeed > 0 ? Math.min(cb.maxSpeed, speed) : speed
      ms = Math.max(ms, (1.5 * d * 1000) / top)
      if (d > degrees) {
        degrees = d
        channel = cb.name
      }
    })
    return { from, to, degrees, channel, ms }
  }
  const moves: ProductionMove[] = []
  for (let i = 0; i + 1 < stages.length; i++) moves.push(move(i, i + 1))
  if (options.loop) moves.push(move(stages.length - 1, 0))

  const totalMs =
    readable.reduce((sum, s, i) => sum + s.show.source.durationMs + (i < readable.length - 1 || options.loop ? s.gapMs : 0), 0) +
    moves.reduce((sum, m) => sum + m.ms, 0)
  return { problems, warnings, moves, totalMs }
}
