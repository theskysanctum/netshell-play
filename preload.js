'use strict'

// The renderer never touches Node, the filesystem or an emulator: it asks for the library, asks for
// one game to start, asks for the library's own settings to be changed, and listens for the pad
// events the main process polls for it.

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('netshellPlay', {
  accent: () => ipcRenderer.invoke('theme:accent'),
  state: () => ipcRenderer.invoke('play:state'),
  rescan: () => ipcRenderer.invoke('play:rescan'),
  pad: () => ipcRenderer.invoke('play:pad'),
  launch: (slug, romPath) => ipcRenderer.invoke('play:launch', slug, romPath),
  pickRoot: () => ipcRenderer.invoke('play:pick-root'),
  setEmulator: (slug) => ipcRenderer.invoke('play:set-emulator', slug),
  clearEmulator: (slug) => ipcRenderer.invoke('play:clear-emulator', slug),
  close: () => ipcRenderer.invoke('play:close'),
  onInput: (callback) => ipcRenderer.on('play:input', (_event, payload) => callback(payload)),
})
