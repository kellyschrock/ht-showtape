import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  bundleFolderName,
  DEFAULT_OPTIONS,
  offlineRuntime,
  planBundle,
  PLATFORMS,
  PLAYER_DEPENDENCIES,
  safeName,
  type BundleInput,
} from './bundle'

function input(patch: Partial<BundleInput> = {}): BundleInput {
  return {
    name: 'Lobby',
    loop: true,
    homeSpeed: null,
    shows: [
      { path: '/home/me/shows/Intro.showtape', name: 'Intro', gapMs: 2000 },
      { path: '/home/me/other/intro.showtape', name: 'Intro again', gapMs: 0 },
      { path: '/home/me/shows/Intro.showtape', name: 'Intro', gapMs: 500 },
    ],
    options: DEFAULT_OPTIONS,
    playerPath: '/app/dist-player/showtape-play.cjs',
    nodeArchivePath: '/cache/node-v22-linux-arm64.tar.gz',
    modulesArchivePath: '/app/dist-player/modules/pi-arm64.tar.gz',
    appVersion: '0.1.0',
    builtAt: new Date('2026-11-19T22:00:00Z'),
    ...patch,
  }
}

const file = (plan: ReturnType<typeof planBundle>, path: string) => plan.find((f) => f.path === path)

describe('planBundle', () => {
  it('copies each show once, telling apart two files of one name', () => {
    const plan = planBundle(input())
    const shows = plan.filter((f) => f.path.startsWith('shows/'))
    expect(shows).toEqual([
      { path: 'shows/intro.showtape', copyFrom: '/home/me/shows/Intro.showtape' },
      { path: 'shows/intro-2.showtape', copyFrom: '/home/me/other/intro.showtape' },
    ])
    const production = JSON.parse(file(plan, 'production.production')!.text!)
    expect(production.entries).toEqual([
      { file: 'shows/intro.showtape', gapMs: 2000 },
      { file: 'shows/intro-2.showtape', gapMs: 0 },
      { file: 'shows/intro.showtape', gapMs: 500 },
    ])
    expect(production.format).toBe('hitec-showtape-production')
  })

  it('carries the player, its dependencies and the scripts', () => {
    const plan = planBundle(input())
    expect(file(plan, 'showtape-play.cjs')!.copyFrom).toBe('/app/dist-player/showtape-play.cjs')
    expect(JSON.parse(file(plan, 'package.json')!.text!).dependencies).toEqual(PLAYER_DEPENDENCIES)
    for (const script of ['install.sh', 'uninstall.sh', 'play-once.sh']) expect(file(plan, script)!.executable).toBe(true)
  })

  it('names the adapter port in the service, quoted, and escapes systemd specifiers', () => {
    const plan = planBundle(input({ name: '100% lobby', options: { ...DEFAULT_OPTIONS, port: '/dev/serial/by-id/usb-Artery CDC' } }))
    const unit = file(plan, 'showtape-play.service')!.text!
    expect(unit).toContain("--port '/dev/serial/by-id/usb-Artery CDC'")
    expect(unit).toContain('Description=Motion Studio player: 100%% lobby')
  })

  it('offers a read-only system only on a Pi, and only when asked', () => {
    const ro = (platform: BundleInput['options']['platform'], readOnly: boolean) =>
      file(planBundle(input({ options: { ...DEFAULT_OPTIONS, platform, readOnly } })), 'install.sh')!.text!.includes('do_overlayfs')
    expect(ro('pi-arm64', true)).toBe(true)
    expect(ro('pi-arm64', false)).toBe(false)
    expect(ro('linux-x64', true)).toBe(false)
  })

  it('carries Node.js and the libraries offline, and fetches them online', () => {
    const offline = planBundle(input())
    expect(file(offline, 'runtime/node-v22.23.5-linux-arm64.tar.gz')!.copyFrom).toBe('/cache/node-v22-linux-arm64.tar.gz')
    expect(file(offline, 'runtime/node_modules.tar.gz')!.copyFrom).toBe('/app/dist-player/modules/pi-arm64.tar.gz')
    const sh = file(offline, 'install.sh')!.text!
    expect(sh).not.toContain('npm install')
    expect(sh).toContain(offlineRuntime('pi-arm64')!.nodeSha256)
    expect(file(offline, 'README.txt')!.text).toContain('no internet')

    const online = planBundle(input({ options: { ...DEFAULT_OPTIONS, offline: false } }))
    expect(online.some((f) => f.path.startsWith('runtime/'))).toBe(false)
    expect(file(online, 'install.sh')!.text).toContain('npm install')
  })

  it('has an offline runtime for every platform it can install on', () => {
    for (const p of PLATFORMS) expect(offlineRuntime(p.id) != null).toBe(p.ready)
    expect(offlineRuntime('pi-armhf')!.nodeArchive).toBe('node-v22.23.5-linux-armv7l.tar.gz')
  })

  it('checks the machine is the one it was made for', () => {
    const sh = file(planBundle(input({ options: { ...DEFAULT_OPTIONS, platform: 'linux-x64' } })), 'install.sh')!.text!
    expect(sh).toContain('MACHINES=(x86_64)')
  })
})

describe('the scripts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bundle-test-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const awkward = input({ name: `Bob's "lobby" $HOME \`x\``, options: { ...DEFAULT_OPTIONS, user: "o'brien", readOnly: true } })
  for (const offline of [true, false]) {
    for (const name of ['install.sh', 'uninstall.sh', 'play-once.sh']) {
      it(`${name} is valid bash, ${offline ? 'offline' : 'online'}, whatever the production is called`, () => {
        const path = join(dir, name)
        writeFileSync(path, file(planBundle({ ...awkward, options: { ...awkward.options, offline } }), name)!.text!)
        expect(() => execFileSync('bash', ['-n', path])).not.toThrow()
      })
    }
  }

  it('install.sh explains itself without needing root', () => {
    const path = join(dir, 'install.sh')
    writeFileSync(path, file(planBundle(input()), 'install.sh')!.text!)
    const out = execFileSync('bash', [path, '--help'], { encoding: 'utf8' })
    expect(out).toContain('sudo bash install.sh')
  })

  it('install.sh takes the user it was given literally', () => {
    const sh = file(planBundle(awkward), 'install.sh')!.text!
    const path = join(dir, 'user.sh')
    // Just the line that sets it, run on its own.
    writeFileSync(path, `${sh.split('\n').find((l) => l.startsWith('RUN_USER='))}\nprintf %s "$RUN_USER"`)
    expect(execFileSync('bash', [path], { encoding: 'utf8' })).toBe("o'brien")
  })
})

describe("install.sh's choice of Node", () => {
  const dir = mkdtempSync(join(tmpdir(), 'bundle-node-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const script = (path: string, body: string) => {
    writeFileSync(path, `#!/bin/bash\n${body}\n`)
    chmodSync(path, 0o755)
  }
  // A node that answers the version questions install.sh asks.
  const fakeNode = (path: string, major: number) =>
    script(path, `case "$1" in -p) echo ${major} ;; --version) echo v${major}.0.0 ;; esac`)

  // Stand-ins: sudo just runs the command, as root's sudo -u would; an old
  // node first on the path, as Debian's 18; nvm's default, a newer one.
  const bin = join(dir, 'bin')
  const home = join(dir, 'home')
  const nvmBin = join(home, '.nvm/versions/node/v22.0.0/bin')
  mkdirSync(bin, { recursive: true })
  mkdirSync(nvmBin, { recursive: true })
  script(join(bin, 'sudo'), 'while [[ "$1" == -* ]]; do [[ "$1" == -u ]] && shift; shift; done; exec "$@"')
  fakeNode(join(bin, 'node'), 18)
  script(join(bin, 'npm'), 'true')
  fakeNode(join(nvmBin, 'node'), 22)
  script(join(nvmBin, 'npm'), 'true')
  writeFileSync(join(home, '.nvm/nvm.sh'), `nvm() { echo "${join(nvmBin, 'node')}"; }`)

  const choose = (pathDirs: string[]) => {
    const sh = file(planBundle(input({ options: { ...DEFAULT_OPTIONS, offline: false } })), 'install.sh')!.text!.split('\n')
    const from = sh.findIndex((l) => l.startsWith('node_major()'))
    const to = sh.findIndex((l) => l.startsWith('echo "Using Node.js'))
    const path = join(dir, 'choose.sh')
    writeFileSync(path, ['fail() { echo "FAIL $*"; exit 1; }', 'RUN_USER=me', ...sh.slice(from, to), 'printf %s "$NODE"'].join('\n'))
    const env = { PATH: [...pathDirs, '/usr/bin', '/bin'].join(':'), HOME: home }
    return execFileSync('bash', [path], { encoding: 'utf8', env })
  }

  it("takes nvm's default when the node sudo sees is too old", () => {
    expect(choose([bin])).toBe(join(nvmBin, 'node'))
  })

  it('takes the node on the path when it is new enough', () => {
    expect(choose([nvmBin, bin])).toBe(join(nvmBin, 'node'))
    fakeNode(join(bin, 'node'), 20)
    expect(choose([bin])).toBe(join(bin, 'node'))
  })
})

describe('names', () => {
  it('makes a safe folder name', () => {
    expect(safeName('Café Lobby / Day 2!')).toBe('cafe-lobby-day-2')
    expect(safeName('***')).toBe('production')
    expect(bundleFolderName('Lobby')).toBe('lobby-installation')
  })

  it('pins the versions the app itself uses', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8'))
    expect(pkg.dependencies.koffi).toBe(PLAYER_DEPENDENCIES.koffi)
    const serialport = JSON.parse(readFileSync(join(__dirname, '../../node_modules/serialport/package.json'), 'utf8'))
    expect(serialport.version).toBe(PLAYER_DEPENDENCIES.serialport)
  })
})
