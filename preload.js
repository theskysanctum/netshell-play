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
  pickBios: () => ipcRenderer.invoke('play:pick-bios'),
  setEmulator: (slug) => ipcRenderer.invoke('play:set-emulator', slug),
  clearEmulator: (slug) => ipcRenderer.invoke('play:clear-emulator', slug),
  pickExe: (id) => ipcRenderer.invoke('play:pick-exe', id),
  clearOverride: (id) => ipcRenderer.invoke('play:clear-override', id),
  createFolders: () => ipcRenderer.invoke('play:create-folders'),
  wire: () => ipcRenderer.invoke('play:wire'),
  achievements: (payload) => ipcRenderer.invoke('play:achievements', payload),
  apiKeys: () => ipcRenderer.invoke('play:api-keys'),
  close: () => ipcRenderer.invoke('play:close'),
  onInput: (callback) => ipcRenderer.on('play:input', (_event, payload) => callback(payload)),
  // The shared key grid: A on a field asks for it, the pad's events drive it in the main process,
  // and its keys arrive here already addressed to the field that has focus.
  showKeys: () => ipcRenderer.send('play:show-keys'),
  hideKeys: () => ipcRenderer.send('play:hide-keys'),
  onTyped: (callback) => ipcRenderer.on('play:typed', (_event, text) => callback(String(text))),
  onKey: (callback) => ipcRenderer.on('play:key', (_event, vk) => callback(Number(vk))),
})
