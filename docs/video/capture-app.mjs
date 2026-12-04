// Records the app scenes of the video, frame by frame, from the browser
// build (npm run dev). Real mouse moves, clicks and drags, with a drawn
// cursor; the page's clock only moves between frames, so playback in the
// recording runs at exactly show speed.
//
//   APP=http://localhost:5199/ TOOLS=... OUT=... node capture-app.mjs [scene...]
import { readFileSync, writeFileSync } from 'node:fs'
import { launch, virtualPage, Recorder } from './lib/browser.mjs'
import { scenes } from './timeline.mjs'

const APP = process.env.APP ?? 'http://localhost:5199/'
const OUT = process.env.OUT ?? (() => { throw new Error('Set OUT') })()
const SHOW = readFileSync(new URL('./orrery.showtape', import.meta.url), 'utf8')
const FPS = 30
const only = process.argv.slice(2)

const CURSOR = `
  const c = document.createElement('div')
  c.id = 'demo-cursor'
  c.innerHTML = '<svg width="26" height="26" viewBox="0 0 26 26"><path d="M3 2 L3 21 L8 16.5 L11.5 24 L15 22.5 L11.6 15.2 L18 15.2 Z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg><span></span>'
  Object.assign(c.style, { position: 'fixed', left: '-50px', top: '-50px', zIndex: 99999, pointerEvents: 'none', filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.5))' })
  const ring = c.querySelector('span')
  Object.assign(ring.style, { position: 'absolute', left: '-14px', top: '-14px', width: '28px', height: '28px', borderRadius: '50%', border: '2px solid rgba(255,255,255,.9)', opacity: 0, transform: 'scale(.4)', transition: 'none' })
  document.body.appendChild(c)
  addEventListener('mousemove', (e) => { c.style.left = e.clientX - 3 + 'px'; c.style.top = e.clientY - 2 + 'px' }, true)
  addEventListener('mousedown', () => { ring.style.opacity = 1; ring.style.transform = 'scale(1)' }, true)
  addEventListener('mouseup', () => { ring.style.opacity = 0; ring.style.transform = 'scale(.4)' }, true)
`

const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2)

class Director {
  constructor(page, rec) { this.page = page; this.rec = rec; this.x = 900; this.y = 700; this.times = [] }
  async frame() {
    await this.rec.frame()
    this.times.push(await this.page.evaluate(() => window.__mods.transport.showTime()))
  }
  async hold(s) { for (let i = Math.round(s * FPS); i > 0; i--) await this.frame() }
  /** Glides the cursor to x, y over s seconds, one step per frame. */
  async move(x, y, s = 0.6) {
    const [x0, y0] = [this.x, this.y]
    const n = Math.max(1, Math.round(s * FPS))
    for (let i = 1; i <= n; i++) {
      const u = ease(i / n)
      await this.page.mouse.move(x0 + (x - x0) * u, y0 + (y - y0) * u)
      await this.frame()
    }
    this.x = x; this.y = y
  }
  async click(x, y, s) { await this.move(x, y, s); await this.page.mouse.down(); await this.frame(); await this.page.mouse.up(); await this.frame() }
  async dblclick(x, y, s) {
    await this.move(x, y, s)
    await this.page.mouse.click(x, y, { count: 2 })
    await this.frame(); await this.frame()
  }
  async drag(x, y, s = 1) { await this.page.mouse.down(); await this.frame(); await this.move(x, y, s); await this.page.mouse.up(); await this.frame() }
  /** Centre of the first element matching selector, optionally with the given text. */
  async at(selector, text) {
    const r = await this.page.evaluate((sel, text) => {
      const el = [...document.querySelectorAll(sel)].find((e) => !text || e.textContent.trim() === text)
      if (!el) return null
      const b = el.getBoundingClientRect()
      return [b.left + b.width / 2, b.top + b.height / 2]
    }, selector, text)
    if (!r) throw new Error(`Not found: ${selector} ${text ?? ''}`)
    return r
  }
  /** Screen position of the key nearest time t on lane i. */
  async key(i, t) {
    return this.page.evaluate((i, t) => {
      const lane = document.querySelectorAll('.st-lane')[i]
      const zoom = window.__mods.transport.useTransport.getState().zoom
      const r = lane.getBoundingClientRect()
      let best = null
      for (const c of lane.querySelectorAll('.st-key__hit')) {
        const d = Math.abs(+c.getAttribute('cx') - (t * zoom) / 1000)
        if (!best || d < best.d) best = { d, x: r.left + +c.getAttribute('cx'), y: r.top + +c.getAttribute('cy') }
      }
      return [best.x, best.y]
    }, i, t)
  }
  async laneAt(i, t, frac = 0.5) {
    return this.page.evaluate((i, t, frac) => {
      const lane = document.querySelectorAll('.st-lane')[i]
      const zoom = window.__mods.transport.useTransport.getState().zoom
      const r = lane.getBoundingClientRect()
      return [r.left + (t * zoom) / 1000, r.top + r.height * frac]
    }, i, t, frac)
  }
  run(fn) { return this.page.evaluate(fn) }
}

async function fresh(browser) {
  const page = await virtualPage(browser)
  page.on('pageerror', (e) => console.error('app:', e.message))
  await page.goto(APP, { waitUntil: 'networkidle0' })
  await page.evaluate(async (text, cursor) => {
    window.__mods = {
      show: await import('/src/stores/show.ts'),
      transport: await import('/src/stores/transport.ts'),
    }
    window.__mods.show.useShow.getState().load(text, null)
    new Function(cursor)()
    window.__easeSelect = () => [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'linear'))
  }, SHOW, CURSOR)
  return page
}

// Each scene leaves the page as it found it, more or less, but starts from
// a freshly loaded show so they can be re-recorded one at a time.
const SCENES = {
  async timeline(d) {
    await d.hold(0.4)
    const play = await d.at('.st-tbtn--play')
    await d.click(...play, 0.8)
    await d.move(play[0] + 260, play[1] + 520, 1.2)
  },

  async keys(d) {
    await d.run(() => window.__mods.transport.useTransport.getState().seek(2600))
    await d.hold(0.3)
    // Ring 2: a new key between two of its swings, pulled up into a bump.
    const [x, y] = await d.laneAt(1, 4530, 0.5)
    await d.dblclick(x, y, 1.0)
    await d.hold(0.4)
    const k = await d.key(1, 4530)
    await d.move(k[0], k[1], 0.25)
    await d.drag(k[0] + 4, k[1] - 20, 1.0)
    await d.hold(0.4)
    // Its curve, in the Inspector: smooth to linear, then hold.
    const sel = await d.page.evaluate(() => {
      const b = window.__easeSelect().getBoundingClientRect()
      return [b.left + b.width / 2, b.top + b.height / 2]
    })
    await d.click(...sel, 0.9)
    for (const ease of ['linear', 'step']) {
      await d.page.evaluate((ease) => {
        const s = window.__easeSelect()
        const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
        set.call(s, ease)
        s.dispatchEvent(new Event('change', { bubbles: true }))
      }, ease)
      await d.hold(1.0)
    }
  },

  async play(d) {
    await d.run(() => window.__mods.transport.useTransport.getState().seek(1800))
    await d.hold(0.3)
    const play = await d.at('.st-tbtn--play')
    await d.click(...play, 0.4)
    await d.move(play[0] + 300, play[1] + 400, 0.8)
    await d.hold(2.3)
    // Pause, then scrub the ruler back and forth.
    await d.page.keyboard.press('Space')
    const now = await d.run(() => window.__mods.transport.showTime())
    const [x] = await d.laneAt(0, now, 0)
    const ry = (await d.at('.st-ruler'))[1]
    await d.move(x, ry, 0.5)
    await d.page.mouse.down(); await d.frame()
    await d.move(x - 230, ry, 1.0)
    await d.move(x + 60, ry, 0.9)
    await d.page.mouse.up(); await d.frame()
    await d.hold(0.3)
  },

  async speed(d) {
    await d.hold(0.3)
    // Ring 1's key at 5 s, dragged in close to the one before: too fast.
    const k = await d.key(0, 5000)
    await d.move(k[0], k[1], 0.9)
    await d.drag(k[0] - 84, k[1], 1.3)
    await d.hold(3.2)
    // Lift it clear of the warning again.
    await d.drag(k[0] - 84 + 46, k[1] + 6, 1.0)
    await d.hold(0.6)
    await d.move(k[0] + 120, k[1] + 120, 0.8)
  },

  async monitor(d) {
    await d.run(() => window.__mods.transport.useTransport.getState().seek(3000))
    const tab = await d.at('.st-tab', 'Monitor')
    await d.click(...tab, 0.9)
    await d.hold(0.3)
    await d.page.keyboard.press('Space')
    await d.move(tab[0] - 420, tab[1] + 560, 1.5)
  },

  async poses(d) {
    // Zoom out until the whole show fits, so both "Aligned" cues are in view.
    const z0 = await d.run(() => window.__mods.transport.useTransport.getState().zoom)
    for (let i = 1; i <= 24; i++) {
      await d.page.evaluate((z) => window.__mods.transport.useTransport.getState().setZoom(z), z0 + (39 - z0) * ease(i / 24))
      await d.frame()
    }
    const tab = await d.at('.st-tab', 'Poses')
    await d.click(...tab, 0.7)
    await d.hold(0.2)
    const item = await d.at('.st-poselist__name', 'Aligned')
    await d.click(...item, 0.7)
    await d.hold(0.4)
    // Ring 1 and Ring 3 sliders: both Aligned cues on the timeline follow.
    for (const [i, v] of [[0, 40], [2, -35]]) {
      const thumb = await d.page.evaluate((i, v) => {
        const r = document.querySelectorAll('.st-joint .ht-range')[i]
        const b = r.getBoundingClientRect()
        const at = (val) => b.left + 8 + ((val - +r.min) / (+r.max - +r.min)) * (b.width - 16)
        return [at(+r.value), at(v), b.top + b.height / 2]
      }, i, v)
      await d.move(thumb[0], thumb[2], 0.6)
      await d.drag(thumb[1], thumb[2], 1.1)
      await d.hold(0.3)
    }
  },
}

const browser = await launch()
const timing = {}
for (const s of scenes.filter((s) => s.app && (!only.length || only.includes(s.id)))) {
  const page = await fresh(browser)
  const rec = new Recorder(page, `${OUT}/app/${s.id}`, FPS)
  const d = new Director(page, rec)
  await page.mouse.move(d.x, d.y)
  await SCENES[s.id](d)
  // Pad to the scene's length, with the clock still running.
  const want = Math.round(s.duration * FPS)
  if (d.times.length > want) console.warn(`${s.id}: ${d.times.length} frames, more than the ${want} it has`)
  while (d.times.length < want) await d.frame()
  timing[s.id] = d.times
  console.log(`${s.id}: ${d.times.length} frames`)
  await page.close()
}
await browser.close()
let all = {}
try { all = JSON.parse(readFileSync(`${OUT}/app/times.json`, 'utf8')) } catch {}
writeFileSync(`${OUT}/app/times.json`, JSON.stringify({ ...all, ...timing }))
