import { useEffect } from 'react'
import { BRAND } from '@ht/brand'
import { useConnection } from '@ht/stores/connection'
import { SOURCES } from '../show/model'
import { useShow } from '../stores/show'
import { newFile, openFile } from './fileActions'

const LINK_WORDS = {
  closed: ['Not connected', ''],
  opening: ['Connecting', 'warn'],
  ready: ['Adapter ready', 'ok'],
  open: ['No adapter', 'bad'],
  error: ['Port error', 'bad'],
} as const

export function TopBar({ onOpenServos }: { onOpenServos(): void }) {
  const name = useShow((s) => s.show.name)
  const source = useShow((s) => s.show.source.kind)
  const dirty = useShow((s) => s.dirty)
  const path = useShow((s) => s.path)
  const edit = useShow((s) => s.edit)
  const linkState = useConnection((s) => s.state)
  const refreshPorts = useConnection((s) => s.refreshPorts)

  useEffect(() => {
    void refreshPorts()
    // Nothing reports an adapter being plugged in, so look again whenever
    // the window comes back, which is usually right after one was.
    const onFocus = () => {
      if (useConnection.getState().openedPort == null) void refreshPorts()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refreshPorts])

  useEffect(() => {
    document.title = `${dirty ? '• ' : ''}${name} — Motion Studio`
  }, [name, dirty])

  const [word, tone] = LINK_WORDS[linkState]

  return (
    <header className="ht-appbar st-appbar">
      <div className="ht-appbar__band">
        <img className="ht-appbar__logo" src={BRAND.iconPath} alt="" />
        <span className="ht-appbar__title">Motion Studio</span>
        <input
          className="st-showname"
          value={name}
          aria-label="Show name"
          title={path ?? 'Not saved yet'}
          onChange={(e) => edit((s) => ({ ...s, name: e.target.value }), 'name')}
        />
        {dirty ? <span className="st-dirty" title="Unsaved changes" /> : null}
      </div>

      <div className="ht-appbar__band ht-appbar__band--center">
        <div className="st-segmented" role="radiogroup" aria-label="Input source">
          <span className="st-segmented__label">Source</span>
          {SOURCES.map((s) => (
            <button
              key={s.kind}
              type="button"
              role="radio"
              aria-checked={source === s.kind}
              className={`st-segmented__item${source === s.kind ? ' st-segmented__item--on' : ''}`}
              disabled={!s.ready}
              title={s.ready ? s.hint : `${s.hint} Planned.`}
              onClick={() => edit((show) => ({ ...show, source: { ...show.source, kind: s.kind } }))}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <div className="ht-appbar__band ht-appbar__band--right">
        <button type="button" className="ht-btn ht-btn--ghost" title="Start a new show (Ctrl+N)" onClick={() => void newFile()}>
          New
        </button>
        <button type="button" className="ht-btn ht-btn--ghost" title="Open a show file (Ctrl+O)" onClick={() => void openFile()}>
          Open
        </button>
        <button type="button" className="ht-btn ht-btn--ghost" title="Save the show (Ctrl+S). Ctrl+Shift+S saves it under a new name." onClick={() => void useShow.getState().save()}>
          Save
        </button>
        <button
          type="button"
          className={`ht-status st-linkstatus${tone ? ` ht-status--${tone}` : ''}`}
          onClick={onOpenServos}
          title="The adapter. Click to connect it and find servos on the Servos tab."
        >
          <span className="ht-status__dot" />
          <span className="ht-status__word">{word}</span>
        </button>
      </div>
    </header>
  )
}
