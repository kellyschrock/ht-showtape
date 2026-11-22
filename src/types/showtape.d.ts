/** Mirror of the showtape object electron/preload.ts exposes. */

export interface ShowtapeBridge {
  files: {
    open(): Promise<{ path: string; text: string } | null>
    save(request: { text: string; path: string | null; name: string }): Promise<{ path: string } | null>
    /** Save, Don't save, or Cancel, for a show with unsaved changes. */
    askSave(name: string): Promise<'save' | 'discard' | 'cancel'>
    /** The show the app was started with, once; null after that or if there was none. */
    takeLaunchFile(): Promise<{ path: string; text: string } | null>
    /** A show whose path Motion Studio handed out already, as a production's shows are. */
    openPath(path: string): Promise<{ path: string; text: string }>
  }
  productions: {
    /** A production file, with each show it lists read, at absolute paths, in order. */
    open(): Promise<OpenedProduction | null>
    /** Writes the production, its shows' absolute paths made relative to where it is saved. */
    save(request: { production: unknown; path: string | null }): Promise<{ path: string } | null>
    askSave(name: string): Promise<'save' | 'discard' | 'cancel'>
    /** Show files to add, chosen in a dialog. */
    addShows(): Promise<Array<{ path: string; text: string }> | null>
    /** Reads again shows already listed. */
    readShows(paths: string[]): Promise<ListedShow[]>
  }
  poses: {
    /** The pose library file's text, or null when there is none yet. */
    load(): Promise<string | null>
    /** Replaces the pose library file. Written as it arrives, so a save just before closing still lands. */
    save(text: string): void
  }
  install: {
    /**
     * Gets what an offline bundle carries for the platform ready: Node.js
     * is downloaded the first time and kept. Throws, saying why, if it cannot.
     */
    prepare(platform: import('../install/bundle').PlatformId): Promise<void>
    /**
     * Asks for a folder and writes the installation bundle into it, as a
     * folder and a .tar.gz beside it. Null when cancelled. The archive is
     * null if tar could not make it.
     */
    generate(request: {
      name: string
      loop: boolean
      homeSpeed: number | null
      shows: Array<{ path: string; name: string; gapMs: number }>
      options: import('../install/bundle').InstallOptions
    }): Promise<{ folder: string; archive: string | null; files: number } | null>
    /** Shows a file or folder in the file manager. */
    show(path: string): void
  }
  logs: {
    /** Starts a new live log file, beginning with `header`. */
    begin(header: string): void
    /** Adds text, whole lines, to the live log. */
    append(text: string): void
  }
  window: {
    /** Tells the main process whether closing the window would lose changes. */
    setDirty(dirty: boolean, name: string): void
    /** The user chose Save when closing; save, then call close() if it worked. Returns an unsubscribe. */
    onSaveAndClose(fn: () => void): () => void
    close(): void
    /** A show opened from the file manager while the app was running. Returns an unsubscribe. */
    onOpenFile(fn: (picked: { path: string; text: string }) => void): () => void
  }
}

/** A show a production lists: its text, or why it could not be read. */
export interface ListedShow {
  path: string
  text: string | null
  error: string | null
}

export interface OpenedProduction {
  path: string
  text: string
  shows: ListedShow[]
}

declare global {
  interface Window {
    showtape?: ShowtapeBridge
  }
}

export {}
