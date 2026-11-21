import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { bundleFolderName, DEFAULT_OPTIONS, planBundle, PLAYER_DEPENDENCIES, safeName, type BundleInput } from './bundle'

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

  it('checks the machine is the one it was made for', () => {
    const sh = file(planBundle(input({ options: { ...DEFAULT_OPTIONS, platform: 'linux-x64' } })), 'install.sh')!.text!
    expect(sh).toContain('MACHINES=(x86_64)')
  })
})

describe('the scripts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bundle-test-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const awkward = input({ name: `Bob's "lobby" $HOME \`x\``, options: { ...DEFAULT_OPTIONS, user: "o'brien", readOnly: true } })
  for (const name of ['install.sh', 'uninstall.sh', 'play-once.sh']) {
    it(`${name} is valid bash, whatever the production is called`, () => {
      const path = join(dir, name)
      writeFileSync(path, file(planBundle(awkward), name)!.text!)
      expect(() => execFileSync('bash', ['-n', path])).not.toThrow()
    })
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
