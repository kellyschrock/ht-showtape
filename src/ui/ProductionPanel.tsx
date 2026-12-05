import { useEffect, useMemo, useState } from 'react'
import { checkProduction } from '../show/production'
import { formatSeconds } from '../show/timecode'
import { fileName, useProduction } from '../stores/production'
import { useShow } from '../stores/show'
import { openShowAt } from './fileActions'
import { Field, NumberField, Section } from './fields'
import { InstallWizard } from './InstallWizard'

/**
 * The Production tab: shows to play one after another on the figure, as
 * showtape-play plays them, and what the player will make of them.
 */
export function ProductionPanel() {
  const p = useProduction()
  const editorPath = useShow((s) => s.path)
  const editorName = useShow((s) => s.show.name)
  const [installing, setInstalling] = useState(false)

  // Shows may have been changed elsewhere since they were read.
  useEffect(() => {
    void useProduction.getState().refresh()
    const onFocus = () => void useProduction.getState().refresh()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  const listed = useMemo(
    () =>
      p.entries.map((e) => {
        const loaded = p.shows[e.path]
        return {
          name: loaded?.show?.name || fileName(e.path),
          show: loaded?.show ?? null,
          error: loaded ? loaded.error : 'Reading',
          gapMs: e.gapMs,
        }
      }),
    [p.entries, p.shows]
  )
  const check = useMemo(
    () => checkProduction(listed, { loop: p.production.loop, homeSpeed: p.production.homeSpeed }),
    [listed, p.production.loop, p.production.homeSpeed]
  )

  if (!window.showtape) {
    return <p className="ht-hint">Productions name show files on disk, so they need the desktop app.</p>
  }

  const newOne = async () => {
    if (await useProduction.getState().confirmDiscard()) useProduction.getState().newProduction()
  }
  const openOne = async () => {
    if (await useProduction.getState().confirmDiscard()) await useProduction.getState().open()
  }

  return (
    <>
      <Section
        title="Production"
        actions={
          <span className="ht-row">
            <button type="button" className="ht-btn ht-btn--sm ht-btn--ghost" title="Start a new production" onClick={() => void newOne()}>
              New
            </button>
            <button type="button" className="ht-btn ht-btn--sm ht-btn--ghost" title="Open a production file" onClick={() => void openOne()}>
              Open
            </button>
            <button
              type="button"
              className="ht-btn ht-btn--sm ht-btn--ghost"
              title="Save the production. Shift-click saves it under a new name."
              onClick={(e) => void p.save(e.shiftKey)}
            >
              Save
            </button>
          </span>
        }
      >
        <p className="ht-hint">
          Shows played one after another on the figure by showtape-play. Between shows the figure holds the last pose for the
          gap, then eases to the next show&apos;s first pose. Servos are matched by node and servo ID.
        </p>
        {p.error ? (
          <div className="ht-banner ht-banner--bad">
            <span>{p.error}</span>
            <span className="ht-spacer" />
            <button type="button" className="ht-btn ht-btn--sm ht-btn--ghost" onClick={p.clearError}>
              Dismiss
            </button>
          </div>
        ) : null}
        <Field label="Name">
          <span className="ht-row">
            <input
              className="ht-input"
              value={p.production.name}
              aria-label="Production name"
              title={p.path ?? 'Not saved yet'}
              onChange={(e) => p.setName(e.target.value)}
            />
            {p.dirty ? <span className="st-dirty" title="Unsaved changes" /> : null}
          </span>
        </Field>
        <Field label="Loop" hint="Start again from the first show after the last">
          <input type="checkbox" checked={p.production.loop} onChange={(e) => p.setLoop(e.target.checked)} />
        </Field>
        <Field
          label="Home speed"
          hint="The fastest the figure moves between shows, and to and from rest. Unchecked, each show's own go-live speed."
        >
          <span className="ht-row">
            <input
              type="checkbox"
              checked={p.production.homeSpeed != null}
              onChange={(e) => p.setHomeSpeed(e.target.checked ? 15 : null)}
            />
            <NumberField
              value={p.production.homeSpeed ?? 15}
              min={1}
              max={360}
              suffix="°/s"
              disabled={p.production.homeSpeed == null}
              onChange={(v) => p.setHomeSpeed(v)}
            />
          </span>
        </Field>
      </Section>

      <Section
        title="Shows"
        actions={
          <span className="ht-row">
            <button
              type="button"
              className="ht-btn ht-btn--sm ht-btn--ghost"
              disabled={editorPath == null}
              title={editorPath == null ? 'Save the show first' : `Add ${editorName}, the show open now`}
              onClick={() => editorPath && void p.addPath(editorPath)}
            >
              Add this show
            </button>
            <button type="button" className="ht-btn ht-btn--sm ht-btn--ghost" title="Choose show files to add" onClick={() => void p.addShows()}>
              Add shows…
            </button>
          </span>
        }
      >
        {p.entries.length === 0 ? <p className="ht-hint">No shows yet.</p> : null}
        <ol className="st-prodlist">
          {p.entries.map((e, i) => {
            const item = listed[i]!
            const open = e.path === editorPath
            return (
              <li key={`${e.path}:${i}`} className={`st-prodlist__item${open ? ' st-prodlist__item--open' : ''}`}>
                <div className="st-prodlist__head">
                  <span className="st-prodlist__num">{i + 1}</span>
                  <span className="st-prodlist__name" title={e.path}>
                    {item.name}
                  </span>
                  <span className="st-prodlist__meta">
                    {item.show ? `${formatSeconds(item.show.source.durationMs)} · ${item.show.channels.length} ch` : item.error}
                  </span>
                </div>
                <div className="st-prodlist__controls">
                  <label className="st-prodlist__gap" title="How long the figure holds this show's last pose before moving on">
                    <span className="ht-label">Gap</span>
                    <NumberField value={e.gapMs / 1000} min={0} max={3600} step={0.5} suffix="s" onChange={(v) => p.setGap(i, Math.round(v * 1000))} />
                  </label>
                  <span className="ht-spacer" />
                  <button
                    type="button"
                    className="ht-btn ht-btn--sm ht-btn--ghost"
                    disabled={open || !item.show}
                    title={open ? 'Open in the editor now' : 'Open this show in the editor'}
                    onClick={() => void openShowAt(e.path)}
                  >
                    Edit
                  </button>
                  <button type="button" className="ht-btn ht-btn--sm ht-btn--ghost" disabled={i === 0} title="Play earlier" aria-label="Move up" onClick={() => p.move(i, -1)}>
                    ↑
                  </button>
                  <button
                    type="button"
                    className="ht-btn ht-btn--sm ht-btn--ghost"
                    disabled={i === p.entries.length - 1}
                    title="Play later"
                    aria-label="Move down"
                    onClick={() => p.move(i, 1)}
                  >
                    ↓
                  </button>
                  <button type="button" className="ht-btn ht-btn--sm ht-btn--ghost" title="Take out of the production" aria-label="Remove" onClick={() => p.remove(i)}>
                    ✕
                  </button>
                </div>
              </li>
            )
          })}
        </ol>
      </Section>

      {p.entries.length > 0 ? (
        <Section title="Check">
          {check.problems.map((m) => (
            <div key={m} className="ht-banner ht-banner--bad">
              {m}
            </div>
          ))}
          {check.problems.length === 0 ? (
            <>
              <p className="ht-hint">
                {listed.length === 1 ? 'One show' : `${listed.length} shows`}, about {formatSeconds(check.totalMs)} once through
                {p.production.loop ? ', then round again' : ''}.
              </p>
              {check.moves.length > 0 ? (
                <ul className="st-prodmoves">
                  {check.moves.map((m) => (
                    <li key={`${m.from}-${m.to}`} title="The biggest move between the end of one show and the start of the next, eased at the home speed">
                      <span>
                        {m.from + 1} → {m.to + 1}
                      </span>
                      <span>{m.degrees < 0.5 ? 'already in place' : `${m.degrees.toFixed(0)}° (${m.channel})`}</span>
                      <span>{m.ms < 50 ? '' : `${(m.ms / 1000).toFixed(1)} s`}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {check.warnings.map((m) => (
                <div key={m} className="ht-banner ht-banner--warn">
                  {m}
                </div>
              ))}
              <button
                type="button"
                className="ht-btn ht-btn--secondary st-prodinstall"
                title="Make a folder to copy to the figure's computer, with an installer that plays this production at every boot"
                onClick={() => setInstalling(true)}
              >
                Generate installation…
              </button>
              <p className="ht-hint">
                Or by hand: <code>showtape-play {p.path ? fileName(p.path) : 'production.production'}</code>, with the shows beside
                it as listed. Add <code>--once</code> to try it through once.
              </p>
            </>
          ) : null}
        </Section>
      ) : null}
      {installing ? <InstallWizard onClose={() => setInstalling(false)} /> : null}
    </>
  )
}
