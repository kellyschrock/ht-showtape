// Writes orrery.showtape: the demo show for the video's made-up sculpture,
// six nested rings, one servo each, outermost first.
import { writeFileSync } from 'node:fs'

const COLORS = ['#5b76d9', '#e0ba78', '#4ecb71', '#ff5c6b', '#b07be0', '#4fc3d9']
const names = ['Ring 1', 'Ring 2', 'Ring 3', 'Ring 4', 'Ring 5', 'Ring 6']
let n = 0
const id = (p) => `${p}demo${(n++).toString(36)}`
const r1 = (v) => Math.round(v * 10) / 10

const poses = [
  { id: 'pAligned', name: 'Aligned', values: Object.fromEntries(names.map((nm) => [nm, 0])) },
  { id: 'pBloom', name: 'Bloom', values: Object.fromEntries(names.map((nm, i) => [nm, i % 2 ? -45 : 45])) },
]
const cues = [
  { id: 'q1', t: 0, poseId: 'pAligned', holdMs: 1200, ease: 'smooth' },
  { id: 'q2', t: 12500, poseId: 'pBloom', holdMs: 1500, ease: 'smooth' },
  { id: 'q3', t: 23000, poseId: 'pAligned', holdMs: 1000, ease: 'smooth' },
]

const channels = names.map((name, i) => {
  const keys = []
  const k = (t, v, ease = 'smooth') => keys.push({ id: id('k'), t: Math.round(t), v: r1(v), ease })
  // 1.2–11.5 s: a wave rolling inward, each ring a little later and a little smaller.
  const amp = 55 - i * 4
  const delay = i * 280
  let sign = i % 2 ? -1 : 1
  for (let t = 2000 + delay; t < 11300; t += 1500) {
    k(t, sign * amp)
    sign = -sign
  }
  // 14–22 s: rings swing in pairs, opposite ways; ring 3 zig-zags, ring 6 steps.
  const pair = Math.floor(i / 2)
  const dir = i % 2 ? -1 : 1
  if (i === 2) {
    for (const [t, v] of [[15000, 40], [16200, -30], [17400, 40], [18600, -30]]) k(t, v, 'linear')
    k(19800, 20, 'smooth')
    k(21200, -35, 'smooth')
  } else if (i === 5) {
    for (const [t, v] of [[15000, 30], [16500, -30], [18000, 30], [19500, -30]]) k(t, v, 'step')
    k(21000, 25, 'smooth')
  } else {
    for (let j = 0; j < 4; j++) k(14800 + pair * 350 + j * 1800, dir * (j % 2 ? -50 : 50))
  }
  // 24.5–30 s: a slow spiral out of alignment and back.
  k(25000 + i * 300, (i % 2 ? -1 : 1) * (30 + i * 5))
  k(27500 + i * 200, (i % 2 ? 1 : -1) * (20 + i * 4))
  k(29600, 0)
  return {
    id: `c${i + 1}`, name, color: COLORS[i],
    servo: { protocol: 'default', servoId: i + 1, nodeId: i + 1 },
    min: -60, max: 60, rest: 0, maxSpeed: 180, invert: false, trim: 0, mute: false, solo: false,
    keys,
  }
})

const show = {
  format: 'hitec-showtape', version: 1, name: 'Orrery',
  source: { kind: 'time', durationMs: 30000, fps: 30, bpm: null },
  bus: { protocol: 'can20a', speedCode: 0 },
  outputHz: 50, approachSpeed: 30,
  channels, cues, poses,
}
writeFileSync(new URL('./orrery.showtape', import.meta.url), JSON.stringify(show, null, 2) + '\n')
console.log('wrote orrery.showtape', channels.map((c) => c.keys.length))
