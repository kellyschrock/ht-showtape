import { useEffect, useState } from 'react'
import { useConnection } from '@ht/stores/connection'
import { servoKey } from '@ht/stores/servos'
import { channelTarget } from '../playback/output'
import type { Channel } from '../show/model'
import { roundDegrees } from '../show/sample'
import { compareLimits, servoDegreeRange, type DegreeRange } from '../show/servoLimits'
import { useServoLimits } from '../stores/servoLimits'
import { useShow } from '../stores/show'
import { useTransport } from '../stores/transport'
import { Field, Section } from './fields'

const deg = (v: number) => `${v.toFixed(1)}°`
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
            {note ?? 'To find an end stop, hold a pose on the Poses tab, make this servo limp, and move it there by hand.'}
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
