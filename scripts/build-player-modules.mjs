/**
 * The player's native libraries, serialport and koffi, fetched for each
 * platform an installation can be made for and packed as
 * dist-player/modules/<platform>.tar.gz. An offline installation carries the
 * right one, so the target needs no npm and no internet.
 *
 * npm's --os and --cpu pick each platform's prebuilt binaries; install
 * scripts are skipped, as both libraries load their prebuilds at run time.
 * The versions are the ones installed here, which the app itself uses.
 *
 * It needs internet the first time, and again only when a version changes.
 * Without it the build carries on, and the wizard says offline bundles need
 * this step.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const OUT = resolve('dist-player/modules')
const runtime = JSON.parse(readFileSync('src/install/runtime.json', 'utf8'))
const version = (name) => JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8')).version
const dependencies = { serialport: version('serialport'), koffi: version('koffi') }
const stamp = JSON.stringify({ dependencies, targets: runtime.targets })

/**
 * Runs npm. Under npm run, npm_execpath is npm's own script, run here with
 * this Node; Windows will not start npm.cmd without a shell.
 */
function npm(args, options) {
  const cli = process.env.npm_execpath
  if (cli) execFileSync(process.execPath, [cli, ...args], options)
  else execFileSync('npm', args, { ...options, shell: process.platform === 'win32' })
}

const stampFile = join(OUT, 'stamp.json')
const ids = Object.keys(runtime.targets)
const current =
  existsSync(stampFile) && readFileSync(stampFile, 'utf8') === stamp && ids.every((id) => existsSync(join(OUT, `${id}.tar.gz`)))

if (current) {
  console.log('Player libraries for offline installations are up to date.')
} else {
  try {
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    for (const [id, { npmCpu }] of Object.entries(runtime.targets)) {
      const work = mkdtempSync(join(tmpdir(), `player-modules-${id}-`))
      try {
        writeFileSync(join(work, 'package.json'), JSON.stringify({ private: true, dependencies }))
        npm(
          ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock', '--loglevel=error', '--os=linux', `--cpu=${npmCpu}`, '--libc=glibc'],
          { cwd: work, stdio: ['ignore', 'ignore', 'inherit'] }
        )
        const modules = join(work, 'node_modules')
        rmSync(join(modules, '.bin'), { recursive: true, force: true })
        // serialport carries every platform's prebuilds; keep this one's.
        const prebuilds = join(modules, '@serialport/bindings-cpp/prebuilds')
        for (const dir of readdirSync(prebuilds)) {
          if (dir !== `linux-${npmCpu}`) rmSync(join(prebuilds, dir), { recursive: true, force: true })
        }
        // A relative archive name: GNU tar, as Git for Windows has, reads C:\ as a remote host.
        execFileSync('tar', ['-czf', `${id}.tar.gz`, '-C', work, 'node_modules'], { cwd: OUT })
        console.log(`Player libraries for ${id} packed.`)
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    }
    writeFileSync(stampFile, stamp)
  } catch (error) {
    rmSync(OUT, { recursive: true, force: true })
    console.warn(`Could not fetch the player libraries for offline installations (${error.message}).`)
    console.warn('Installations can still be made to fetch them while installing. Run npm run build:player online to add them.')
  }
}
