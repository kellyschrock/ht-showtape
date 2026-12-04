// The cut: each scene in order, how long it runs, when its narration line
// starts, and its caption. Narration lines are in narration.json by id.
export const FPS = 30
export const XFADE = 0.5 // seconds each scene overlaps the one before

export const scenes = [
  { id: 'open', duration: 10.0, vo: 1.2, sculpture: true },
  { id: 'timeline', duration: 10.2, vo: 0.6, app: true, caption: 'One lane per servo' },
  { id: 'keys', duration: 8.4, vo: 0.4, app: true, caption: 'Keyframes and curves' },
  { id: 'play', duration: 8.0, vo: 0.5, app: true, sculpture: true, caption: 'Play and scrub' },
  { id: 'speed', duration: 10.0, vo: 0.4, app: true, caption: 'Limits and top speed' },
  { id: 'monitor', duration: 7.2, vo: 0.5, app: true, caption: 'Monitor' },
  { id: 'poses', duration: 9.8, vo: 0.6, app: true, caption: 'Poses and cues' },
  { id: 'deploy', duration: 11.5, vo: 0.6, sculpture: true, caption: 'Runs on its own' },
  { id: 'close', duration: 19.0, vo: 8.4, sculpture: true },
]
