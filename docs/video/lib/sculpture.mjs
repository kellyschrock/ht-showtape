// Renders the Orrery sculpture frame by frame in headless Chrome, its rings
// at the angles the show gives them, through the app's own sampling code.
import { readFileSync, mkdirSync } from 'node:fs'
import { extname, join } from 'node:path'
import { launch } from './browser.mjs'
import { build } from 'esbuild'

// The app's own code for where a servo is told to be: cues made into keys,
// curves sampled, limits applied. Bundled here, since it is TypeScript.
const { outputFiles } = await build({
  stdin: {
    contents: "export { sampleChannel, slew } from './src/show/sample'; export { resolveShow } from './src/show/poses'",
    resolveDir: new URL('../../..', import.meta.url).pathname,
    loader: 'ts',
  },
  bundle: true, format: 'esm', write: false, platform: 'node',
})
const { sampleChannel, slew, resolveShow } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'))

const HERE = new URL('..', import.meta.url).pathname
const TYPES = { '.html': 'text/html', '.js': 'text/javascript' }

/** Where the show's servos really are at each frame: sampled, then held to each channel's max speed. */
export function anglesFor(drawn, fromMs, frames, fps = 30) {
  const show = resolveShow(drawn)
  const dt = 1000 / fps
  // Settle the slew for a second first, so a clip that starts mid-show starts right.
  let pos = show.channels.map((c) => sampleChannel(c, Math.max(0, fromMs - 1000)))
  const out = []
  for (let f = -Math.round(fps); f < frames; f++) {
    const t = fromMs + f * dt
    pos = show.channels.map((c, i) => slew(pos[i], sampleChannel(c, t), c.maxSpeed, dt))
    if (f >= 0) out.push(pos.map((v, i) => (show.channels[i].invert ? -v : v)))
  }
  return out
}

/** The same, at a given show time for each frame, as when someone scrubs. */
export function anglesAt(drawn, times, fps = 30) {
  const show = resolveShow(drawn)
  const dt = 1000 / fps
  let pos = show.channels.map((c) => sampleChannel(c, times[0]))
  return times.map((t) => {
    pos = show.channels.map((c, i) => slew(pos[i], sampleChannel(c, t), c.maxSpeed, dt))
    return pos.map((v, i) => (show.channels[i].invert ? -v : v))
  })
}

export async function sculpturePage(browser, { width = 1920, height = 1080 } = {}) {
  const page = await browser.newPage()
  await page.setViewport({ width, height, deviceScaleFactor: 1 })
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname
    const file = path.startsWith('/three/')
      ? join(process.env.TOOLS, 'node_modules', path)
      : join(HERE, 'sculpture', path === '/' ? 'index.html' : path)
    try {
      req.respond({ status: 200, contentType: TYPES[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) })
    } catch {
      req.respond({ status: 404, body: '' })
    }
  })
  page.on('pageerror', (e) => console.error('sculpture:', e.message))
  await page.goto('http://sculpture.local/')
  await page.waitForFunction('window.ready === true')
  return page
}

/**
 * Renders frames into dir. view(f, n) gives the camera for frame f of n.
 * angles is a list of per-frame ring angles, from anglesFor.
 */
export async function renderClip(page, dir, angles, view) {
  mkdirSync(dir, { recursive: true })
  for (let f = 0; f < angles.length; f++) {
    await page.evaluate((a, v) => window.draw(a, v), angles[f], view(f, angles.length))
    await page.screenshot({ path: `${dir}/${String(f).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 93 })
  }
}

export { launch }
