import { contextBridge, ipcRenderer } from 'electron'
import type { OutputCommand, OutputEvent, Settings, VjApi } from '../shared/types'

const api: VjApi = {
  pickMediaFolder: () => ipcRenderer.invoke('media:pick'),
  scanMediaFolder: (folder: string) => ipcRenderer.invoke('media:scan', folder),
  loadSettings: () => ipcRenderer.invoke('settings:load'),
  saveSettings: (settings: Settings) => ipcRenderer.invoke('settings:save', settings),
  sendToOutput: (command: OutputCommand) => ipcRenderer.send('output:command', command),
  emitOutputEvent: (event: OutputEvent) => ipcRenderer.send('output:event', event),
  onOutputEvent: (listener) => {
    ipcRenderer.on('output:event', (_e, event: OutputEvent) => listener(event))
  },
  onOutputCommand: (listener) => {
    ipcRenderer.on('output:command', (_e, command: OutputCommand) => listener(command))
  }
}

contextBridge.exposeInMainWorld('vj', api)
