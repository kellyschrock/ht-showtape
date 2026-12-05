import { useEffect, useMemo, useState } from 'react'
import {
  bundleFolderName,
  DEFAULT_OPTIONS,
  INSTALL_DIR,
  NODE_VERSION,
  offlineRuntime,
  planBundle,
  platformOf,
  PLATFORMS,
  SERVICE,
  type InstallOptions,
} from '../install/bundle'
import { checkProduction } from '../show/production'
import { fileName, useProduction } from '../stores/production'
import { useShow } from '../stores/show'
import { Field } from './fields'

/**
 * Generate Installation: turns the open production into a folder to copy
 * to the figure's computer, with an install script that sets it playing at
 * every boot. Pick the platform, set it up, review what goes in, save.
 */

type Step = 'platform' | 'setup' | 'review' | 'done'
const STEPS: ReadonlyArray<{ id: Step; label: string }> = [
  { id: 'platform', label: 'Platform' },
  { id: 'setup', label: 'Setup' },
  { id: 'review', label: 'Review' },
  { id: 'done', label: 'Done' },
]

// The last choices, as a convenience for the next bundle; never needed.
const REMEMBER = 'motion-studio.install-options'

function remembered(): InstallOptions {
  try {
    const raw = JSON.parse(localStorage.getItem(REMEMBER) ?? 'null') as Partial<InstallOptions> | null
    const options = { ...DEFAULT_OPTIONS, ...(raw ?? {}) }
    return PLATFORMS.some((p) => p.id === options.platform && p.ready) ? options : DEFAULT_OPTIONS
  } catch {
    return DEFAULT_OPTIONS
  }
}

function remember(options: InstallOptions): void {
  try {
    localStorage.setItem(REMEMBER, JSON.stringify(options))
  } catch {
    // Private window or blocked storage: the wizard just starts from defaults.
  }
}

export function InstallWizard({ onClose }: { onClose(): void }) {
  const p = useProduction()
  const editor = { path: useShow((s) => s.path), dirty: useShow((s) => s.dirty), name: useShow((s) => s.show.name) }
  const [step, setStep] = useState<Step>('platform')
  const [options, setOptions] = useState<InstallOptions>(remembered)
  const [busy, setBusy] = useState<null | 'fetching' | 'saving'>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ folder: string; archive: string | null; files: number } | null>(null)
  const platform = platformOf(options.platform)
  const canOffline = offlineRuntime(options.platform) != null
  const offline = options.offline && canOffline

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const shows = useMemo(
    () =>
      p.entries.map((e) => {
        const loaded = p.shows[e.path]
        return { path: e.path, name: loaded?.show?.name || fileName(e.path), show: loaded?.show ?? null, error: loaded?.error ?? null, gapMs: e.gapMs }
      }),
    [p.entries, p.shows]
  )
  const check = useMemo(() => checkProduction(shows, { loop: p.production.loop, homeSpeed: p.production.homeSpeed }), [shows, p.production])
  const plan = useMemo(
    () =>
      planBundle({
        name: p.production.name,
        loop: p.production.loop,
        homeSpeed: p.production.homeSpeed,
        shows: shows.map(({ path, name, gapMs }) => ({ path, name, gapMs })),
        options,
        playerPath: '',
        nodeArchivePath: '',
        modulesArchivePath: '',
        appVersion: '',
        builtAt: new Date(),
      }),
    [p.production, shows, options]
  )
  const unsavedHere = editor.dirty && editor.path != null && p.entries.some((e) => e.path === editor.path)
  const folder = bundleFolderName(p.production.name)

  const set = (patch: Partial<InstallOptions>) => setOptions((o) => ({ ...o, ...patch }))

  const generate = async () => {
    const api = window.showtape
    if (!api) return
    setError(null)
    try {
      remember(options)
      if (offline) {
        setBusy('fetching')
        await api.install.prepare(options.platform)
      }
      setBusy('saving')
      const done = await api.install.generate({
        name: p.production.name,
        loop: p.production.loop,
        homeSpeed: p.production.homeSpeed,
        shows: shows.map(({ path, name, gapMs }) => ({ path, name, gapMs })),
        options,
      })
      if (done) {
        setResult(done)
        setStep('done')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))
    } finally {
      setBusy(null)
    }
  }

  const index = STEPS.findIndex((s) => s.id === step)

  return (
    <div className="st-modal" role="dialog" aria-modal="true" aria-labelledby="install-title">
      <div className="st-modal__card ht-card">
        <header className="ht-card__head">
          <h2 id="install-title" className="ht-card__title">
            Generate installation: {p.production.name || 'Untitled production'}
          </h2>
          <button type="button" className="ht-btn ht-btn--sm ht-btn--ghost" aria-label="Close" disabled={busy != null} onClick={onClose}>
            ✕
          </button>
        </header>

        <ol className="st-steps">
          {STEPS.map((s, i) => (
            <li key={s.id} className={`st-steps__item${i === index ? ' st-steps__item--on' : ''}${i < index ? ' st-steps__item--done' : ''}`}>
              <span className="st-steps__num">{i + 1}</span>
              {s.label}
            </li>
          ))}
        </ol>

        <div className="st-modal__body">
          {step === 'platform' ? (
            <>
              <p className="ht-hint">What will play the figure? The bundle checks it is installed on that kind of machine.</p>
              <div className="st-platforms" role="radiogroup" aria-label="Platform">
                {PLATFORMS.map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    role="radio"
                    aria-checked={options.platform === pl.id}
                    disabled={!pl.ready}
                    className={`st-platform${options.platform === pl.id ? ' st-platform--on' : ''}`}
                    onClick={() => set({ platform: pl.id, readOnly: pl.pi ? options.readOnly : false })}
                  >
                    <span className="st-platform__label">
                      {pl.label}
                      {pl.ready ? null : <span className="ht-tag">Planned</span>}
                    </span>
                    <span className="st-platform__hint">{pl.hint}</span>
                  </button>
                ))}
              </div>
            </>
          ) : step === 'setup' ? (
            <>
              <Field label="Run as" hint="The user on the target the player runs as. Blank: whoever runs install.sh with sudo, such as pi.">
                <input
                  className="ht-input"
                  value={options.user ?? ''}
                  placeholder="whoever runs sudo"
                  spellCheck={false}
                  onChange={(e) => set({ user: e.target.value.trim() || null })}
                />
              </Field>
              <Field
                label="Adapter"
                hint="The DPC-20's serial port on the target. Blank: the first port that looks like one, which suits a box with one adapter."
              >
                <input
                  className="ht-input"
                  value={options.port ?? ''}
                  placeholder="found by itself"
                  spellCheck={false}
                  onChange={(e) => set({ port: e.target.value.trim() || null })}
                />
              </Field>
              <Field label="At boot" hint="Play whenever the machine starts. Clear it to start it by hand with systemctl.">
                <span className="ht-row">
                  <input type="checkbox" checked={options.startAtBoot} onChange={(e) => set({ startAtBoot: e.target.checked })} />
                  <span>Play at every boot</span>
                </span>
              </Field>
              {canOffline ? (
                <Field
                  label="Internet"
                  hint={`Carries Node.js ${NODE_VERSION} and the serial port libraries built for the machine, about 60 MB, so it needs nothing installed. Clear it for a smaller bundle: the machine then needs Node.js 20 or later, and internet while installing.`}
                >
                  <span className="ht-row">
                    <input type="checkbox" checked={options.offline} onChange={(e) => set({ offline: e.target.checked })} />
                    <span>Needs no internet</span>
                  </span>
                </Field>
              ) : null}
              {platform.pi ? (
                <Field
                  label="Read-only"
                  hint="install.sh offers to make the Pi's system read-only, so pulling the power cannot corrupt the SD card. Later changes need it turned off first."
                >
                  <span className="ht-row">
                    <input type="checkbox" checked={options.readOnly} onChange={(e) => set({ readOnly: e.target.checked })} />
                    <span>Offer a read-only system</span>
                  </span>
                </Field>
              ) : null}
              <p className="ht-hint">
                It installs to <code>{INSTALL_DIR}</code> as the <code>{SERVICE}</code> service. Installing another production replaces this
                one.
              </p>
            </>
          ) : step === 'review' ? (
            <>
              {check.problems.map((m) => (
                <div key={m} className="ht-banner ht-banner--bad">
                  {m}
                </div>
              ))}
              {unsavedHere ? (
                <div className="ht-banner ht-banner--warn">
                  <span>{editor.name} has unsaved changes. The bundle takes the saved file.</span>
                  <span className="ht-spacer" />
                  <button type="button" className="ht-btn ht-btn--sm ht-btn--secondary" onClick={() => void useShow.getState().save()}>
                    Save it
                  </button>
                </div>
              ) : null}
              {check.warnings.map((m) => (
                <div key={m} className="ht-banner ht-banner--warn">
                  {m}
                </div>
              ))}
              <dl className="st-review">
                <dt>Platform</dt>
                <dd>{platform.label}</dd>
                <dt>Shows</dt>
                <dd>
                  {shows.length}, about {Math.round(check.totalMs / 1000)} s once through{p.production.loop ? ', looping' : ''}
                </dd>
                <dt>Runs as</dt>
                <dd>{options.user ?? 'whoever runs sudo'}</dd>
                <dt>Adapter</dt>
                <dd>{options.port ?? 'found by itself'}</dd>
                <dt>Installing</dt>
                <dd>{offline ? `needs no internet; Node.js ${NODE_VERSION} included` : 'needs Node.js 20 or later, and internet'}</dd>
                <dt>At boot</dt>
                <dd>
                  {options.startAtBoot ? 'plays' : 'started by hand'}
                  {platform.pi && options.readOnly ? ', offers read-only' : ''}
                </dd>
              </dl>
              <details className="st-review__files">
                <summary>{plan.length} files in {folder}</summary>
                <ul>
                  {plan.map((f) => (
                    <li key={f.path}>
                      <code>{f.path}</code>
                    </li>
                  ))}
                </ul>
              </details>
              <p className="ht-hint">
                {offline
                  ? `The first offline bundle downloads Node.js ${NODE_VERSION} for ${platform.label} from nodejs.org, so this computer needs to be online once; it is kept for the next. `
                  : 'The machine needs Node.js 20 or later, and internet once while installing, to fetch the serial port libraries. '}
                Set each servo&apos;s own limits first (Channel tab, Write to servo): they protect the figure whatever drives it.
              </p>
              {error ? <div className="ht-banner ht-banner--bad">{error}</div> : null}
            </>
          ) : result ? (
            <>
              <div className="ht-banner ht-banner--ok">
                Saved {result.files} files to {result.folder}
                {result.archive ? `, and ${fileName(result.archive)} beside it` : ''}.
              </div>
              <p className="ht-hint">Copy it to the machine and run the installer, for example:</p>
              <pre className="st-commands">
                {result.archive
                  ? `scp ${fileName(result.archive)} pi@raspberrypi.local:
ssh pi@raspberrypi.local
tar xzf ${fileName(result.archive)}
cd ${folder}
sudo bash install.sh`
                  : `# copy the ${folder} folder across, then on the machine:
cd ${folder}
sudo bash install.sh`}
              </pre>
              <p className="ht-hint">
                It asks before starting the figure. README.txt in the folder has the rest: logs, stopping, playing once, and uninstalling.
              </p>
            </>
          ) : null}
        </div>

        <footer className="st-modal__foot">
          {step === 'done' ? (
            <>
              <button type="button" className="ht-btn ht-btn--ghost" onClick={() => result && window.showtape?.install.show(result.archive ?? result.folder)}>
                Show in folder
              </button>
              <span className="ht-spacer" />
              <button type="button" className="ht-btn ht-btn--primary" onClick={onClose}>
                Close
              </button>
            </>
          ) : (
            <>
              <button type="button" className="ht-btn ht-btn--ghost" disabled={index === 0 || busy != null} onClick={() => setStep(STEPS[index - 1]!.id)}>
                Back
              </button>
              <span className="ht-spacer" />
              {step === 'review' ? (
                <button
                  type="button"
                  className="ht-btn ht-btn--primary"
                  disabled={busy != null || check.problems.length > 0}
                  title={check.problems.length > 0 ? 'Fix the problems above first' : 'Choose a folder and save the installation there'}
                  onClick={() => void generate()}
                >
                  {busy === 'fetching' ? `Getting Node.js ${NODE_VERSION}…` : busy === 'saving' ? 'Saving…' : 'Save installation…'}
                </button>
              ) : (
                <button type="button" className="ht-btn ht-btn--primary" disabled={!platform.ready} onClick={() => setStep(STEPS[index + 1]!.id)}>
                  Next
                </button>
              )}
            </>
          )}
        </footer>
      </div>
    </div>
  )
}
