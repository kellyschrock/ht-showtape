import type { Channel, Show } from './model'
import { resolveShow } from './poses'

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
