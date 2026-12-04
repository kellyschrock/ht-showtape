// Cuts the video together with ffmpeg: one clip per scene, crossfaded,
// with the narration placed by timeline.mjs and the music ducked under it.
//   OUT=... node compose.mjs [final.mp4]
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { scenes, FPS, XFADE } from './timeline.mjs'

const OUT = process.env.OUT
const HERE = new URL('.', import.meta.url).pathname
const FINAL = process.argv[2] ?? `${OUT}/motion-studio.mp4`
const DEPLOY_STILL = 4.5
mkdirSync(`${OUT}/clips`, { recursive: true })

const ff = (args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' })
const enc = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '14', '-pix_fmt', 'yuv420p', '-r', String(FPS)]
const frames = (dir) => ['-framerate', String(FPS), '-i', `${OUT}/${dir}/%05d.jpg`]
const png = (name) => ['-loop', '1', '-framerate', String(FPS), '-i', `${OUT}/overlays/${name}.png`]
/** An overlay that fades in at a and out at b, over the main stream. */
const fadeOver = (main, ov, a, b, out) =>
  `[${ov}]format=rgba,fade=t=in:st=${a}:d=0.6:alpha=1${b ? `,fade=t=out:st=${b}:d=0.5:alpha=1` : ''}[${ov}f];[${main}][${ov}f]overlay=shortest=1[${out}]`

function clip(s) {
  const d = s.duration
  const out = `${OUT}/clips/${s.id}.mp4`
  const t = ['-t', String(d)]
  const capOut = d - 0.9
  switch (s.id) {
    case 'open':
      return ff([...frames('sculpture/open'), ...png('title'), '-filter_complex', fadeOver('0:v', '1:v', 5.0, null, 'v'), '-map', '[v]', ...t, ...enc, out])
    case 'play':
      return ff([...frames('app/play'), ...frames('sculpture/play'), ...png('cap-play'),
        '-filter_complex', `[0:v]crop=1080:1080:0:0[a];[1:v]drawbox=x=0:y=0:w=3:h=ih:color=0x2a2c33:t=fill[b];[a][b]hstack[s];` + fadeOver('s', '2:v', 0.5, capOut, 'v'),
        '-map', '[v]', ...t, ...enc, out])
    case 'speed': {
      // Punch in on the red band and the Inspector's speed readout, then ease back out.
      const n = Math.round(d * FPS)
      const zin = `if(lt(on,30),1,if(lt(on,75),1+0.2*(1-cos(PI*(on-30)/45))/2,if(lt(on,${n - 45}),1.2,1.2-0.2*(1-cos(PI*(on-${n - 45})/40))/2)))`
      return ff([...frames('app/speed'), ...png('cap-speed'),
        '-filter_complex', `[0:v]tpad=stop_mode=clone:stop_duration=3,scale=3840:2160,zoompan=z='max(1,${zin})':x='(iw-iw/zoom)*0.82':y='(ih-ih/zoom)*0.25':d=1:s=1920x1080:fps=${FPS}[z];` + fadeOver('z', '1:v', 0.5, capOut, 'v'),
        '-map', '[v]', ...t, ...enc, out])
    }
    case 'deploy': {
      // The install wizard's last page, then the figure playing on its own.
      const sd = DEPLOY_STILL
      return ff(['-f', 'lavfi', '-i', `color=c=0x131417:s=1920x1080:r=${FPS}:d=${sd + 0.5}`,
        '-loop', '1', '-framerate', String(FPS), '-i', `${HERE}../overview/img/wiz-done.jpg`,
        ...frames('sculpture/deploy'), ...png('deploy'),
        '-filter_complex',
        `[1:v]scale=w='1340*(1+0.05*t/${sd})':h=-2:eval=frame[w];[0:v][w]overlay=x=(W-w)/2:y=(H-h)/2:eval=frame:shortest=1,trim=duration=${sd + 0.5}[still];` +
        `[2:v]trim=duration=${d - sd + 0.5},setpts=PTS-STARTPTS[fig0];` + fadeOver('fig0', '3:v', 1.0, null, 'fig') + ';' +
        `[still]settb=1/${FPS}[st];[fig]settb=1/${FPS}[fg];[st][fg]xfade=transition=fade:duration=0.5:offset=${sd}[v]`,
        '-map', '[v]', ...t, ...enc, out])
    }
    case 'close':
      return ff([...frames('sculpture/close'), ...png('end'), '-filter_complex', fadeOver('0:v', '1:v', 12.6, null, 'v'), '-map', '[v]', ...t, ...enc, out])
    default:
      // A scene that ends still may run a little past its recording: hold its last frame.
      return ff([...frames(`app/${s.id}`), ...png(`cap-${s.id}`), '-filter_complex', '[0:v]tpad=stop_mode=clone:stop_duration=3[p];' + fadeOver('p', '1:v', 0.5, capOut, 'v'), '-map', '[v]', ...t, ...enc, out])
  }
}

for (const s of scenes) {
  if (process.env.SKIP_CLIPS) break
  clip(s)
  console.log('clip', s.id)
}

// Where each scene starts once they overlap.
let at = 0
const starts = scenes.map((s) => { const a = at; at += s.duration - XFADE; return a })
const total = at + XFADE

// Music, cut to length, brightening where the finale starts.
execFileSync('python3', [`${HERE}make-music.py`, `${OUT}/music.wav`, total.toFixed(3), starts.at(-1).toFixed(3)], { stdio: 'inherit' })

// Video: the clips crossfaded in order.
const vin = scenes.flatMap((s) => ['-i', `${OUT}/clips/${s.id}.mp4`])
let chain = ''
let prev = '0:v'
scenes.slice(1).forEach((s, i) => {
  const outL = i === scenes.length - 2 ? 'vx' : `x${i}`
  chain += `[${prev}][${i + 1}:v]xfade=transition=fade:duration=${XFADE}:offset=${(starts[i + 1]).toFixed(3)}[${outL}];`
  prev = outL
})
chain += `[vx]fade=t=in:st=0:d=0.8,fade=t=out:st=${(total - 1.2).toFixed(3)}:d=1.2[v]`

// Audio: each narration line at its time, music under it, ducked while it speaks.
const nv = scenes.length
const voIn = scenes.flatMap((s) => ['-i', `${OUT}/voice/${s.id}.wav`])
const voMix = scenes.map((s, i) => `[${nv + i}:a]aresample=44100,aformat=channel_layouts=stereo,adelay=${Math.round((starts[i] + s.vo) * 1000)}:all=1[n${i}]`).join(';')
const aIdx = 2 * nv
writeFileSync(`${OUT}/cut.json`, JSON.stringify({ total, starts: Object.fromEntries(scenes.map((s, i) => [s.id, starts[i]])) }, null, 2))
const audio =
  `${voMix};${scenes.map((_, i) => `[n${i}]`).join('')}amix=inputs=${nv}:normalize=0,apad,atrim=0:${total.toFixed(3)},aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,asplit[vo][key];` +
  `[${aIdx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,volume=0.42,atrim=0:${total.toFixed(3)}[mus];` +
  `[mus][key]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=600:makeup=1[duck];` +
  `[vo]volume=1.0,highpass=f=80,acompressor=threshold=0.2:ratio=2.5:attack=5:release=120[vop];` +
  `[duck][vop]amix=inputs=2:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11[a]`

ff([...vin, ...voIn, '-i', `${OUT}/music.wav`, '-filter_complex', chain + ';' + audio,
  '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(FPS),
  // Level 4.1 and 48 kHz: what every player and hardware decoder takes for 1080p.
  '-profile:v', 'high', '-level:v', '4.1', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', '-t', total.toFixed(3), FINAL])
console.log(`wrote ${FINAL}: ${total.toFixed(1)} s`)
