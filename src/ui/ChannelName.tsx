import { useState } from 'react'
import type { Channel } from '../show/model'
import { useShow } from '../stores/show'

/**
 * A channel's name, for renaming it. Poses find a channel by its name, so
 * a rename carries the channel's positions in every pose to the new name.
 *
 * Takes effect on Enter or leaving the field, not on every keystroke, so a
 * name half typed never lands on another channel's and takes its pose
 * values. A name that cannot be used is refused, the old one stays, and
 * the reason shows below. Escape puts the name back.
 */
export function ChannelName({ channel, className }: { channel: Channel; className: string }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  function commit(): void {
    if (draft == null) return
    setError(useShow.getState().renameChannel(channel.id, draft))
    setDraft(null)
  }

  return (
    <span className="st-channel-name">
      <input
        className={className}
        value={draft ?? channel.name}
        placeholder="Unnamed channel"
        aria-label="Channel name"
        aria-invalid={error ? true : undefined}
        title="Rename this channel. Its positions in every pose go with it."
        onFocus={() => {
          setDraft(channel.name)
          setError(null)
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          else if (e.key === 'Escape') {
            setDraft(null)
            e.currentTarget.blur()
          }
        }}
      />
      {error ? <span className="ht-hint ht-hint--error">{error}</span> : null}
    </span>
  )
}
