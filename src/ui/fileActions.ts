import { useEffect } from 'react'
import { useProduction } from '../stores/production'
import { useShow } from '../stores/show'
import { useTransport } from '../stores/transport'

/**
 * New and Open, as the app bar and the keys run them: unsaved changes are
 * asked about first, and the transport is reset for the incoming show.
 *
 * Servos live is switched off rather than carried across. The next show
 * may put other servos on other channels, and it should not move the
 * figure until someone turns output on for it.
 */

function resetTransport(): void {
  const transport = useTransport.getState()
  transport.disarm()
  transport.stop()
}

export async function newFile(): Promise<void> {
  const show = useShow.getState()
  if (!(await show.confirmDiscard())) return
  resetTransport()
  show.newShow()
}

export async function openFile(): Promise<void> {
  const show = useShow.getState()
  if (!(await show.confirmDiscard())) return
  if (await show.open()) resetTransport()
}

/** Opens one of a production's shows in the editor, asking about unsaved changes first. */
export async function openShowAt(path: string): Promise<void> {
  const bridge = window.showtape
  const show = useShow.getState()
  if (!bridge || !(await show.confirmDiscard())) return
  try {
    const picked = await bridge.files.openPath(path)
    show.load(picked.text, picked.path)
    if (useShow.getState().error == null) resetTransport()
  } catch (error) {
    useShow.setState({ error: error instanceof Error ? error.message : String(error) })
  }
}

/** Opens a show the desktop handed over, asking about unsaved changes first. */
async function openGiven(picked: { path: string; text: string }): Promise<void> {
  const show = useShow.getState()
  if (!(await show.confirmDiscard())) return
  show.load(picked.text, picked.path)
  if (useShow.getState().error == null) resetTransport()
}

/** Opens the show the app was started with, and any opened from the file manager later. */
export function useLaunchFiles(): void {
  useEffect(() => {
    const bridge = window.showtape
    if (!bridge) return
    bridge.files.takeLaunchFile().then(
      (picked) => picked && void openGiven(picked),
      (error: unknown) => useShow.setState({ error: error instanceof Error ? error.message : String(error) })
    )
    return bridge.window.onOpenFile((picked) => void openGiven(picked))
  }, [])
}

/** Keeps the window from closing over unsaved changes, in Electron and the browser. */
export function useUnsavedGuard(): void {
  useEffect(() => {
    const bridge = window.showtape
    // Only on a change: a drag edits the show many times a second.
    let last = ''
    const report = () => {
      const { dirty, show } = useShow.getState()
      const production = useProduction.getState()
      // Named as the close dialog asks about them: “My show” and “Lobby”.
      const what = [
        ...(dirty ? [`“${show.name || 'Untitled show'}”`] : []),
        ...(production.dirty ? [`“${production.production.name || 'Untitled production'}”`] : []),
      ].join(' and ')
      const key = `${what}`
      if (key === last) return
      last = key
      bridge?.window.setDirty(what !== '', what)
    }
    report()
    const unsubscribe = useShow.subscribe(report)
    const unsubscribeProduction = useProduction.subscribe(report)

    const offSaveAndClose = bridge?.window.onSaveAndClose(() => {
      void (async () => {
        if (useShow.getState().dirty) await useShow.getState().save()
        if (useProduction.getState().dirty) await useProduction.getState().save()
        if (!useShow.getState().dirty && !useProduction.getState().dirty) bridge.window.close()
      })()
    })

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!bridge && useShow.getState().dirty) e.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      unsubscribe()
      unsubscribeProduction()
      offSaveAndClose?.()
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [])
}
