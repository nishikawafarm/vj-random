import { contextBridge, ipcRenderer } from 'electron'
import type { ControlState, OutputCommand, OutputEvent, RemoteCommand, RemoteInfo, Settings, VjApi } from '../shared/types'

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
  },
  remoteInfo: () => ipcRenderer.invoke('remote:info'),
  disconnectRemote: (id: string) => ipcRenderer.invoke('remote:disconnect', id),
  publishState: (state: ControlState) => ipcRenderer.send('remote:state', state),
  publishPreview: (dataUrl: string) => ipcRenderer.send('remote:preview', dataUrl),
  onRemoteCommand: (listener) => {
    ipcRenderer.on('remote:command', (_e, command: RemoteCommand) => listener(command))
  },
  onRemoteClients: (listener) => {
    ipcRenderer.on('remote:clients', (_e, info: RemoteInfo) => listener(info))
  }
}

contextBridge.exposeInMainWorld('vj', api)
