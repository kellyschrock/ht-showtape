import { useEffect, useState } from 'react'
import { useConnection } from '@ht/stores/connection'
import { servoKey } from '@ht/stores/servos'
import { channelTarget } from '../playback/output'
import type { Channel } from '../show/model'
import { jogRange } from '../show/jog'
import { roundDegrees, sampleChannel } from '../show/sample'
import { compareLimits, fromServo, servoDegreeRange, type DegreeRange, type ServoRange } from '../show/servoLimits'
import { useJog } from '../stores/jog'
import { useServoLimits } from '../stores/servoLimits'
import { useShow } from '../stores/show'
import { commandedDegrees, playbackShow, showTime, useTransport } from '../stores/transport'
import { Field, Section } from './fields'

const deg = (v: number) => `${v.toFixed(1)}°`

/** How often the servo's actual position is read while it is being moved. */
const ACTUAL_READ_MS = 250
/** Actual this far from the slider, once the output has caught up, means something is in the way. */
const STALL_DEGREES = 1.5
/** Reads in a row at the same place before the servo counts as stopped. */
const STILL_READS = 3
const span = (r: DegreeRange) => `${deg(r.min)} to ${deg(r.max)}`

/**
 * The limits stored in the channel's servo, against the channel's own, with
 * a way to copy either one onto the other and to set a limit from where
 * the servo is.
 */
export function ServoLimitsSection({ channel }: { channel: Channel }) {
  const ready = useConnection((s) => s.state === 'ready')
  const show = useShow((s) => s.show)
  const armed = useTransport((s) => s.armed)
  const limits = useServoLimits()
  const [note, setNote] = useState<string | null>(null)

  const target = channelTarget(show, channel)
  const key = servoKey(target)

  useEffect(() => {
    setNote(null)
    if (!ready) useServoLimits.getState().forget()
    else if (useServoLimits.getState().key !== key) void useServoLimits.getState().read(target)
    // target is rebuilt every render; key is what identifies it.
  }, [ready, key])

  const ours = limits.key === key
  const range = ours ? limits.range : null
  const busy = ours ? limits.busy : null
  const check = range ? compareLimits(channel, range) : null
  const update = useShow.getState().updateChannel

  async function setHere(end: 'min' | 'max') {
    setNote(null)
    const v = await useServoLimits.getState().readHere(channel, target)
    if (v == null) return
    const at = roundDegrees(v)
    if (end === 'min' && at >= channel.max) return setNote(`The servo is at ${deg(at)}, not below the maximum.`)
    if (end === 'max' && at <= channel.min) return setNote(`The servo is at ${deg(at)}, not above the minimum.`)
    update(channel.id, end === 'min' ? { min: at } : { max: at })
    setNote(`${end === 'min' ? 'Minimum' : 'Maximum'} set to ${deg(at)}, where the servo is now.`)
  }

  return (
    <Section
      title="Servo limits"
      actions={
        <button
          type="button"
          className="ht-btn ht-btn--sm ht-btn--ghost"
          disabled={!ready || busy != null}
          title="Read the limits stored in the servo again"
          onClick={() => void useServoLimits.getState().read(target)}
        >
          Read
        </button>
      }
    >
      {!ready ? (
        <p className="ht-hint">Connect an adapter to see the limits stored in this servo.</p>
      ) : busy === 'reading' ? (
        <p className="ht-hint">Reading the servo</p>
      ) : busy === 'writing' ? (
        <p className="ht-hint">{limits.progress || 'Writing'}</p>
      ) : range ? (
        <>
          <Field label="In the servo" hint="POSITION/MIN and MAX. The servo stops at these whatever drives it, the config tool and the player included.">
            <span>{check?.kind === 'unset' ? 'None' : span(servoDegreeRange(range))}</span>
          </Field>
          {check && check.kind !== 'unset' && (channel.trim !== 0 || channel.invert) ? (
            <Field label="On this channel" hint="The servo's limits with this channel's trim and invert undone">
              <span>{span(check.kind === 'match' ? channel : check.allowed)}</span>
            </Field>
          ) : null}
          <LimitCheckText check={check!} />
        </>
      ) : null}

      {ours && limits.error ? <p className="ht-hint ht-hint--error">{limits.error}</p> : null}
      {ours && limits.outcome ? <div className={`ht-banner ht-banner--${limits.outcome.tone}`}>{limits.outcome.text}</div> : null}

      {ready ? (
        <div className="ht-row">
          <button
            type="button"
            className="ht-btn ht-btn--sm ht-btn--secondary"
            disabled={busy != null || check == null || check.kind === 'unset' || check.kind === 'match'}
            title="Make the channel's minimum and maximum the servo's. Keys outside them are pulled in. Ctrl+Z undoes it."
            onClick={() => {
              if (check && (check.kind === 'clipped' || check.kind === 'wider')) update(channel.id, { min: check.allowed.min, max: check.allowed.max })
            }}
          >
            Use servo's limits
          </button>
          <button
            type="button"
            className="ht-btn ht-btn--sm ht-btn--secondary"
            disabled={busy != null || armed || check?.kind === 'match'}
            title={
              armed
                ? 'Turn the output off first. Writing saves the limits and resets the servo.'
                : "Store the channel's minimum and maximum in the servo, with its trim and invert applied. The servo saves them and resets."
            }
            onClick={() => void useServoLimits.getState().write(channel, target)}
          >
            Write to servo
          </button>
        </div>
      ) : null}

      <JogControls channel={channel} servo={range} />

      {ready ? (
        <>
          <div className="ht-row">
            <button
              type="button"
              className="ht-btn ht-btn--sm ht-btn--ghost"
              disabled={busy != null}
              title="Make the channel's minimum where the servo is now"
              onClick={() => void setHere('min')}
            >
              Set min here
            </button>
            <button
              type="button"
              className="ht-btn ht-btn--sm ht-btn--ghost"
              disabled={busy != null}
              title="Make the channel's maximum where the servo is now"
              onClick={() => void setHere('max')}
            >
              Set max here
            </button>
          </div>
          <p className="ht-hint">
            {note ?? 'Move the servo to an end stop with the slider, then set the limit there.'}
          </p>
        </>
      ) : null}
    </Section>
  )
}

function LimitCheckText({ check }: { check: NonNullable<ReturnType<typeof compareLimits>> }) {
  switch (check.kind) {
    case 'unset':
      return <p className="ht-hint ht-hint--error">No limits are stored in this servo. Only the channel's protect the mechanism, and only while this app drives it.</p>
    case 'match':
      return <p className="ht-hint">Matches the channel's limits.</p>
    case 'clipped':
      return (
        <p className="ht-hint ht-hint--error">
          The servo stops at {span(check.allowed)} on this channel, inside the channel's limits. Past that, the figure stops short of what the timeline shows.
        </p>
      )
    case 'wider':
      return (
        <p className="ht-hint">
          The servo allows {span(check.allowed)} on this channel, more than the channel does. The channel's limits only hold while this app drives the servo.
        </p>
      )
  }
}

/**
 * A slider that takes the channel off the timeline and moves its servo,
 * past the channel's limits but inside the servo's, slowly. See show/jog.
 */
function JogControls({ channel, servo }: { channel: Channel; servo: ServoRange | null }) {
  const jog = useJog((s) => (s.jog?.channelId === channel.id ? s.jog : null))
  const armed = useTransport((s) => s.armed)
  const ready = useConnection((s) => s.state === 'ready')
  const [actual, setActual] = useState<number | null>(null)
  /** Consecutive reads that found the servo where the one before did. */
  const [still, setStill] = useState(0)
  const [commanded, setCommanded] = useState<number | null>(null)
  const range = jogRange(channel, servo)
  const live = armed && ready

  // The slider lets go when the channel does: another channel selected,
  // another tab, or the panel closed.
  useEffect(() => () => useJog.getState().stop(), [channel.id])

  // A range read after the jog began, the servo's limits arriving or
  // changing, applies to it.
  useEffect(() => {
    const j = useJog.getState().jog
    if (j?.channelId === channel.id && (j.range.min !== range.min || j.range.max !== range.max)) {
      useJog.getState().start(channel.id, j.value, range)
    }
  }, [channel.id, range.min, range.max])

  // While moving it live, where the servo really is, and where it was told to go.
  const jogging = jog != null
  useEffect(() => {
    setActual(null)
    setStill(0)
    setCommanded(null)
    if (!jogging || !live) return
    const target = channelTarget(useShow.getState().show, channel)
    let stopped = false
    let reading = false
    let last: number | null = null
    let stillReads = 0
    const timer = setInterval(() => {
      const c = commandedDegrees(channel.id)
      setCommanded(c == null ? null : fromServo(channel, c))
      if (reading) return
      reading = true
      void useServoLimits
        .getState()
        .readHere(channel, target)
        .then((v) => {
          if (stopped) return
          stillReads = v != null && last != null && Math.abs(v - last) < 0.1 ? stillReads + 1 : 0
          last = v
          setActual(v)
          setStill(stillReads)
        })
        .finally(() => {
          reading = false
        })
    }, ACTUAL_READ_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
    // channel is read fresh by the effect when what addresses or converts it changes.
  }, [jogging, live, channel.id, channel.trim, channel.invert, channel.servo.servoId, channel.servo.nodeId, channel.servo.protocol])

  /** Where the channel is now, to start the slider from without a jump. */
  function here(): number {
    const c = commandedDegrees(channel.id)
    if (c != null) return fromServo(channel, c)
    const shown = playbackShow().channels.find((x) => x.id === channel.id)
    return shown ? sampleChannel(shown, showTime()) : channel.rest
  }

  function move(v: number) {
    if (useTransport.getState().playing) useTransport.getState().pause()
    if (jog) useJog.getState().set(v)
    else useJog.getState().start(channel.id, v, range)
  }

  function nudge(by: number) {
    move(roundDegrees((jog ? jog.value : here()) + by))
  }

  const value = jog?.value ?? roundDegrees(Math.min(range.max, Math.max(range.min, here())))
  const caughtUp = commanded != null && jog != null && Math.abs(commanded - jog.value) < 0.2
  // Short of the slider is only a stop once the servo has stopped moving:
  // on the way there it trails what it was told.
  const stalled = caughtUp && still >= STILL_READS && actual != null && Math.abs(actual - jog.value) > STALL_DEGREES

  return (
    <>
      <Field label="Move" hint="Takes this channel off the timeline and moves its servo, up to the servo's own limits, at no more than 30°/s">
        <input
          className="ht-range st-grow"
          type="range"
          aria-label="Move the servo"
          min={range.min}
          max={range.max}
          step={0.1}
          value={value}
          onChange={(e) => move(Number(e.target.value))}
        />
      </Field>
      <div className="ht-row">
        {[-1, -0.1, 0.1, 1].map((by) => (
          <button
            key={by}
            type="button"
            className="ht-btn ht-btn--sm ht-btn--ghost"
            title={`Move ${by > 0 ? 'up' : 'down'} ${Math.abs(by)}°`}
            onClick={() => nudge(by)}
          >
            {by > 0 ? '+' : '−'}
            {Math.abs(by)}°
          </button>
        ))}
        <span className="ht-hint">{jog ? deg(jog.value) : ''}</span>
        <span className="ht-spacer" />
        {jog ? (
          <button
            type="button"
            className="ht-btn ht-btn--sm ht-btn--secondary"
            title="Let the channel follow the timeline again"
            onClick={() => useJog.getState().stop()}
          >
            Back to timeline
          </button>
        ) : null}
      </div>
      {jog ? (
        live ? (
          <p className={`ht-hint${stalled ? ' ht-hint--error' : ''}`}>
            {actual == null ? 'Reading the servo' : `Servo at ${deg(actual)}.`}
            {stalled ? ` It is ${deg(Math.abs(actual - jog.value))} short of the slider, so something may be stopping it.` : ''}
          </p>
        ) : (
          <p className="ht-hint">Servos are off, so only the Monitor follows the slider. Turn the servos live to move the servo.</p>
        )
      ) : null}
    </>
  )
}
