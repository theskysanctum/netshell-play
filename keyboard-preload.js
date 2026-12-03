'use strict'

// The shared key grid page's whole surface in Play: type, press a key, run a modifier combination,
// close, and hear the pad's navigation actions. The keys stay inside Play — they arrive at its
// renderer, not through SendInput — so this bridge sends them on rather than typing at Windows.

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('keyboard', {
  type: (text) => ipcRenderer.send('keyboard:type', String(text)),
  key: (vk) => ipcRenderer.send('keyboard:key', Number(vk)),
  combo: (vk, modifiers) => ipcRenderer.send('keyboard:combo', Number(vk), (modifiers || []).map(Number)),
  close: () => ipcRenderer.send('keyboard:close'),
  prefs: () => ipcRenderer.invoke('keyboard:prefs'),
  onAction: (callback) => ipcRenderer.on('keyboard:action', (_event, action) => callback(action)),
  onHint: (callback) => ipcRenderer.on('keyboard:hint', (_event, nintendo) => callback(Boolean(nintendo))),
  onMode: (callback) => ipcRenderer.on('keyboard:mode', (_event, mode) => callback(String(mode))),
})
