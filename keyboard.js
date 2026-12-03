'use strict'

// Play hosts the shared on-screen key grid — vendor/netshell-core/src/keyboard, the same page the
// launcher's keyboard shows. The grid is shared; the door is this program's: a window that never takes
// focus, sized to the display, driven by the pad loop Play already runs, and typing into whichever
// field of Play's window has focus.
//
// Nothing goes out through SendInput here: the grid's keys stay inside Play, arriving at its renderer
// as play:typed and play:key, so only Play's own fields see them.

const path = require('node:path')
const { BrowserWindow, ipcMain, screen } = require('electron')

const WIDTH = 880
const HEIGHT = 520

const runtime = {
  win: null,
  open: false,
}

function isOpen() {
  return runtime.open
}

function scale() {
  const area = screen.getPrimaryDisplay().workArea
  return Math.max(1, Math.min(2.4, Math.max(1, Math.min(area.width, area.height)) / 900))
}

function frame() {
  const area = screen.getPrimaryDisplay().workArea
  const factor = scale()
  const width = Math.max(320, Math.min(Math.round(WIDTH * factor), area.width - 48))
  const height = Math.max(260, Math.min(Math.round(HEIGHT * factor), area.height - 48))
  return {
    x: Math.round(area.x + Math.max(0, (area.width - width) / 2)),
    y: Math.round(area.y + Math.max(0, (area.height - height) / 2)),
    width,
    height,
  }
}

function create() {
  runtime.win = new BrowserWindow({
    ...frame(),
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    // The shell's rule for the same grid: it never takes focus, so Play's window keeps it and the
    // field that was focused is what the keys are typed into.
    focusable: false,
    webPreferences: {
      preload: path.join(__dirname, 'keyboard-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  // A controller drives it; a click would land in whatever is underneath, not on a key.
  runtime.win.setIgnoreMouseEvents(true)
  runtime.win.loadFile(path.join(__dirname, 'vendor', 'netshell-core', 'src', 'keyboard', 'index.html'))
  runtime.win.on('closed', () => {
    runtime.win = null
    runtime.open = false
  })
}

function open() {
  if (runtime.open) return
  if (!runtime.win) create()
  runtime.open = true
  runtime.win.setBounds(frame())
  const show = () => {
    if (!runtime.win || runtime.win.isDestroyed()) return
    runtime.win.webContents.send('keyboard:mode', 'text')
    runtime.win.webContents.send('keyboard:action', 'reset')
    runtime.win.showInactive()
    runtime.win.setAlwaysOnTop(true, 'screen-saver')
    // Settled here rather than at creation: Windows can show a hidden, frameless window at the top
    // left instead of where it was placed, and only does the right thing once it is on screen.
    runtime.win.setBounds(frame())
  }
  if (runtime.win.webContents.isLoading()) runtime.win.webContents.once('did-finish-load', show)
  else show()
}

function close() {
  runtime.open = false
  if (runtime.win && !runtime.win.isDestroyed()) runtime.win.hide()
}

/**
 * Drives the grid from the events Play's own pad loop has already read, and says whether they were the
 * grid's this time: while it is up, the shelf behind it must not also follow the pad.
 */
function route(event) {
  if (!runtime.open || !event) return false
  if (!runtime.win || runtime.win.isDestroyed()) return false
  if (event.type === 'nav') runtime.win.webContents.send('keyboard:action', event.direction)
  else if (event.type === 'confirm') runtime.win.webContents.send('keyboard:action', 'accept')
  else if (event.type === 'back' || event.type === 'menu') close()
  // The shoulders and the triggers have nothing to do on the grid, but they must not reach the shelf
  // behind it either.
  return true
}

/** The grid's window, for the smoke run's own checks: null while it is not up. */
function grid() {
  return runtime.win && !runtime.win.isDestroyed() ? runtime.win : null
}

function start({ typed, key, prefs } = {}) {
  const fromGrid = (event) =>
    Boolean(runtime.win && !runtime.win.isDestroyed() && event.sender === runtime.win.webContents)

  ipcMain.on('play:show-keys', () => open())
  ipcMain.on('play:hide-keys', () => close())
  ipcMain.on('keyboard:type', (event, text) => {
    if (fromGrid(event) && typed) typed(String(text))
  })
  ipcMain.on('keyboard:key', (event, vk) => {
    if (fromGrid(event) && key) key(Number(vk))
  })
  // A modifier combination has nothing to run inside Play: its fields take text, and the shelf behind
  // them has no shortcut of its own that is not the pad's.
  ipcMain.on('keyboard:combo', () => {})
  ipcMain.on('keyboard:close', (event) => {
    if (fromGrid(event)) close()
  })
  // The shell's whole saved prefs, because the grid is drawn in the shell's theme: palette,
  // secondary, dim and font, not only the accent.
  ipcMain.handle('keyboard:prefs', () => (prefs ? prefs() : {}))

  const relayout = () => {
    if (runtime.open && runtime.win && !runtime.win.isDestroyed()) runtime.win.setBounds(frame())
  }
  screen.on('display-metrics-changed', relayout)
  screen.on('display-added', relayout)
  screen.on('display-removed', relayout)
}

function stop() {
  runtime.open = false
  if (runtime.win && !runtime.win.isDestroyed()) runtime.win.destroy()
  runtime.win = null
}

module.exports = { start, stop, open, close, isOpen, route, grid }
