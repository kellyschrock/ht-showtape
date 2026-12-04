// Renders the titles, captions and end card as transparent PNGs.
//   TOOLS=... OUT=... node render-overlays.mjs
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch } from './lib/browser.mjs'
import { scenes } from './timeline.mjs'

const OUT = `${process.env.OUT}/overlays`
mkdirSync(OUT, { recursive: true })
const HERE = new URL('.', import.meta.url).pathname
const browser = await launch()
const page = await browser.newPage()
await page.setViewport({ width: 1920, height: 1080 })
await page.setRequestInterception(true)
page.on('request', (req) => {
  const p = new URL(req.url()).pathname
  const file = p.startsWith('/fonts/') ? join(HERE, '../../ht-servo/src/assets', p) : join(HERE, 'overlays/index.html')
  req.respond({ status: 200, contentType: p.endsWith('.woff2') ? 'font/woff2' : 'text/html', body: readFileSync(file) })
})
await page.goto('http://overlays.local/')
const shots = [['title'], ['deploy'], ['end'], ...scenes.filter((s) => s.caption).map((s) => ['cap', s.caption, `cap-${s.id}`])]
for (const [id, text, name = id] of shots) {
  await page.evaluate((id, text) => window.show(id, text), id, text)
  await page.screenshot({ path: `${OUT}/${name}.png`, omitBackground: true })
}
await browser.close()
console.log('overlays:', shots.map((s) => s[2] ?? s[0]).join(' '))
