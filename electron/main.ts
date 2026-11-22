import { app, BrowserWindow, dialog, ipcMain, net, screen, shell, type Rectangle } from 'electron'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { SerialLinkHost } from '../ht-servo/electron/serial-link'
import {
  bundleFolderName,
  NODE_VERSION,
  offlineRuntime,
  planBundle,
  type BundleShow,
  type InstallOptions,
  type PlatformId,
} from '../src/install/bundle'

// Bundled to CommonJS, so __dirname is the real one.
const dirname = __dirname

const DEV_SERVER = process.env.VITE_DEV_SERVER_URL

/**
 * The windows' own icon, for the task switcher and title bar. An installed
 * app also gets one from its desktop entry, but a development run has none.
 * It is a 128 px copy of build/icon.svg: on X11, Electron silently drops a
 * window icon of 256 px or more.
 */
const ICON = path.join(dirname, '..', 'build', 'window-icon.png')

/**
 * The app was called Showtape. Its settings folder was named after it
 * (~/.config/Showtape installed, ~/.config/hitec-showtape from source), so
 * the first run under the new name brings over the pose library, settings
 * and live logs, or the library would come up empty. The old folder is left
 * as it was.
 */
function migrateFromShowtape(): void {
  const now = app.getPath('userData')
  if (existsSync(path.join(now, 'poses.json')) || existsSync(path.join(now, 'settings.json'))) return
  const appData = app.getPath('appData')
  const before = (app.isPackaged ? ['Showtape', 'hitec-showtape'] : ['hitec-showtape', 'Showtape']).map((d) => path.join(appData, d))
  const from = before.find((d) => existsSync(path.join(d, 'poses.json')) || existsSync(path.join(d, 'settings.json')))
  if (!from) return
  try {
    mkdirSync(now, { recursive: true })
    for (const name of ['poses.json', 'settings.json', 'logs']) {
      const source = path.join(from, name)
      if (existsSync(source)) cpSync(source, path.join(now, name), { recursive: true })
    }
    console.log(`Brought the pose library and settings over from ${from}`)
  } catch (error) {
    console.error(`Could not bring settings over from ${from}:`, error)
  }
}
migrateFromShowtape()

let mainWindow: BrowserWindow | null = null
const links = new SerialLinkHost()

// Shows are saved as .showtape. Older ones end .showtape.json, and still open.
const SHOW_FILTERS = [{ name: 'Motion Studio show', extensions: ['showtape', 'json'] }]
const PRODUCTION_FILTERS = [{ name: 'Motion Studio production', extensions: ['production', 'json'] }]

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 640,
    // Paint before showing, on the editor's dark ground, so the window does
    // not flash white.
    show: false,
    backgroundColor: '#131417',
    title: 'Motion Studio',
    icon: ICON,
    webPreferences: {
      preload: path.join(dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Playback and servo output run on this page's timers. Chromium slows
      // a hidden page's timers to once a second, which would stall the show
      // whenever the editor is minimised behind the monitor window.
      backgroundThrottling: false,
    },
  })

  mainWindow.setMenuBarVisibility(false)
  links.attach(mainWindow)
  allowMonitorWindow(mainWindow)

  if (DEV_SERVER) {
    void mainWindow.loadURL(DEV_SERVER)
  } else {
    void mainWindow.loadFile(path.join(dirname, '..', 'dist-web', 'index.html'))
  }

  mainWindow.once('ready-to-show', () => mainWindow?.show())

  // A reload leaves the renderer with port ids it no longer knows about.
  mainWindow.webContents.on('did-start-loading', () => {
    // A reload starts a fresh show, which reports its own state.
    showDirty = false
    void links.closeAll()
  })
  mainWindow.webContents.on('render-process-gone', () => void links.closeAll())
  // Unsaved changes hold the window open until the user says what to do.
  mainWindow.on('close', (event) => {
    if (!showDirty || closing || !mainWindow) return
    event.preventDefault()
    void askSave(showName).then((choice) => {
      if (choice === 'save') mainWindow?.webContents.send('show:save-and-close')
      else if (choice === 'discard') closeWindow()
    })
  })
  mainWindow.on('closed', () => {
    mainWindow = null
    monitorWindow?.close()
  })
}

/** The window.open() name the renderer uses for the monitor. Nothing else may open a window. */
const MONITOR_FRAME = 'showtape-monitor'
let monitorWindow: BrowserWindow | null = null

/** Saved bounds, if they still land on a connected screen. */
function monitorBounds(): Partial<Rectangle> {
  const saved = readSettings().monitorBounds
  if (!saved || typeof saved.width !== 'number') return { width: 720, height: 520 }
  const visible = screen.getAllDisplays().some(({ workArea: w }) => {
    return saved.x < w.x + w.width && saved.x + saved.width > w.x && saved.y < w.y + w.height && saved.y + saved.height > w.y
  })
  return visible ? saved : { width: saved.width, height: saved.height }
}

/**
 * The monitor pops out as a window the renderer opens itself and draws
 * into, so both windows share one show, clock and simulation. Electron
 * only has to allow it, size it, and remember where it was put.
 */
function allowMonitorWindow(parent: BrowserWindow): void {
  parent.webContents.setWindowOpenHandler(({ frameName }) => {
    if (frameName !== MONITOR_FRAME) return { action: 'deny' }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        ...monitorBounds(),
        minWidth: 320,
        minHeight: 240,
        title: 'Monitor — Motion Studio',
        icon: ICON,
        backgroundColor: '#131417',
        autoHideMenuBar: true,
        webPreferences: { backgroundThrottling: false },
      },
    }
  })
  parent.webContents.on('did-create-window', (child, { frameName }) => {
    if (frameName !== MONITOR_FRAME) return
    monitorWindow = child
    child.setMenuBarVisibility(false)
    child.on('close', () => writeSettings({ monitorBounds: child.getBounds() }))
    child.on('closed', () => {
      if (monitorWindow === child) monitorWindow = null
    })
  })
}

// What the renderer last said about the open show, so closing can ask first.
let showDirty = false
let showName = ''
/** Set once the user has agreed to close, so the close handler lets it through. */
let closing = false

function closeWindow(): void {
  closing = true
  mainWindow?.close()
}

type SaveChoice = 'save' | 'discard' | 'cancel'

/** `what` is what has changes, as the message should name it: “My show”, or “My show” and “Lobby”. */
async function askSave(what: string): Promise<SaveChoice> {
  if (!mainWindow) return 'discard'
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: 'Unsaved changes',
    message: `Save changes to ${what}?`,
    detail: "Your changes are lost if you don't save them.",
    buttons: ['Save', "Don't save", 'Cancel'],
    defaultId: 0,
    cancelId: 2,
  })
  return (['save', 'discard', 'cancel'] as const)[response] ?? 'cancel'
}

// The channels ht-servo's preload calls. Its bridge is reused unchanged, so
// these must keep its names.
ipcMain.handle('app:version', () => app.getVersion())

const flags = {
  simulator: app.commandLine.hasSwitch('simulator') || process.env.HTSERVO_SIMULATOR === '1',
}
ipcMain.on('app:flags', (event) => {
  event.returnValue = flags
})

ipcMain.handle('link:list', () => links.list())
ipcMain.handle('link:open', (_event, request) => links.open(request))
ipcMain.handle('link:close', (_event, id: number, skipFarewell: boolean) => links.close(id, skipFarewell === true))
ipcMain.handle('link:write', (_event, id: number, bytes: Uint8Array) => links.write(id, new Uint8Array(bytes)))
ipcMain.handle('link:setSignals', (_event, id: number, signals) => links.setSignals(id, signals))
ipcMain.handle('link:flushInput', (_event, id: number) => links.flushInput(id))

// Small settings kept between runs, in one file. Written synchronously: the
// monitor window's place is saved as the app quits, when an async write
// could be cut off.
const SETTINGS_FILE = path.join(app.getPath('userData'), 'settings.json')

interface Settings {
  /** The folder the last show was opened from or saved to. */
  showDir?: string
  monitorBounds?: Rectangle
}

function readSettings(): Settings {
  try {
    const raw = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')) as unknown
    return typeof raw === 'object' && raw !== null ? (raw as Settings) : {}
  } catch {
    return {}
  }
}

function writeSettings(patch: Settings): void {
  try {
    mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true })
    writeFileSync(SETTINGS_FILE, JSON.stringify({ ...readSettings(), ...patch }, null, 2) + '\n', 'utf8')
  } catch (error) {
    // Only a convenience; a failure here must not fail what triggered it.
    console.error(`Could not save settings to ${SETTINGS_FILE}:`, error)
  }
}

// The dialogs start in the last show's folder. Without it, they start
// wherever the platform likes, which on Linux is often ~/Downloads.
function lastShowDir(): string {
  const dir = readSettings().showDir
  return typeof dir === 'string' ? dir : app.getPath('documents')
}

function rememberShowDir(file: string): void {
  writeSettings({ showDir: path.dirname(file) })
}

/**
 * A file chosen through zenity, Linux's stock GTK chooser tool. Electron's
 * own GTK dialog (42 to 45 at least) mishandles keyboard use: Enter or a
 * double-click on a file comes back as cancelled, so the open or save
 * silently does nothing. zenity's chooser behaves.
 *
 * Resolves to the path, null when cancelled, or undefined when zenity is
 * not there to ask, so the caller can fall back to Electron's dialog.
 */
function zenityFile(args: string[]): Promise<string | null | undefined> {
  if (process.platform !== 'linux') return Promise.resolve(undefined)
  const attach: string[] = []
  // Keeps the chooser above the editor. A window handle is an X11 id only off Wayland.
  if (mainWindow && process.env.XDG_SESSION_TYPE !== 'wayland') {
    attach.push('--modal', `--attach=${mainWindow.getNativeWindowHandle().readUInt32LE(0)}`)
  }
  return new Promise((resolve) => {
    const child = spawn('zenity', ['--file-selection', ...attach, ...args], {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    let out = ''
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')))
    child.on('error', () => resolve(undefined))
    child.on('close', (code) => {
      const file = out.replace(/\n$/, '')
      if (code === 0 && file) resolve(file)
      // 1 is cancel or close; anything else is zenity failing, so let Electron try.
      else resolve(code === 1 ? null : undefined)
    })
  })
}

const ZENITY_FILTER = '--file-filter=Motion Studio show | *.showtape *.showtape.json *.json'
const ZENITY_PRODUCTION_FILTER = '--file-filter=Motion Studio production | *.production *.production.json *.json'

/** One file dialog at a time: zenity does not stop clicks reaching the editor. */
let choosing = false

type FileKind = 'show' | 'production'

async function chooseFile(kind: 'open' | 'save', defaultPath: string, what: FileKind = 'show'): Promise<string | null> {
  if (kind === 'open') return (await chooseFiles(defaultPath, what, false))?.[0] ?? null
  if (!mainWindow || choosing) return null
  choosing = true
  try {
    const picked = await zenityFile([
      `--title=Save ${what}`,
      '--save',
      '--confirm-overwrite',
      `--filename=${defaultPath}`,
      what === 'show' ? ZENITY_FILTER : ZENITY_PRODUCTION_FILTER,
    ])
    if (picked !== undefined) return picked
    const result = await dialog.showSaveDialog(mainWindow, { defaultPath, filters: what === 'show' ? SHOW_FILTERS : PRODUCTION_FILTERS })
    return result.canceled ? null : (result.filePath ?? null)
  } finally {
    choosing = false
  }
}

/** A folder to write into. Null when cancelled. */
async function chooseFolder(title: string, dir: string): Promise<string | null> {
  if (!mainWindow || choosing) return null
  choosing = true
  try {
    const picked = await zenityFile([`--title=${title}`, '--directory', `--filename=${dir}${path.sep}`])
    if (picked !== undefined) return picked
    const result = await dialog.showOpenDialog(mainWindow, { title, defaultPath: dir, properties: ['openDirectory', 'createDirectory'] })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  } finally {
    choosing = false
  }
}

/** Files to open, one or, with `multiple`, several. Null when cancelled. */
async function chooseFiles(dir: string, what: FileKind, multiple: boolean): Promise<string[] | null> {
  if (!mainWindow || choosing) return null
  choosing = true
  try {
    const title = multiple ? `Add ${what}s` : `Open ${what}`
    const filter = what === 'show' ? ZENITY_FILTER : ZENITY_PRODUCTION_FILTER
    // A newline cannot be in a file name, so it splits the list safely.
    const args = [`--title=${title}`, `--filename=${dir}${path.sep}`, filter, ...(multiple ? ['--multiple', '--separator=\n'] : [])]
    const picked = await zenityFile(args)
    if (picked !== undefined) return picked == null ? null : picked.split('\n').filter(Boolean)
    const result = await dialog.showOpenDialog(mainWindow, {
      defaultPath: dir,
      properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: what === 'show' ? SHOW_FILTERS : PRODUCTION_FILTERS,
    })
    return result.canceled ? null : result.filePaths
  } finally {
    choosing = false
  }
}

/**
 * Every path handed to the renderer, from a dialog, the command line or a
 * production it opened. It may read or write these again, and no others.
 */
const handedOut = new Set<string>()

function handOut(file: string): string {
  handedOut.add(file)
  return file
}

async function readShow(file: string): Promise<{ path: string; text: string }> {
  const text = await readFile(file, 'utf8')
  rememberShowDir(file)
  return { path: handOut(file), text }
}

/** A show a production lists, or why it could not be read. */
async function readListed(file: string): Promise<{ path: string; text: string | null; error: string | null }> {
  handOut(file)
  try {
    return { path: file, text: await readFile(file, 'utf8'), error: null }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return { path: file, text: null, error: code === 'ENOENT' ? 'File not found' : String(error) }
  }
}

/**
 * A show named on the command line: a file double-clicked in the file
 * manager, or `motion-studio show.showtape`. In development the arguments
 * start after `electron .`.
 */
function showFromArgs(argv: readonly string[], cwd: string): string | null {
  const file = argv.slice(app.isPackaged ? 1 : 2).find((a) => !a.startsWith('-') && /\.(showtape|json)$/i.test(a))
  return file ? handOut(path.resolve(cwd, file)) : null
}

/** The show the app was started with, until the renderer takes it. */
let launchFile = showFromArgs(process.argv, process.cwd())

// Show files. The renderer never sees a path it did not get from a dialog
// or from the command line.
ipcMain.handle('show:open', async () => {
  const file = await chooseFile('open', lastShowDir())
  return file ? readShow(file) : null
})

ipcMain.handle('show:launch-file', () => {
  const file = launchFile
  launchFile = null
  return file ? readShow(file) : null
})

ipcMain.handle('show:open-path', (_event, file: string) => {
  if (!handedOut.has(file)) throw new Error('That show was not opened through Motion Studio.')
  return readShow(file)
})

ipcMain.handle(
  'show:save',
  async (_event, request: { text: string; path: string | null; name: string }) => {
    if (request.path != null && !handedOut.has(request.path)) throw new Error('That show was not opened through Motion Studio.')
    const file =
      request.path ??
      (await chooseFile(
        'save',
        path.join(lastShowDir(), `${request.name || 'Untitled'}.showtape`),
      ))
    if (!file) return null
    await writeFile(file, request.text, 'utf8')
    rememberShowDir(file)
    return { path: handOut(file) }
  },
)

// Productions. On disk each show's path is relative to the production
// file, so a folder of them can be moved, or copied to the figure, whole.
// The renderer only ever sees absolute paths.

interface ProductionOnDisk {
  entries?: Array<{ file?: unknown }>
}

async function readProduction(file: string) {
  const text = await readFile(file, 'utf8')
  rememberShowDir(file)
  let listed: string[] = []
  try {
    const raw = JSON.parse(text) as ProductionOnDisk
    listed = Array.isArray(raw.entries) ? raw.entries.map((e) => (typeof e?.file === 'string' ? e.file : '')) : []
  } catch {
    // Not JSON: the renderer says so when it parses the text.
  }
  const base = path.dirname(file)
  const shows = await Promise.all(listed.map((f) => (f ? readListed(path.resolve(base, f)) : Promise.resolve({ path: '', text: null, error: 'No file named' }))))
  return { path: handOut(file), text, shows }
}

ipcMain.handle('production:open', async () => {
  const file = await chooseFile('open', lastShowDir(), 'production')
  return file ? readProduction(file) : null
})

ipcMain.handle('production:add-shows', async () => {
  const files = await chooseFiles(lastShowDir(), 'show', true)
  return files ? Promise.all(files.map(readShow)) : null
})

ipcMain.handle('production:read-shows', (_event, files: string[]) =>
  Promise.all(files.filter((f) => handedOut.has(f)).map(readListed)),
)

ipcMain.handle(
  'production:save',
  async (_event, request: { production: { name?: string; entries: Array<{ file: string }> }; path: string | null }) => {
    if (request.path != null && !handedOut.has(request.path)) throw new Error('That production was not opened through Motion Studio.')
    const file =
      request.path ??
      (await chooseFile('save', path.join(lastShowDir(), `${request.production.name || 'Untitled production'}.production`), 'production'))
    if (!file) return null
    const base = path.dirname(file)
    // Forward slashes, so the file reads the same on the Pi it is copied to.
    const relative = (f: string) => path.relative(base, f).split(path.sep).join('/')
    const onDisk = { ...request.production, entries: request.production.entries.map((e) => ({ ...e, file: relative(e.file) })) }
    await writeFile(file, JSON.stringify(onDisk, null, 2) + '\n', 'utf8')
    rememberShowDir(file)
    return { path: handOut(file) }
  },
)

// Installation bundles. The player is the one built beside the app: in a
// package it is inside app.asar, which Electron's fs reads transparently,
// so it is read and written rather than copied.
const PLAYER = path.join(dirname, '..', 'dist-player', 'showtape-play.cjs')
/** serialport and koffi packed per platform by scripts/build-player-modules.mjs. */
const MODULES = path.join(dirname, '..', 'dist-player', 'modules')
/** Node.js archives fetched for offline bundles, kept for the next one. */
const RUNTIMES = path.join(app.getPath('userData'), 'runtimes')

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex')
const OFFLINE_HINT = 'Or untick "Needs no internet" in Setup, so the machine fetches it while installing.'

/**
 * Node.js's own archive for an offline bundle: downloaded from nodejs.org
 * the first time, checked against the checksum pinned in runtime.json, and
 * kept for every bundle after.
 */
async function nodeArchive(platform: PlatformId): Promise<string> {
  const runtime = offlineRuntime(platform)
  if (!runtime) throw new Error('There is no offline runtime for this platform.')
  const file = path.join(RUNTIMES, runtime.nodeArchive)
  if (existsSync(file) && sha256(await readFile(file)) === runtime.nodeSha256) return file
  let data: Buffer
  try {
    const response = await net.fetch(runtime.nodeUrl)
    if (!response.ok) throw new Error(`nodejs.org answered ${response.status}`)
    data = Buffer.from(await response.arrayBuffer())
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error)
    throw new Error(`Could not download Node.js ${NODE_VERSION} (${why}). This computer needs to be online the first time. ${OFFLINE_HINT}`, {
      cause: error,
    })
  }
  if (sha256(data) !== runtime.nodeSha256) throw new Error(`The Node.js download was not the file expected (its checksum differs). Try again. ${OFFLINE_HINT}`)
  await mkdir(RUNTIMES, { recursive: true })
  await writeFile(`${file}.part`, data)
  await rename(`${file}.part`, file)
  return file
}

function modulesArchive(platform: PlatformId): string {
  const file = path.join(MODULES, `${platform}.tar.gz`)
  if (!existsSync(file)) throw new Error(`The serial port libraries for offline installations have not been built. Run npm run build:player while online. ${OFFLINE_HINT}`)
  return file
}

// Fetches what an offline bundle needs before the folder is asked for, so
// the wait, the first time, comes with the wizard saying what it is doing.
ipcMain.handle('install:prepare', async (_event, platform: PlatformId) => {
  if (!offlineRuntime(platform)) return
  modulesArchive(platform)
  await nodeArchive(platform)
})

interface GenerateRequest {
  name: string
  loop: boolean
  homeSpeed: number | null
  shows: BundleShow[]
  options: InstallOptions
}

function run(command: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'ignore', 'pipe'] })
    let err = ''
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')))
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim() || `${command} exited with ${code}`))))
  })
}

ipcMain.handle('install:generate', async (_event, request: GenerateRequest) => {
  for (const s of request.shows) {
    if (!handedOut.has(s.path)) throw new Error(`${s.name} was not opened through Motion Studio.`)
  }
  if (!existsSync(PLAYER)) throw new Error('The player has not been built. Run npm run build:player, then try again.')
  const parent = await chooseFolder('Save the installation in', lastShowDir())
  if (!parent || !mainWindow) return null
  const folderName = bundleFolderName(request.name)
  const folder = path.join(parent, folderName)
  const archive = `${folder}.tar.gz`
  if (existsSync(folder) || existsSync(archive)) {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: 'Replace the installation?',
      message: `${folderName} is already in ${parent}. Replace it?`,
      buttons: ['Replace', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
    })
    if (response !== 0) return null
  }
  const offline = request.options.offline && offlineRuntime(request.options.platform) != null
  const plan = planBundle({
    ...request,
    playerPath: PLAYER,
    nodeArchivePath: offline ? await nodeArchive(request.options.platform) : '',
    modulesArchivePath: offline ? modulesArchive(request.options.platform) : '',
    appVersion: app.getVersion(),
    builtAt: new Date(),
  })
  await rm(folder, { recursive: true, force: true })
  await rm(archive, { force: true })
  for (const f of plan) {
    const to = path.join(folder, ...f.path.split('/'))
    await mkdir(path.dirname(to), { recursive: true })
    await writeFile(to, f.copyFrom != null ? await readFile(f.copyFrom) : (f.text ?? ''))
    if (f.executable) await chmod(to, 0o755)
  }
  // A tarball keeps the scripts executable, which a zip or a FAT stick does not.
  let packed: string | null = archive
  try {
    await run('tar', ['-czf', archive, folderName], parent)
  } catch {
    packed = null
  }
  return { folder, archive: packed, files: plan.length }
})

ipcMain.on('install:show', (_event, file: string) => {
  if (typeof file === 'string' && path.isAbsolute(file)) shell.showItemInFolder(file)
})

// The pose library, one file for every show. Written synchronously, as the
// settings are, so the last change before quitting is not cut off.
const POSES_FILE = path.join(app.getPath('userData'), 'poses.json')

ipcMain.handle('poses:load', () => {
  try {
    return readFileSync(POSES_FILE, 'utf8')
  } catch {
    return null
  }
})

ipcMain.on('poses:save', (_event, text: string) => {
  try {
    mkdirSync(path.dirname(POSES_FILE), { recursive: true })
    writeFileSync(POSES_FILE, String(text), 'utf8')
  } catch (error) {
    console.error(`Could not save the pose library to ${POSES_FILE}:`, error)
  }
})

// One log per time the servos go live, newest kept.
const LOG_DIR = path.join(app.getPath('userData'), 'logs')
const LOGS_KEPT = 20
/** A log this big is continued in a new file, so one long session cannot fill the disk. */
const LOG_MAX_BYTES = 50 * 1024 * 1024
let logFile: string | null = null
let logBytes = 0
let logHeader = ''

function newLog(): void {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  let name = `live-${stamp}.log`
  for (let n = 2; readdirSync(LOG_DIR).includes(name); n++) name = `live-${stamp}-${n}.log`
  logFile = path.join(LOG_DIR, name)
  const head = `${new Date().toString()}\n${logHeader}\n`
  writeFileSync(logFile, head, 'utf8')
  logBytes = head.length
  const old = readdirSync(LOG_DIR).filter((f) => /^live-.*\.log$/.test(f)).sort()
  for (const f of old.slice(0, Math.max(0, old.length - LOGS_KEPT))) rmSync(path.join(LOG_DIR, f), { force: true })
}

ipcMain.on('log:begin', (_event, header: string) => {
  try {
    mkdirSync(LOG_DIR, { recursive: true })
    logHeader = String(header)
    newLog()
  } catch (error) {
    logFile = null
    console.error(`Could not start a live log in ${LOG_DIR}:`, error)
  }
})

ipcMain.on('log:append', (_event, text: string) => {
  if (!logFile) return
  try {
    if (logBytes > LOG_MAX_BYTES) newLog()
    const chunk = String(text)
    appendFileSync(logFile!, chunk, 'utf8')
    logBytes += chunk.length
  } catch (error) {
    console.error(`Could not write the live log ${logFile}:`, error)
    logFile = null
  }
})

ipcMain.handle('show:ask-save', (_event, name: string) => askSave(`“${String(name) || 'Untitled show'}”`))
ipcMain.handle('production:ask-save', (_event, name: string) => askSave(`“${String(name) || 'Untitled production'}”`))
ipcMain.on('show:dirty', (_event, dirty: boolean, name: string) => {
  showDirty = dirty === true
  showName = String(name)
})
ipcMain.on('show:close', () => closeWindow())

// Installed, one editor runs at a time: opening another show from the file
// manager brings it to the open window, which asks about unsaved changes
// first. Two editors would also fight over the adapter's port. Development
// runs are left out, so a dev build can run beside the installed app.
const primary = !app.isPackaged || app.requestSingleInstanceLock()
if (!primary) app.quit()

app.on('second-instance', (_event, argv, cwd) => {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.focus()
  const file = showFromArgs(argv, cwd)
  if (!file) return
  readShow(file).then(
    (picked) => mainWindow?.webContents.send('show:open-file', picked),
    (error: unknown) => dialog.showErrorBox('Could not open the show', String(error)),
  )
})

void app.whenReady().then(() => {
  if (!primary) return
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  void links.closeAll().then(() => {
    if (process.platform !== 'darwin') app.quit()
  })
})
