'use strict'

// The renderer never touches Node, the filesystem or an emulator: it asks for the library, asks for
// one game to start, and listens for the pad events the main process polls for it.

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('netshellPlay', {
  accent: () => ipcRenderer.invoke('theme:accent'),
  state: () => ipcRenderer.invoke('play:state'),
  pad: () => ipcRenderer.invoke('play:pad'),
  launch: (slug, romPath) => ipcRenderer.invoke('play:launch', slug, romPath),
  close: () => ipcRenderer.invoke('play:close'),
  onInput: (callback) => ipcRenderer.on('play:input', (_event, payload) => callback(payload)),
})
