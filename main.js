'use strict'

// NetShell Play — the fullscreen frontend for the emulated library.
//
// It owns no data of its own. The library, the platforms, the emulator wiring and the launch are the
// vendored core's (the same code NetShell ROMs runs), the folders come from the shell's shared
// settings (paths.js), and the per-platform emulator comes from NetShell ROMs' registry — so a
// platform opens in the emulator that was chosen there, not a second guess from this program.
//
// Box art, where it exists, is read from the launcher's metadata cache. Nothing is written here.

const { app, BrowserWindow, ipcMain } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const core = require('./vendor/netshell-core')
const paths = require('./paths')
const pad = require('./pad')

const SMOKE = process.argv.includes('--smoke')

app.setName('NetShell Play')

let mainWindow = null
let registry = null
let artCache = null
let artCacheAt = 0

/** NetShell ROMs' own files: the registry and the hand-picked emulator paths live there. */
function romsFile(name) {
  return path.join(app.getPath('appData'), 'NetShell ROMs', name)
}

function currentRegistry() {
  if (registry === null) registry = core.EmulatorRegistry.load(romsFile('emulators.json'))
  return registry
}

function overrides() {
  try {
    const saved = JSON.parse(fs.readFileSync(romsFile('roms.json'), 'utf8'))
    return saved && typeof saved.overrides === 'object' && saved.overrides !== null ? saved.overrides : {}
  } catch {
    return {}
  }
}

function detectedEmulators() {
  return core.wiring.detectEmulators({ overrides: overrides(), extraRoots: paths.emulatorRoots() })
}

// The launcher keeps the box art it has looked up, keyed "<slug>:<full path>". It is read at most
// once a minute, and an entry with no cover simply leaves the tile with its initial.
function art() {
  const file = path.join(app.getPath('appData'), 'netshell', 'metadata.json')
  try {
    const stat = fs.statSync(file)
    if (artCache && stat.mtimeMs === artCacheAt) return artCache
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    artCache = parsed && typeof parsed === 'object' ? parsed : {}
    artCacheAt = stat.mtimeMs
  } catch {
    artCache = artCache || {}
  }
  return artCache
}

function coverFor(slug, romPath) {
  const entry = art()[`${slug}:${romPath}`]
  if (!entry || typeof entry !== 'object') return ''
  const cover = entry.cover || entry.art || entry.image || ''
  return typeof cover === 'string' ? cover : ''
}

/** The folder a ROM was read from: the root its platform has to be launched against. */
function rootFor(romPath) {
  const file = path.resolve(romPath).toLowerCase()
  return paths.romRoots().find((root) => {
    const base = path.resolve(root).toLowerCase()
    return file === base || file.startsWith(`${base}${path.sep}`)
  }) || ''
}

function scan() {
  const found = detectedEmulators()
  const roots = paths.romRoots()
  const merged = new Map()

  for (const root of roots) {
    let base
    try {
      base = core.library.scan({ romsRoot: root, registry: currentRegistry(), found })
    } catch {
      // A missing or unreadable pool costs its own games, not the rest of the library.
      continue
    }
    for (const platform of base.platforms) {
      const entry = merged.get(platform.slug)
      if (entry === undefined) {
        merged.set(platform.slug, { ...platform, folder: root, games: [...platform.games] })
        continue
      }
      entry.games = [...entry.games, ...platform.games]
      entry.count = entry.games.length
      if (entry.launcher === null && platform.launcher !== null) entry.launcher = platform.launcher
    }
  }

  const platforms = [...merged.values()]
    .filter((platform) => platform.games.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((platform) => ({
      slug: platform.slug,
      name: platform.name,
      emulator: platform.launcher === null ? null : platform.launcher.name,
      games: platform.games.map((game) => ({
        title: game.title,
        path: game.path,
        file: game.file,
        art: coverFor(platform.slug, game.path),
      })),
    }))

  return {
    platforms,
    totalGames: platforms.reduce((total, platform) => total + platform.games.length, 0),
    roots,
    emulators: found.map((emulator) => emulator.id),
  }
}

function launch(slug, romPath) {
  return core.library.launch({
    romsRoot: rootFor(romPath),
    slug,
    romPath,
    registry: currentRegistry(),
    found: detectedEmulators(),
  })
}

function registerHandlers() {
  ipcMain.handle('play:state', () => scan())
  ipcMain.handle('play:pad', () => {
    try {
      return pad.read()
    } catch {
      return null
    }
  })
  ipcMain.handle('play:launch', (_event, slug, romPath) => launch(String(slug || ''), String(romPath || '')))
  ipcMain.handle('play:close', () => {
    app.quit()
    return { ok: true }
  })
  ipcMain.handle('theme:accent', () => shellAccent())
}

// The accent NetShell's Settings → Theme holds, read the way the other programs read it.
function shellAccent() {
  try {
    const file = path.join(app.getPath('appData'), 'netshell', 'settings.json')
    const prefs = JSON.parse(fs.readFileSync(file, 'utf8'))
    const accent = String(prefs.accent || '')
    return /^#[0-9a-f]{6}$/i.test(accent) ? accent.toLowerCase() : '#f2f2f2'
  } catch {
    return '#f2f2f2'
  }
}

function createWindow({ show = true } = {}) {
  mainWindow = new BrowserWindow({
    show: false,
    fullscreen: true,
    frame: false,
    backgroundColor: '#07070a',
    // The window title is what the launcher's bar uses to find the program's glyph.
    title: 'NetShell Play',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  mainWindow.removeMenu()
  mainWindow.loadFile(path.join(__dirname, 'index.html'))
  mainWindow.once('ready-to-show', () => {
    if (show) mainWindow.show()
  })
  mainWindow.on('closed', () => {
    mainWindow = null
  })
  return mainWindow
}

function forward(event) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('play:input', event)
}

registerHandlers()

/**
 * --smoke: boots the real window hidden, reports what the renderer built, what the pad reports and
 * what the library holds, so a broken preload, CSP or renderer exception fails a check.
 */
function runSmoke() {
  const errors = []
  const window = createWindow({ show: false })

  window.webContents.on('console-message', (...args) => {
    const details = args[0] && typeof args[0] === 'object' && 'message' in args[0] ? args[0] : null
    const level = details ? details.level : args[1]
    const message = details ? details.message : args[2]
    if (level === 'error' || level === 3) errors.push(String(message))
  })
  window.webContents.on('render-process-gone', (_event, details) => {
    errors.push(`renderer gone: ${details.reason}`)
  })

  window.webContents.once('did-finish-load', async () => {
    await new Promise((resolve) => setTimeout(resolve, 700))
    let rendered = null
    try {
      rendered = await window.webContents.executeJavaScript(
        `({
          padLabel: document.getElementById('pad').textContent,
          platforms: [...document.querySelectorAll('.platform')].map((chip) => chip.textContent.trim()),
          games: document.querySelectorAll('.game').length,
          selected: document.querySelector('.game.selected .title')?.textContent || '',
          hero: document.getElementById('hero-title').textContent,
          empty: document.getElementById('empty').hidden === false,
          accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
        })`,
      )
    } catch (error) {
      errors.push(`executeJavaScript: ${error.message}`)
    }
    let sample = null
    try {
      sample = pad.read()
    } catch (error) {
      errors.push(`pad: ${String((error && error.message) || error)}`)
    }
    const state = scan()
    process.stdout.write(
      `${JSON.stringify({
        ok: errors.length === 0,
        totalGames: state.totalGames,
        platforms: state.platforms.map((platform) => `${platform.slug}:${platform.games.length}`),
        emulators: state.emulators,
        pad: sample,
        rendered,
        errors,
      })}\n`,
    )
    app.quit()
  })
}

app.whenReady().then(() => {
  // Started in both modes: the feed is what navigation reads, so the smoke check has to exercise
  // the same path a visible window does.
  pad.start(forward)
  if (SMOKE) {
    runSmoke()
    return
  }
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('will-quit', () => pad.stop())

app.on('window-all-closed', () => app.quit())
