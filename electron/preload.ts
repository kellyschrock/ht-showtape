/**
 * The privileged surface: ht-servo's serial bridge, unchanged, as
 * window.htservo, plus show file open and save, and the pose library, as
 * window.showtape.
 *
 * src/types/showtape.d.ts mirrors the second object. Change them together.
 */

import { contextBridge, ipcRenderer } from 'electron'
import '../ht-servo/electron/preload'

contextBridge.exposeInMainWorld('showtape', {
  files: {
    open: () => ipcRenderer.invoke('show:open'),
    save: (request: { text: string; path: string | null; name: string }) => ipcRenderer.invoke('show:save', request),
    askSave: (name: string) => ipcRenderer.invoke('show:ask-save', name),
    takeLaunchFile: () => ipcRenderer.invoke('show:launch-file'),
  },
  poses: {
    load: () => ipcRenderer.invoke('poses:load'),
    save: (text: string) => ipcRenderer.send('poses:save', text),
  },
  logs: {
    begin: (header: string) => ipcRenderer.send('log:begin', header),
    append: (text: string) => ipcRenderer.send('log:append', text),
  },
  window: {
    setDirty: (dirty: boolean, name: string) => ipcRenderer.send('show:dirty', dirty, name),
    onSaveAndClose: (fn: () => void) => {
      const listener = () => fn()
      ipcRenderer.on('show:save-and-close', listener)
      return () => void ipcRenderer.removeListener('show:save-and-close', listener)
    },
    close: () => ipcRenderer.send('show:close'),
    onOpenFile: (fn: (picked: { path: string; text: string }) => void) => {
      const listener = (_event: unknown, picked: { path: string; text: string }) => fn(picked)
      ipcRenderer.on('show:open-file', listener)
      return () => void ipcRenderer.removeListener('show:open-file', listener)
    },
  },
})
