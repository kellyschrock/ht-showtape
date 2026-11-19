import { create } from 'zustand'
import { parseShow, type Show } from '../show/model'
import { newProduction, parseProduction, PRODUCTION_FORMAT, PRODUCTION_VERSION, type Production } from '../show/production'
import type { ListedShow } from '../types/showtape'
import { useShow } from './show'

/**
 * The open production: the shows it plays, in order, and the file it came from.
 *
 * Its entries hold each show's absolute path; the main process makes them
 * relative to the production file as it saves, so a folder of shows and
 * their production can be moved, or copied to the figure, whole.
 *
 * Each show is read when it is added or the production is opened, for its
 * name, length and channels, and again when it is saved in the editor.
 * Only the desktop app has productions: they name files on disk.
 */

export interface ListedEntry {
  path: string
  gapMs: number
}

export interface LoadedShow {
  show: Show | null
  error: string | null
}

export interface ProductionState {
  production: Production
  /** Entries as absolute paths; the production's own entries are only written on save. */
  entries: ListedEntry[]
  shows: Record<string, LoadedShow>
  path: string | null
  dirty: boolean
  error: string | null

  newProduction(): void
  open(): Promise<boolean>
  save(saveAs?: boolean): Promise<void>
  /** Asks about unsaved changes. True if it is fine to carry on. */
  confirmDiscard(): Promise<boolean>
  addShows(): Promise<void>
  /** Adds the show open in the editor, which must be saved somewhere. */
  addPath(path: string): Promise<void>
  remove(index: number): void
  move(index: number, by: -1 | 1): void
  setGap(index: number, gapMs: number): void
  setName(name: string): void
  setLoop(loop: boolean): void
  setHomeSpeed(speed: number | null): void
  /** Reads every show again, for when they may have changed on disk. */
  refresh(): Promise<void>
  clearError(): void
}

const bridge = () => window.showtape

function loaded(listed: ListedShow): LoadedShow {
  if (listed.text == null) return { show: null, error: listed.error ?? 'Could not be read' }
  try {
    return { show: parseShow(JSON.parse(listed.text)), error: null }
  } catch (error) {
    return { show: null, error: error instanceof Error ? error.message : String(error) }
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The file name a path ends in, for naming a show that could not be read. */
export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

export const useProduction = create<ProductionState>((set, get) => {
  const change = (patch: Partial<ProductionState>) => set({ ...patch, dirty: true })
  const read = async (paths: string[]) => {
    const api = bridge()
    if (!api || paths.length === 0) return
    const listed = await api.productions.readShows(paths)
    set({ shows: { ...get().shows, ...Object.fromEntries(listed.map((l) => [l.path, loaded(l)])) } })
  }

  return {
    production: newProduction(),
    entries: [],
    shows: {},
    path: null,
    dirty: false,
    error: null,

    newProduction() {
      set({ production: newProduction(), entries: [], shows: {}, path: null, dirty: false, error: null })
    },

    async open() {
      const api = bridge()
      if (!api) return false
      try {
        const opened = await api.productions.open()
        if (!opened) return false
        const production = parseProduction(JSON.parse(opened.text))
        const entries = production.entries.map((e, i) => ({ path: opened.shows[i]?.path ?? e.file, gapMs: e.gapMs }))
        const shows = Object.fromEntries(opened.shows.map((l) => [l.path, loaded(l)]))
        set({ production, entries, shows, path: opened.path, dirty: false, error: null })
        return true
      } catch (error) {
        set({ error: `Could not open the production: ${message(error)}` })
        return false
      }
    },

    async save(saveAs = false) {
      const api = bridge()
      if (!api) return
      const { production, entries, path } = get()
      const onDisk: Production = {
        ...production,
        format: PRODUCTION_FORMAT,
        version: PRODUCTION_VERSION,
        entries: entries.map((e) => ({ file: e.path, gapMs: e.gapMs })),
      }
      try {
        const result = await api.productions.save({ production: onDisk, path: saveAs ? null : path })
        if (result) set({ path: result.path, dirty: false, error: null })
      } catch (error) {
        set({ error: `Could not save the production: ${message(error)}` })
      }
    },

    async confirmDiscard() {
      const { dirty, production } = get()
      if (!dirty) return true
      const api = bridge()
      if (!api) return true
      const choice = await api.productions.askSave(production.name)
      if (choice === 'cancel') return false
      if (choice === 'discard') return true
      await get().save()
      return !get().dirty
    },

    async addShows() {
      const api = bridge()
      if (!api) return
      try {
        const picked = await api.productions.addShows()
        if (!picked || picked.length === 0) return
        const shows = { ...get().shows }
        for (const p of picked) shows[p.path] = loaded({ ...p, error: null })
        change({ shows, entries: [...get().entries, ...picked.map((p) => ({ path: p.path, gapMs: 0 }))] })
      } catch (error) {
        set({ error: `Could not add the shows: ${message(error)}` })
      }
    },

    async addPath(path) {
      change({ entries: [...get().entries, { path, gapMs: 0 }] })
      if (!get().shows[path]) await read([path]).catch((error: unknown) => set({ error: message(error) }))
    },

    remove(index) {
      change({ entries: get().entries.filter((_, i) => i !== index) })
    },

    move(index, by) {
      const entries = [...get().entries]
      const to = index + by
      if (to < 0 || to >= entries.length) return
      ;[entries[index], entries[to]] = [entries[to]!, entries[index]!]
      change({ entries })
    },

    setGap(index, gapMs) {
      change({ entries: get().entries.map((e, i) => (i === index ? { ...e, gapMs: Math.max(0, gapMs) } : e)) })
    },

    setName(name) {
      change({ production: { ...get().production, name } })
    },

    setLoop(loop) {
      change({ production: { ...get().production, loop } })
    },

    setHomeSpeed(homeSpeed) {
      change({ production: { ...get().production, homeSpeed } })
    },

    async refresh() {
      await read([...new Set(get().entries.map((e) => e.path))]).catch((error: unknown) => set({ error: message(error) }))
    },

    clearError() {
      set({ error: null })
    },
  }
})

// A show saved in the editor is the production's new copy of it.
useShow.subscribe((now, before) => {
  if (now.dirty || now.path == null || (now.show === before.show && now.path === before.path && !before.dirty)) return
  const { entries, shows } = useProduction.getState()
  if (!entries.some((e) => e.path === now.path)) return
  useProduction.setState({ shows: { ...shows, [now.path]: { show: now.show, error: null } } })
})
