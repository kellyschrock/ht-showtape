/**
 * showtape-play: plays a finished show, or a production of several, on the
 * figure, with no screen.
 *
 * Meant for a small Linux box such as a Raspberry Pi with the DPC-20
 * adapter on USB, run as a service. Ctrl+C or SIGTERM (systemctl stop)
 * eases the figure to rest before exiting; a second one exits at once.
 */

import { appendFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { Bus } from '../ht-servo/src/services/bus'
import { FakeLink, FAKE_PORT_ID } from '../ht-servo/src/transport/fake-link'
import type { Link } from '../ht-servo/src/transport/link'
import { REPORT_OFF, raiseDtrAfterDetect } from '../ht-servo/src/protocol'
import { parseShow, type Show } from '../src/show/model'
import { isProduction, parseProduction, productionProblem } from '../src/show/production'
import { Player, type PlayerShow } from '../src/player/player'
import { NodeSerialLink } from './serial-link'

const USAGE = `Usage: showtape-play <show.showtape>... [options]
       showtape-play <production.json> [options]

Several shows play one after another. A production file lists the shows,
the pause after each, and whether to loop.

Options:
  --port <path>         Serial port of the DPC-20 (default: the first that looks like one)
  --loop                Play again from the first show each time the last ends
  --once                Play through once, even if the production loops
  --gap <seconds>       Pause after each show (default 0, or the production's)
  --home-speed <deg/s>  Fastest a servo moves to the first pose and back to rest (default: the show's go-live speed)
  --simulator           Play to ht-servo's simulated adapter instead of hardware
  --list-ports          List serial ports and exit
  --verbose             Log the adapter's notes as it is brought up
  --log <file>          Append everything sent to and read from the servos to <file>
  -h, --help            Show this help`

// As the editor opens the port: DTR low, and reporting off before every close.
const OPEN_OPTIONS = { baudRate: 115200, assertDtrOnOpen: false, farewell: REPORT_OFF }

function log(message: string): void {
  console.log(message)
}

function number(value: string | undefined, name: string, fallback: number): number {
  if (value == null) return fallback
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a number of 0 or more, not "${value}".`)
  return n
}

async function choosePort(link: Link, asked: string | undefined): Promise<string> {
  if (asked) return asked
  const ports = await link.list()
  const likely = ports.find((p) => p.likelyAdapter)
  if (likely) return likely.id
  const found = ports.length ? ` Ports found: ${ports.map((p) => p.id).join(', ')}.` : ' No serial ports were found.'
  throw new Error(`No port looks like a DPC-20; name one with --port.${found}`)
}

async function readJson(file: string): Promise<unknown> {
  const text = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    throw new Error(error.code === 'ENOENT' ? `${file} was not found.` : `${file} could not be read: ${error.message}`)
  })
  try {
    return JSON.parse(text)
  } catch (cause) {
    throw new Error(`${file} is not a show or production file.`, { cause })
  }
}

function showFrom(json: unknown, file: string): Show {
  try {
    return parseShow(json)
  } catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
}

async function readShow(file: string): Promise<Show> {
  return showFrom(await readJson(file), file)
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      port: { type: 'string' },
      loop: { type: 'boolean', default: false },
      once: { type: 'boolean', default: false },
      gap: { type: 'string' },
      'home-speed': { type: 'string' },
      simulator: { type: 'boolean', default: false },
      'list-ports': { type: 'boolean', default: false },
      verbose: { type: 'boolean', default: false },
      log: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })

  if (values.help) {
    log(USAGE)
    return 0
  }
  if (values['list-ports']) {
    const ports = await new NodeSerialLink().list()
    for (const p of ports) log(`${p.label}${p.likelyAdapter ? '  <- likely adapter' : ''}`)
    if (ports.length === 0) log('No serial ports found.')
    return 0
  }
  if (positionals.length === 0) {
    console.error(USAGE)
    return 2
  }
  if (values.loop && values.once) throw new Error('--loop and --once cannot both be given.')

  const gapMs = values.gap == null ? undefined : number(values.gap, '--gap', 0) * 1000
  let homeSpeed = values['home-speed'] == null ? undefined : number(values['home-speed'], '--home-speed', 0)
  if (homeSpeed === 0) throw new Error('--home-speed must be more than 0.')

  let loop = values.loop
  let title = ''
  let shows: Array<PlayerShow & { file: string }>
  const first = await readJson(positionals[0]!)
  if (isProduction(first)) {
    if (positionals.length > 1) throw new Error('A production plays on its own; list its shows in the production file instead.')
    const production = parseProduction(first)
    // Shows are found beside the production file, wherever it is run from.
    const base = dirname(resolve(positionals[0]!))
    shows = []
    for (const entry of production.entries) {
      const file = resolve(base, entry.file)
      shows.push({ file, show: await readShow(file), gapMs: gapMs ?? entry.gapMs })
    }
    loop = values.once ? false : values.loop || production.loop
    homeSpeed ??= production.homeSpeed ?? undefined
    title = `${production.name}: ${shows.length} show${shows.length === 1 ? '' : 's'}${loop ? ', looping' : ''}`
  } else {
    shows = []
    for (const [i, file] of positionals.entries()) {
      shows.push({ file, show: showFrom(i === 0 ? first : await readJson(file), file), ...(gapMs == null ? {} : { gapMs }) })
    }
  }
  const problem = productionProblem(shows.map((s) => ({ name: basename(s.file), show: s.show })))
  if (problem) throw new Error(problem)
  if (title) log(title)
  for (const { show } of shows) {
    log(`${show.name}: ${show.channels.length} channel${show.channels.length === 1 ? '' : 's'}, ${(show.source.durationMs / 1000).toFixed(1)} s`)
  }
  const hz = new Set(shows.map((s) => s.show.outputHz))
  if (hz.size > 1) log(`The shows send at different rates; all play at ${shows[0]!.show.outputHz} Hz, the first show's.`)

  const link: Link = values.simulator ? new FakeLink() : new NodeSerialLink()
  const portId = values.simulator ? FAKE_PORT_ID : await choosePort(link, values.port)
  await link.open(portId, OPEN_OPTIONS)
  log(`Opened ${portId}`)

  const bus = new Bus(link, portId, OPEN_OPTIONS, (kind, text) => {
    if (kind === 'error' || (values.verbose && kind === 'note')) log(text)
  })
  let closing = false
  // The adapter unplugged: the bus stops, and the player fails with it.
  link.onClose(() => {
    if (!bus.reopening && !closing) bus.dispose()
  })
  link.onError((error) => {
    if (!bus.reopening) log(`Port error: ${error.message}`)
  })

  const logFile = values.log
  if (logFile) appendFileSync(logFile, `${new Date().toString()}\n${title || 'Show'}: ${shows.map((s) => s.show.name).join(', ')}\n`)
  const trace = logFile ? (line: string) => appendFileSync(logFile, line + '\n') : undefined
  const player = new Player(bus, shows, {
    loop,
    log,
    ...(homeSpeed == null ? {} : { homeSpeed }),
    ...(trace ? { trace } : {}),
  })
  let signals = 0
  const onSignal = (name: string) => {
    if (++signals > 1) process.exit(130)
    log(`${name}: stopping (again to quit at once)`)
    void player.stop()
  }
  process.on('SIGINT', () => onSignal('SIGINT'))
  process.on('SIGTERM', () => onSignal('SIGTERM'))

  try {
    const adapter = await bus.run(() => bus.detect())
    log(`Adapter ${adapter.text}`)
    // Stopped while the adapter was still being brought up.
    if (signals > 0) return 0
    await player.play()
    log('Stopped')
    return 0
  } finally {
    closing = true
    // The USB DPC-20 goes silent when its control lines change, so they
    // are lowered only on an adapter that had them raised, as the editor does.
    const lowerLines = bus.adapter != null && raiseDtrAfterDetect(bus.adapter)
    bus.dispose()
    if (lowerLines && link.isOpen) await link.setSignals({ dtr: false, rts: false }).catch(() => {})
    await link.close().catch(() => {})
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
)
