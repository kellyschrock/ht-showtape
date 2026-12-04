// Headless Chrome with a clock we turn by hand, so every frame is captured
// at exactly the show time it stands for, however long a screenshot takes.
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'

const TOOLS = process.env.TOOLS
if (!TOOLS) throw new Error('Set TOOLS to the folder where puppeteer-core is installed')
const puppeteer = createRequire(`${TOOLS}/package.json`)('puppeteer-core')

export const W = 1536, H = 864, SCALE = 1.25 // 1920 x 1080 frames

export async function launch() {
  return puppeteer.launch({
    executablePath: process.env.CHROME || '/usr/bin/google-chrome',
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars', '--force-color-profile=srgb'],
  })
}

/** A page whose performance.now() only moves when tick() says so. */
export async function virtualPage(browser, { width = W, height = H, scale = SCALE } = {}) {
  const page = await browser.newPage()
  await page.setViewport({ width, height, deviceScaleFactor: scale })
  await page.evaluateOnNewDocument(() => {
    let now = 1000
    performance.now = () => now
    window.__advance = (ms) => { now += ms }
  })
  return page
}

/** Advances the page clock by ms and lets two animation frames run on it. */
export async function tick(page, ms) {
  await page.evaluate((ms) => {
    window.__advance(ms)
    return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  }, ms)
}

export class Recorder {
  constructor(page, dir, fps = 30) {
    this.page = page; this.dir = dir; this.fps = fps; this.n = 0
    mkdirSync(dir, { recursive: true })
  }
  async frame() {
    await tick(this.page, 1000 / this.fps)
    await this.page.screenshot({ path: `${this.dir}/${String(this.n++).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 92 })
  }
  async hold(seconds) { for (let i = Math.round(seconds * this.fps); i > 0; i--) await this.frame() }
}
