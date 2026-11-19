import { create } from 'zustand'
import { getBus, onBusChange } from '@ht/stores/connection'
import { InternalClock, type Clock } from '../clock/clock'
import { ServoOutput, type OutputStats } from '../playback/output'
import type { Pose, Show } from '../show/model'
import { holdPose, poseName, resolveShow } from '../show/poses'
import { channelDegrees, roundDegrees } from '../show/sample'
import { heldPose, usePoses } from './poses'
import { holdJog } from '../show/jog'
import { useJog } from './jog'
import { liveLog } from './liveLog'
import { useShow } from './show'

/**
 * Play, pause, seek, and whether the servos follow.
 *
 * The clock owns the time. This store only reads it once a frame for the
 * screen, so the playhead and the servos never disagree about where the
 * show is: the output asks the same clock when it sends.
 *
 * Output keeps running while paused, so scrubbing or nudging a key moves
 * the servos too. That is how a show gets built against the real figure.
 *
 * While a pose is held, a servo can be made limp and moved by hand; the
 * pose follows it. Anything that ends the hold engages it again where it
 * was left, so no servo stays limp unnoticed.
 */

interface TransportState {
  playing: boolean
  positionMs: number
  loop: boolean
  /** Playback speed for testing: 1 as drawn, below 1 slower. Editor only, never saved in the show. */
  rate: number
  /** Pixels per second on the timeline. */
  zoom: number
  snap: boolean

  armed: boolean
  arming: boolean
  outputError: string | null
  stats: OutputStats | null
  /** Channels whose servo has not answered since the output was armed. They are sent nothing. */
  silent: readonly string[]
  /** The servos are still ramping in from where they were found on going live. */
  goingLive: boolean
  /** Some servo is ramping to where the show has it: going live, a pose held or let go. Play waits. */
  easing: boolean
  /** Play was pressed with the figure away from the timeline: it is easing there, and plays on arrival. */
  starting: boolean
  /** Channel ids whose motor is released for moving by hand. */
  limp: readonly string[]
  /** Channels whose servo was found blocked, short of where it was sent, and is held where it stopped. */
  stalled: ReadonlyArray<{ id: string; name: string }>

  play(): void
  pause(): void
  toggle(): void
  stop(): void
  seek(ms: number): void
  setLoop(loop: boolean): void
  setRate(rate: number): void
  setZoom(zoom: number): void
  setSnap(snap: boolean): void
  arm(): Promise<void>
  disarm(): void
  goLimp(channelId: string): Promise<void>
  engage(channelId: string): Promise<void>
  /** Lets a stalled channel follow the show again, eased from where it was held. */
  resume(channelId: string): void
}

export const MIN_ZOOM = 10
export const MAX_ZOOM = 1000

const clock: Clock = new InternalClock()

/** Where the show is right now, read from the clock as output does, not from the last frame's playhead. */
export function showTime(): number {
  return clock.now()
}
let held: { show: Show; pose: Pose; out: Show } | null = null
let jogged: { show: Show; jog: object; out: Show } | null = null

/**
 * The show as the servos get it: cues turned into keys, and while a pose is
 * being shaped, the figure holding that pose. Output and the monitor both
 * read this, so they always agree.
 */
export function playbackShow(): Show {
  let show = resolveShow(useShow.getState().show)
  const pose = heldPose()
  if (pose) {
    if (held?.show !== show || held.pose !== pose) held = { show, pose, out: holdPose(show, pose) }
    show = held.out
  }
  // A channel moved by the Channel tab's slider holds that, over a pose too.
  const jog = useJog.getState().jog
  if (!jog) return show
  if (jogged?.show !== show || jogged.jog !== jog) jogged = { show, jog, out: holdJog(show, jog) }
  return jogged.out
}

/** Where the output last told a channel's servo to go, in degrees at the servo, or null when not live. */
export function commandedDegrees(channelId: string): number | null {
  return output?.positions.get(channelId) ?? null
}

let output: ServoOutput | null = null
let frame = 0
let statsTimer: ReturnType<typeof setInterval> | null = null

function duration(): number {
  return useShow.getState().show.source.durationMs
}

export const useTransport = create<TransportState>((set, get) => {
  function onFrame(): void {
    let t = clock.now()
    const end = duration()
    if (t >= end) {
      if (get().loop) {
        clock.seek(0)
        t = 0
      } else {
        clock.pause()
        clock.seek(end)
        t = end
        set({ playing: false, positionMs: t })
        return
      }
    }
    set({ positionMs: t })
    frame = requestAnimationFrame(onFrame)
  }

  function startPlaying(): void {
    clock.play()
    set({ playing: true, starting: false })
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(onFrame)
  }

  function stopOutput(error: string | null = null): void {
    output?.disarm()
    output = null
    if (statsTimer) clearInterval(statsTimer)
    statsTimer = null
    set({ armed: false, arming: false, goingLive: false, easing: false, starting: false, stats: null, silent: [], limp: [], stalled: [], outputError: error })
    liveLog.end()
  }

  function syncStalled(): void {
    const channels = useShow.getState().show.channels
    const ids = output ? [...output.stalledChannels.keys()] : []
    set({ stalled: ids.map((id) => ({ id, name: channels.find((c) => c.id === id)?.name ?? id })) })
  }

  function syncLimp(): void {
    set({ limp: output ? [...output.limpChannels] : [] })
  }

  /** A limp servo moved by hand moves the held pose with it. */
  function followHand(channelId: string, degrees: number): void {
    const pose = heldPose()
    const channel = playbackShow().channels.find((c) => c.id === channelId)
    if (!pose || !channel || pose.values[poseName(channel)] == null) return
    usePoses.getState().setValue(pose.id, poseName(channel), roundDegrees(channelDegrees(channel, degrees)))
  }

  function engageAll(): Promise<void> {
    const current = output
    if (!current || current.limpChannels.size === 0) return Promise.resolve()
    return current.engageAll().then(syncLimp, (error: unknown) => {
      syncLimp()
      set({ outputError: error instanceof Error ? error.message : String(error) })
    })
  }

  // Ending the hold, or holding a different pose, engages every limp servo.
  usePoses.subscribe((now, before) => {
    if (!now.posing || now.editingId !== before.editingId) void engageAll()
    if (now.posing === before.posing && now.editingId === before.editingId) return
    const pose = heldPose()
    output?.note(pose ? `holding pose ${pose.name}` : 'pose let go')
  })

  // The adapter going away takes the output with it.
  onBusChange((bus) => {
    if (!bus && output) stopOutput('The adapter disconnected.')
  })

  return {
    playing: false,
    positionMs: 0,
    loop: false,
    rate: 1,
    zoom: 80,
    snap: true,

    armed: false,
    arming: false,
    outputError: null,
    stats: null,
    silent: [],
    goingLive: false,
    easing: false,
    starting: false,
    limp: [],
    stalled: [],

    play() {
      // Nothing plays until the figure has arrived where it was being put.
      if (get().easing || get().playing) return
      // Playing hands the figure back to the timeline.
      usePoses.getState().setPosing(false)
      useJog.getState().stop()
      if (clock.now() >= duration()) get().seek(0)
      // Where a held pose or the Move slider left the figure away from the
      // timeline, it eases back first. Playing at once would send it there at
      // the channel's max speed, from a standing start.
      output?.note('play')
      if (output?.easeToShow()) {
        set({ starting: true, easing: true })
        return
      }
      startPlaying()
    },

    pause() {
      if (get().playing || get().starting) output?.note('pause')
      clock.pause()
      cancelAnimationFrame(frame)
      set({ playing: false, starting: false, positionMs: clock.now() })
    },

    toggle() {
      if (get().playing || get().starting) get().pause()
      else get().play()
    },

    stop() {
      get().pause()
      get().seek(0)
    },

    seek(ms) {
      const t = Math.min(Math.max(0, ms), duration())
      clock.seek(t)
      if (!get().playing) output?.note(`seek ${Math.round(t)}`)
      set({ positionMs: t })
    },

    setLoop(loop) {
      set({ loop })
    },

    setRate(rate) {
      clock.setRate(rate)
      set({ rate: clock.rate })
    },

    setZoom(zoom) {
      set({ zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)) })
    },

    setSnap(snap) {
      set({ snap })
    },

    async arm() {
      const bus = getBus()
      if (!bus || output || get().arming) return
      // The ramp in heads for where the show is now, so the show holds still for it.
      get().pause()
      set({ arming: true, outputError: null })
      const show = useShow.getState().show
      liveLog.begin(
        [
          `Show: ${show.name}`,
          ...show.channels.map(
            (c) =>
              `  ${c.name}: ${c.servo.protocol} servo ${c.servo.servoId} node ${c.servo.nodeId}, ${c.min}..${c.max}, ${c.maxSpeed || 'unlimited'} deg/s, trim ${c.trim}${c.invert ? ', inverted' : ''}${c.mute ? ', muted' : ''}${c.solo ? ', solo' : ''}`
          ),
          'seconds since going live, t=show time in ms, then what happened; positions in degrees at the servo',
        ].join('\n')
      )
      const next = new ServoOutput(
        bus,
        playbackShow,
        () => clock.now(),
        (error) => stopOutput(error instanceof Error ? error.message : String(error))
      )
      next.onLog = liveLog.add
      try {
        await next.arm()
      } catch (error) {
        next.disarm()
        liveLog.end()
        set({ arming: false, outputError: error instanceof Error ? error.message : String(error) })
        return
      }
      next.onLimpPosition = followHand
      next.onStall = () => syncStalled()
      {
        const pose = heldPose()
        if (pose) next.note(`holding pose ${pose.name}`)
      }
      // Paused, the figure is being put somewhere; playing, it follows the curve as drawn.
      next.rampJumps = () => !get().playing
      output = next
      set({ armed: true, arming: false, goingLive: next.ramping, easing: next.ramping, stats: next.stats, silent: next.silent })
      statsTimer = setInterval(() => {
        if (!output) return
        const silent = output.silent
        const arrived = get().starting && !output.ramping
        set({
          stats: output.stats,
          easing: output.ramping,
          // Going live ends with the first ramp; later ones are poses and the like.
          goingLive: get().goingLive && output.ramping,
          // A servo that answers late drops off the list.
          ...(silent.join('\n') !== get().silent.join('\n') ? { silent: [...silent] } : {}),
        })
        if (arrived) startPlaying()
      }, 250)
    },

    disarm() {
      // Limp servos are engaged where they are before the output lets go.
      void engageAll().then(() => stopOutput())
    },

    async goLimp(channelId) {
      if (!output || !heldPose()) return
      try {
        await output.goLimp(channelId)
      } catch (error) {
        set({ outputError: error instanceof Error ? error.message : String(error) })
      }
      syncLimp()
    },

    resume(channelId) {
      output?.release(channelId)
      syncStalled()
    },

    async engage(channelId) {
      if (!output) return
      try {
        await output.engage(channelId)
      } catch (error) {
        set({ outputError: error instanceof Error ? error.message : String(error) })
      }
      syncLimp()
    },
  }
})
