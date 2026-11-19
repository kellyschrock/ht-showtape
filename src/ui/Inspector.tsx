import { PROTOCOLS, SPEEDS, protocolLabel, type Protocol } from '@ht/protocol'
import { MAX_APPROACH_SPEED, SOURCES, type Channel, type ChannelProtocol, type Ease, type FrameRate } from '../show/model'
import { segmentSpeed, tooFastSegments } from '../show/sample'
import { formatSeconds, parseSeconds } from '../show/timecode'
import { EASES, useSelectedChannel, useShow } from '../stores/show'
import { usePoses } from '../stores/poses'
import { useTransport } from '../stores/transport'
import { Field, NumberField, Section } from './fields'
import { ChannelName } from './ChannelName'
import { MonitorPanel } from './MonitorPanel'
import { PosesPanel } from './PosesPanel'
import { ProductionPanel } from './ProductionPanel'
import { ServosPanel } from './ServosPanel'
import { ServoLimitsSection } from './ServoLimits'

export type InspectorTab = 'selection' | 'poses' | 'show' | 'production' | 'servos' | 'monitor'

const TABS: ReadonlyArray<{ id: InspectorTab; label: string; hint: string }> = [
  { id: 'selection', label: 'Channel', hint: 'The selected channel, key or cue' },
  { id: 'poses', label: 'Poses', hint: 'Named positions for the figure, to place on the timeline' },
  { id: 'show', label: 'Show', hint: 'Length, frame rate, tempo, and the bus settings for the whole show' },
  { id: 'production', label: 'Production', hint: 'Shows to play one after another on the figure, with showtape-play' },
  { id: 'servos', label: 'Servos', hint: 'Connect the adapter and find servos' },
  { id: 'monitor', label: 'Monitor', hint: 'A simulated servo per channel, to watch without hardware' },
]

export function Inspector({ tab, onTab }: { tab: InspectorTab; onTab(tab: InspectorTab): void }) {
  const error = useShow((s) => s.error)
  const cueSelected = useShow((s) => s.selection.cueId != null)
  return (
    <aside className="st-inspector">
      <nav className="st-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`st-tab${tab === t.id ? ' st-tab--on' : ''}`}
            title={t.hint}
            onClick={() => onTab(t.id)}
          >
            {t.id === 'selection' && cueSelected ? 'Cue' : t.label}
          </button>
        ))}
      </nav>
      <div className="st-inspector__body">
        {error ? (
          <div className="ht-banner ht-banner--bad">
            <span>{error}</span>
            <span className="ht-spacer" />
            <button type="button" className="ht-btn ht-btn--sm ht-btn--ghost" onClick={() => useShow.getState().clearError()}>
              Dismiss
            </button>
          </div>
        ) : null}
        {tab === 'selection' ? (
          <SelectionPanel onTab={onTab} />
        ) : tab === 'poses' ? (
          <PosesPanel />
        ) : tab === 'show' ? (
          <ShowPanel />
        ) : tab === 'production' ? (
          <ProductionPanel />
        ) : tab === 'servos' ? (
          <ServosPanel />
        ) : (
          <MonitorPanel />
        )}
      </div>
    </aside>
  )
}

// ---------------------------------------------------------------------------
// Channel and keys
// ---------------------------------------------------------------------------

function SelectionPanel({ onTab }: { onTab(tab: InspectorTab): void }) {
  const channel = useSelectedChannel()
  const cueId = useShow((s) => s.selection.cueId)
  if (cueId) return <CueSection cueId={cueId} onTab={onTab} />
  if (!channel) return <p className="ht-hint">Select a channel on the timeline.</p>
  return (
    <>
      <KeysSection channel={channel} />
      <ChannelSection channel={channel} />
    </>
  )
}

function KeysSection({ channel }: { channel: Channel }) {
  const keyIds = useShow((s) => s.selection.keyIds)
  const updateKeys = useShow((s) => s.updateKeys)
  const keys = channel.keys.filter((k) => keyIds.includes(k.id))
  const one = keys.length === 1 ? keys[0]! : null

  return (
    <Section
      title={keys.length > 1 ? `${keys.length} keys` : 'Key'}
      actions={
        <button
          type="button"
          className="ht-btn ht-btn--sm ht-btn--ghost"
          title="Add a key at the playhead (K)"
          onClick={() => useShow.getState().addKey(channel.id, useTransport.getState().positionMs)}
        >
          Add at playhead
        </button>
      }
    >
      {keys.length === 0 ? (
        <p className="ht-hint">
          No key selected. {channel.keys.length} key{channel.keys.length === 1 ? '' : 's'} on this channel.
        </p>
      ) : (
        <>
          {one ? (
            <>
              <Field label="Time" hint="When this key happens, from the start of the show">
                <TimeInput ms={one.t} onChange={(t) => updateKeys(channel.id, [one.id], { t })} />
              </Field>
              <Field label="Position" hint="Where the servo is at this key, within the channel's minimum and maximum">
                <NumberField
                  value={one.v}
                  min={channel.min}
                  max={channel.max}
                  step={0.5}
                  suffix="°"
                  onChange={(v) => updateKeys(channel.id, [one.id], { v })}
                />
              </Field>
              <KeySpeed channel={channel} keyId={one.id} />
            </>
          ) : null}
          <Field label="Into next" hint="How the curve leaves this key toward the next one">
            <select
              className="ht-select"
              value={keys.every((k) => k.ease === keys[0]!.ease) ? keys[0]!.ease : ''}
              onChange={(e) => updateKeys(channel.id, keyIds, { ease: e.target.value as Channel['keys'][number]['ease'] })}
            >
              {keys.some((k) => k.ease !== keys[0]!.ease) ? <option value="">Mixed</option> : null}
              {EASES.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.label}
                </option>
              ))}
            </select>
          </Field>
          <div className="ht-row">
            <button
              type="button"
              className="ht-btn ht-btn--sm ht-btn--danger"
              title="Delete"
              onClick={() => useShow.getState().deleteSelectedKeys()}
            >
              Delete {keys.length > 1 ? `${keys.length} keys` : 'key'}
            </button>
          </div>
        </>
      )}
    </Section>
  )
}

// ---------------------------------------------------------------------------
// Cue
// ---------------------------------------------------------------------------

function CueSection({ cueId, onTab }: { cueId: string; onTab(tab: InspectorTab): void }) {
  const cue = useShow((s) => s.show.cues.find((c) => c.id === cueId))
  const copies = useShow((s) => s.show.poses)
  const library = usePoses((s) => s.poses)
  const update = useShow((s) => s.updateCue)
  if (!cue) return null
  // The library, plus the show's own copy of a pose the library has lost.
  const choices = [...library, ...copies.filter((p) => !library.some((l) => l.id === p.id))]
  const known = choices.some((p) => p.id === cue.poseId)

  return (
    <Section title="Cue">
      <Field label="Pose" hint="The pose this cue puts the figure in">
        <select className="ht-select" value={cue.poseId} onChange={(e) => update(cue.id, { poseId: e.target.value })}>
          {known ? null : <option value={cue.poseId}>Missing pose</option>}
          {choices.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name || 'Untitled pose'}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Time" hint="When the figure arrives in the pose">
        <TimeInput ms={cue.t} onChange={(t) => update(cue.id, { t })} />
      </Field>
      <Field label="Hold" hint="How long the figure stays in the pose before moving on toward the next key">
        <NumberField value={cue.holdMs / 1000} min={0} step={0.1} suffix="s" onChange={(v) => update(cue.id, { holdMs: v * 1000 }, 'hold')} />
      </Field>
      <Field label="Into next" hint="How the curve leaves the pose toward the next key">
        <select className="ht-select" value={cue.ease} onChange={(e) => update(cue.id, { ease: e.target.value as Ease })}>
          {EASES.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label}
            </option>
          ))}
        </select>
      </Field>
      <p className="ht-hint">The figure moves into the pose from wherever the keys before it leave each servo.</p>
      <div className="ht-row">
        <button
          type="button"
          className="ht-btn ht-btn--sm ht-btn--secondary"
          disabled={!library.some((p) => p.id === cue.poseId)}
          title="Open this pose on the Poses tab. Changing it changes every cue that uses it."
          onClick={() => {
            usePoses.getState().edit(cue.poseId)
            onTab('poses')
          }}
        >
          Edit pose
        </button>
        <span className="ht-spacer" />
        <button
          type="button"
          className="ht-btn ht-btn--sm ht-btn--danger"
          title="Delete. The pose stays in the library."
          onClick={() => useShow.getState().removeCues([cue.id])}
        >
          Delete cue
        </button>
      </div>
    </Section>
  )
}

function speedText(speed: number): string {
  return Number.isFinite(speed) ? `${Math.round(speed)}°/s` : 'instant'
}

/** How fast the curve moves into and out of a key, against the channel's limit. */
function KeySpeed({ channel, keyId }: { channel: Channel; keyId: string }) {
  const i = channel.keys.findIndex((k) => k.id === keyId)
  const prev = channel.keys[i - 1]
  const key = channel.keys[i]!
  const next = channel.keys[i + 1]
  const into = prev ? segmentSpeed(prev, key) : null
  const out = next ? segmentSpeed(key, next) : null
  if (into == null && out == null) return null
  const limit = channel.maxSpeed
  const over = (s: number | null) => s != null && limit > 0 && s > limit
  return (
    <Field label="Speed" hint="The fastest the curve moves on each side of this key. Above the channel's max speed, the servo lags the curve.">
      <span className="st-speeds">
        {into != null ? <span className={over(into) ? 'st-speed--over' : ''}>in {speedText(into)}</span> : null}
        {out != null ? <span className={over(out) ? 'st-speed--over' : ''}>out {speedText(out)}</span> : null}
        {over(into) || over(out) ? <span className="st-speed--over">limit {limit}°/s</span> : null}
      </span>
    </Field>
  )
}

function TimeInput({ ms, onChange }: { ms: number; onChange(ms: number): void }) {
  return (
    <input
      key={ms}
      className="ht-input st-time"
      defaultValue={formatSeconds(ms)}
      title="M:SS.mmm or seconds"
      onBlur={(e) => {
        const t = parseSeconds(e.target.value)
        if (t == null) e.target.value = formatSeconds(ms)
        else if (t !== ms) onChange(t)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
    />
  )
}

function ChannelSection({ channel }: { channel: Channel }) {
  const busProtocol = useShow((s) => s.show.bus.protocol)
  const update = useShow((s) => s.updateChannel)
  const set = (patch: Partial<Channel>, field: string) => update(channel.id, patch, field)
  const protocol = channel.servo.protocol === 'default' ? busProtocol : channel.servo.protocol

  return (
    <>
      <Section title="Channel">
        <Field label="Name" hint="Poses find this servo by name, so keep a joint's name the same in every show. Renaming it here carries its positions in every pose to the new name.">
          <ChannelName channel={channel} className="ht-input st-wide" />
        </Field>
        <Field label="Colour" hint="The colour of this channel's lane and curve">
          <input type="color" className="st-color" value={channel.color} onChange={(e) => set({ color: e.target.value }, 'color')} />
        </Field>
      </Section>

      <Section title="Servo">
        <Field label="Protocol" hint="Each channel can use its own protocol, or follow the show's default on the Show tab">
          <select
            className="ht-select"
            value={channel.servo.protocol}
            onChange={(e) => set({ servo: { ...channel.servo, protocol: e.target.value as ChannelProtocol } }, 'protocol')}
          >
            <option value="default">Show default ({protocolLabel(busProtocol)})</option>
            {PROTOCOLS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Servo ID" hint="The ID the servo answers to, as a scan shows it">
          <NumberField
            value={channel.servo.servoId}
            min={0}
            max={protocol === 'dronecan' ? 127 : 255}
            onChange={(v) => set({ servo: { ...channel.servo, servoId: Math.round(v) } }, 'servoId')}
          />
        </Field>
        <Field label="Node ID" hint={protocol === 'dronecan' ? 'DroneCAN addresses by servo ID only' : 'The CAN identifier the servo listens on'}>
          <NumberField
            value={channel.servo.nodeId}
            min={0}
            max={protocol === 'can20b' ? 0x1fffffff : 0x7ff}
            disabled={protocol === 'dronecan'}
            onChange={(v) => set({ servo: { ...channel.servo, nodeId: Math.round(v) } }, 'nodeId')}
          />
        </Field>
      </Section>

      <Section title="Limits">
        <Field label="Minimum" hint="The output never goes below this, whatever the keys say">
          <NumberField value={channel.min} min={-180} max={180} suffix="°" onChange={(v) => set({ min: v }, 'min')} />
        </Field>
        <Field label="Maximum" hint="The output never goes above this, whatever the keys say">
          <NumberField value={channel.max} min={-180} max={180} suffix="°" onChange={(v) => set({ max: v }, 'max')} />
        </Field>
        <Field label="Rest" hint="Where the servo sits when the channel has no keys">
          <NumberField value={channel.rest} min={channel.min} max={channel.max} suffix="°" onChange={(v) => set({ rest: v }, 'rest')} />
        </Field>
        <Field label="Max speed" hint="The output never moves faster than this, whatever the keys say. 0 is unlimited.">
          <NumberField value={channel.maxSpeed} min={0} max={2000} step={10} suffix="°/s" onChange={(v) => set({ maxSpeed: v }, 'maxSpeed')} />
        </Field>
        <SpeedSummary channel={channel} />
        <Field label="Trim" hint="Added at the servo, after the limits, to centre a mechanism without moving every key">
          <NumberField value={channel.trim} min={-90} max={90} step={0.5} suffix="°" onChange={(v) => set({ trim: v }, 'trim')} />
        </Field>
        <Field label="Invert" hint="Reverse the direction, for a servo mounted the other way round">
          <input type="checkbox" checked={channel.invert} onChange={(e) => set({ invert: e.target.checked }, 'invert')} />
        </Field>
      </Section>

      <ServoLimitsSection channel={channel} />

      <div className="ht-row">
        <button
          type="button"
          className="ht-btn ht-btn--sm ht-btn--secondary"
          title="Ctrl+D. The copy goes on the next free servo ID."
          onClick={() => useShow.getState().duplicateChannel(channel.id)}
        >
          Duplicate channel
        </button>
        <button
          type="button"
          className="ht-btn ht-btn--sm ht-btn--danger"
          title="Delete this channel and its keys. Ctrl+Z undoes it."
          onClick={() => useShow.getState().removeChannel(channel.id)}
        >
          Delete channel
        </button>
      </div>
    </>
  )
}

/** Which moves the speed limit slows, and what limit would let them all through. */
function SpeedSummary({ channel }: { channel: Channel }) {
  const fast = [...tooFastSegments(channel).values()]
  if (fast.length === 0) return null
  const worst = Math.max(...fast)
  return (
    <p className="ht-hint ht-hint--error">
      {fast.length === 1 ? '1 move is' : `${fast.length} moves are`} faster than this, so the servo lags the curve
      there (marked in red).{' '}
      {Number.isFinite(worst) ? `Following every key exactly needs ${Math.ceil(worst / 10) * 10}°/s.` : 'Two keys share a time with different values.'}
    </p>
  )
}

// ---------------------------------------------------------------------------
// Show
// ---------------------------------------------------------------------------

function ShowPanel() {
  const show = useShow((s) => s.show)
  const edit = useShow((s) => s.edit)
  const armed = useTransport((s) => s.armed)
  const source = SOURCES.find((s) => s.kind === show.source.kind)!

  return (
    <>
      <Section title="Source">
        <p className="ht-hint">{source.hint}</p>
        <Field label="Length" hint="How long the show runs">
          <TimeInput
            ms={show.source.durationMs}
            onChange={(t) => edit((s) => ({ ...s, source: { ...s.source, durationMs: Math.max(1000, t) } }))}
          />
        </Field>
        <Field label="Frame rate" hint="For the timecode readout, and snapping when there is no tempo">
          <select
            className="ht-select"
            value={show.source.fps}
            onChange={(e) => edit((s) => ({ ...s, source: { ...s.source, fps: Number(e.target.value) as FrameRate } }))}
          >
            {[24, 25, 30].map((f) => (
              <option key={f} value={f}>
                {f} fps
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tempo" hint="Optional. With a tempo the ruler counts bars and beats and keys snap to sixteenths.">
          <span className="ht-row">
            <input
              type="checkbox"
              checked={show.source.bpm != null}
              onChange={(e) => edit((s) => ({ ...s, source: { ...s.source, bpm: e.target.checked ? 120 : null } }))}
            />
            <NumberField
              value={show.source.bpm ?? 120}
              min={20}
              max={300}
              disabled={show.source.bpm == null}
              suffix="BPM"
              onChange={(v) => edit((s) => ({ ...s, source: { ...s.source, bpm: v } }), 'bpm')}
            />
          </span>
        </Field>
      </Section>

      <Section title="Bus">
        <Field label="Default protocol" hint="Used by every channel left on Show default">
          <select
            className="ht-select"
            value={show.bus.protocol}
            onChange={(e) => edit((s) => ({ ...s, bus: { ...s.bus, protocol: e.target.value as Protocol } }))}
          >
            {PROTOCOLS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Bitrate" hint="One adapter runs one bitrate, so every servo in a show shares it">
          <select
            className="ht-select"
            value={show.bus.speedCode}
            onChange={(e) => edit((s) => ({ ...s, bus: { ...s.bus, speedCode: Number(e.target.value) } }))}
          >
            {SPEEDS.map((s) => (
              <option key={s.code} value={s.code}>
                {s.kbps} kbps
              </option>
            ))}
          </select>
        </Field>
        <Field label="Output rate" hint="How often positions are sent while live. Takes effect the next time servos go live.">
          <NumberField value={show.outputHz} min={1} max={200} suffix="Hz" onChange={(v) => edit((s) => ({ ...s, outputHz: Math.round(v) }), 'hz')} />
        </Field>
        {armed ? <p className="ht-hint">Output rate changes apply the next time servos go live.</p> : null}
        <Field label="Go-live speed" hint="Going live, each servo eases from wherever it is to where the show has it, no faster than this, and all arrive together. Keep it slow for a large figure. The player homes at this speed too.">
          <NumberField
            value={show.approachSpeed}
            min={1}
            max={MAX_APPROACH_SPEED}
            suffix="°/s"
            onChange={(v) => edit((s) => ({ ...s, approachSpeed: v }), 'approachSpeed')}
          />
        </Field>
      </Section>
    </>
  )
}
