// Renders the sculpture clips. The "play" clip follows the app recording's
// own show times, frame for frame, so the rings move as its playhead does.
//   TOOLS=... OUT=... node render-sculpture.mjs [clip...]
import { readFileSync } from 'node:fs'
import { launch, sculpturePage, anglesFor, anglesAt, renderClip } from './lib/sculpture.mjs'
import { scenes, FPS } from './timeline.mjs'

const OUT = process.env.OUT
const show = JSON.parse(readFileSync(new URL('./orrery.showtape', import.meta.url), 'utf8'))
const len = (id) => Math.round(scenes.find((s) => s.id === id).duration * FPS)
const lerp = (a, b, u) => a + (b - a) * u
const smooth = (u) => u * u * (3 - 2 * u)
const DEPLOY_STILL = 4.5 // seconds of the install wizard before the sculpture

const clips = {
  open: { from: 1000, frames: len('open'), view: (f, n) => { const u = smooth(f / n); return { az: lerp(38, 14, u), el: lerp(16, 8, u), dist: lerp(10.5, 8.6, u), pan: -1.75 * smooth(Math.min(1, Math.max(0, (f / n - 0.25) / 0.45))) } } },
  play: { size: [840, 1080], frames: len('play'), view: (f, n) => ({ az: lerp(24, 16, f / n), el: 9, dist: 10.6, fov: 34 }) },
  deploy: { from: 11500, frames: len('deploy') - Math.round(DEPLOY_STILL * FPS) + 15, view: (f, n) => ({ az: lerp(-34, -18, f / n), el: 4, dist: 9.2, y: 1.9, pan: -1.9 }) },
  close: { from: 13000, frames: len('close'), view: (f, n) => { const u = smooth(Math.min(1, f / (n * 0.72))); return { az: lerp(-42, 0, u), el: lerp(18, 3, u), dist: lerp(8.4, 9.6, u), glowLevel: 1 + 0.6 * smooth(Math.max(0, (f / n - 0.6) / 0.4)) } } },
}

const only = process.argv.slice(2)
const browser = await launch()
for (const [id, c] of Object.entries(clips)) {
  if (only.length && !only.includes(id)) continue
  const [width, height] = c.size ?? [1920, 1080]
  const page = await sculpturePage(browser, { width, height })
  let angles
  if (id === 'play') {
    const times = JSON.parse(readFileSync(`${OUT}/app/times.json`, 'utf8')).play
    angles = anglesAt(show, times, FPS)
  } else angles = anglesFor(show, c.from, c.frames, FPS)
  const t0 = Date.now()
  await renderClip(page, `${OUT}/sculpture/${id}`, angles, c.view)
  console.log(`${id}: ${angles.length} frames in ${Math.round((Date.now() - t0) / 1000)} s`)
  await page.close()
}
await browser.close()
export { DEPLOY_STILL }
