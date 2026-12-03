'use strict'

// NetShell Play — the fullscreen frontend for the emulated library, and the library's own settings.
//
// The listing, the platforms, the emulator resolution and the launch are the vendored core's. What
// this program adds is everything the library needs set up: the games and BIOS folders, the platform
// folders, which emulator is installed and which one each platform opens in, BIOS and
// RetroAchievements wiring. Those were NetShell ROMs' and NetShell Config's windows; they are one
// Manage screen here. The folders still come from the shell's shared settings (paths.js), so a
// library on another drive is the same library the launcher and the other programs read.
//
// The files it keeps are the ones those two programs kept, in the same places — emulators.json and
// roms.json under %APPDATA%\NetShell ROMs, and setup.json under %APPDATA%\NetShell Setup — so a
// machine that was wired before the merge opens its platforms in the same emulators, with nothing to
// set up again.

const { app, BrowserWindow, dialog, ipcMain, powerMonitor } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createSession } = require('./session')
const keyboard = require('./keyboard')
const { pathToFileURL } = require('node:url')

const core = require('./vendor/netshell-core')
const paths = require('./paths')
const pad = require('./pad')
const retroCores = require('./cores')

// Batocera's own table, copied out of its es_systems.yml by tools/build-batocera-table.js: one entry
// per platform, in Batocera's order of preference, each with the cores it names. It is the program's
// defaults, so a library wires itself instead of waiting for someone to pick an emulator per platform.
const BATOCERA = require('./data/batocera-systems.json')
const STANDALONE_IDS = {
  mame: 'mame',
  dolphin: 'dolphin',
  dolphin_triforce: 'dolphin',
  pcsx2: 'pcsx2',
  duckstation: 'duckstation',
  melonds: 'melonds',
  // The rest of the emulators the core recognizes, under the names Batocera's table uses: a
  // platform whose standalone is installed opens in it rather than falling back to a core.
  rpcs3: 'rpcs3',
  cemu: 'cemu',
  xemu: 'xemu',
  xenia: 'xenia',
  'xenia-canary': 'xenia',
  vita3k: 'vita3k',
  ppsspp: 'ppsspp',
  supermodel: 'supermodel',
  ruffle: 'ruffle',
  vpinball: 'vpinballx',
}

const SMOKE = process.argv.includes('--smoke')

// Exit in the start menu is the one way out of the frontend. The window has no frame, Alt+F4 and any
// other request to close it are turned down, and the menu's own row is what lets the quit through —
// so nothing leaves the shelf by accident, and nothing else can put NetShell's bar or launcher back
// on the screen while a library is open in front of it.
let quitting = false

function quitNow() {
  quitting = true
  app.quit()
}

app.setName('NetShell Play')

let mainWindow = null
let settings = null
let registry = null
let artCache = null
let artCacheAt = 0

/**
 * The library's own files. They live under the folder NetShell ROMs used, not under this program's
 * own userData: the wiring the two shared before the merge is the wiring this one keeps.
 */
function romsFile(name) {
  return path.join(app.getPath('appData'), 'NetShell ROMs', name)
}

function settingsFile() {
  return romsFile('roms.json')
}

function registryFile() {
  return romsFile('emulators.json')
}

function defaultSettings() {
  return { overrides: {} }
}

/**
 * NetShell Config's file, under the folder that app named itself: the BIOS folder, the emulator
 * paths picked by hand, and the RetroAchievements username (never the token).
 */
function setupFile() {
  return path.join(app.getPath('appData'), 'NetShell Setup', 'setup.json')
}

function defaultSetup() {
  return {
    biosRoot: path.join(os.homedir(), 'NetShell', 'BIOS'),
    overrides: {},
    achievements: { username: '' },
  }
}

let setup = null

function currentSetup() {
  if (setup === null) {
    try {
      const parsed = JSON.parse(fs.readFileSync(setupFile(), 'utf8'))
      const defaults = defaultSetup()
      setup = {
        ...defaults,
        ...parsed,
        overrides: { ...defaults.overrides, ...(parsed.overrides || {}) },
        achievements: { ...defaults.achievements, ...(parsed.achievements || {}) },
      }
    } catch {
      setup = defaultSetup()
    }
  }
  return setup
}

function saveSetup(patch = {}) {
  setup = { ...currentSetup(), ...patch }
  fs.mkdirSync(path.dirname(setupFile()), { recursive: true })
  fs.writeFileSync(setupFile(), `${JSON.stringify(setup, null, 2)}\n`)
  return setup
}

function currentSettings() {
  if (settings === null) {
    try {
      const parsed = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))
      const defaults = defaultSettings()
      settings = {
        ...defaults,
        ...parsed,
        overrides: { ...defaults.overrides, ...(parsed.overrides || {}) },
      }
    } catch {
      settings = defaultSettings()
    }
  }

  // The folders belong to Settings → Advanced, so they are read fresh each time rather than saved
  // here: one choice covers every program, and a change made in the shell shows up on the next scan.
  const shared = paths.read()
  return { ...settings, romsRoot: shared.romsRoot, pools: shared.pools, emulatorsRoot: shared.emulatorsRoot }
}

function saveSettings(patch = {}) {
  // Only this program's own settings are stored here; the folders are the shell's.
  const { romsRoot, pools, emulatorsRoot, ...own } = { ...currentSettings(), ...patch }
  settings = own
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true })
  fs.writeFileSync(settingsFile(), `${JSON.stringify(settings, null, 2)}\n`)
  return currentSettings()
}

function currentRegistry() {
  if (registry === null) registry = core.EmulatorRegistry.load(registryFile())
  return registry
}

/**
 * What Batocera would start this platform with, on this machine.
 *
 * First the emulators it lists that are already installed — a libretro core that is on disk, or a
 * standalone it knows. When nothing is installed yet, the core Batocera names first is returned with
 * `pending` set: the first press of Play fetches that core rather than opening a dialog.
 */
function batoceraLaunch(slug, found) {
  const entries = BATOCERA.systems[slug] || []
  const retroArch = found.find((emulator) => emulator.id === 'retroarch') || null

  for (const entry of entries) {
    if (entry.emulator === 'libretro') {
      if (!retroArch) continue
      for (const name of entry.cores) {
        const file = retroCores.findCore(retroArch, name)
        if (file === null) continue
        return {
          emulatorPath: retroArch.exePath,
          argumentTemplate: `-L "${file}" "{rom}"`,
          name: 'RetroArch',
          core: name,
        }
      }
      continue
    }

    const id = STANDALONE_IDS[entry.emulator]
    const installed = id === undefined ? null : found.find((emulator) => emulator.id === id)
    if (installed) {
      // The emulator's own fullscreen/launch flags, not a bare ROM path: a standalone that opens
      // windowed on a TV has not really been set up.
      return {
        emulatorPath: installed.exePath,
        argumentTemplate: installed.argumentTemplate || core.wiring.launchTemplate(installed.exePath) || '"{rom}"',
        name: installed.name,
        core: (entry.cores || [])[0] || '',
      }
    }
  }

  if (retroArch) {
    for (const entry of entries) {
      if (entry.emulator !== 'libretro' || entry.cores.length === 0) continue
      // Batocera's first choice may not be published for Windows at all (pocketsnes is not), so the
      // whole list travels with the answer and Play moves down it until a core lands.
      const name = entry.cores[0]
      return {
        emulatorPath: retroArch.exePath,
        argumentTemplate: `-L "${retroCores.corePath(retroArch, name)}" "{rom}"`,
        name: 'RetroArch',
        core: name,
        pending: name,
        pendingList: [...entry.cores],
      }
    }
  }

  return null
}

/** The registry the core reads: a path picked by hand first, then Batocera's defaults. */
function launchers(found) {
  return {
    for(slug) {
      const manual = currentRegistry().for(slug)
      if (manual) return manual
      const automatic = batoceraLaunch(slug, found)
      return automatic === null
        ? null
        : { emulatorPath: automatic.emulatorPath, argumentTemplate: automatic.argumentTemplate }
    },
  }
}

function detectedEmulators() {
  // One level into the shared emulators folder, which is where NetShell Store installs.
  return core.wiring.detectEmulators({
    overrides: handPickedOverrides(),
    extraRoots: paths.emulatorRoots(),
  })
}

// Both places a hand-picked emulator path can already be: NetShell Config's setup.json, and the
// roms.json NetShell ROMs wrote for the same purpose. Config's wins, and neither file is rewritten.
function handPickedOverrides() {
  return { ...currentSettings().overrides, ...currentSetup().overrides }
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

/**
 * The platform pictures RGSX downloads.
 *
 * Its catalogue lists every platform the sets cover with the folder its ROMs live in and an id; the
 * picture is artwork/<id>.png beside it. That folder is the same slug the library scans, so a platform
 * folder finds its own artwork without a second table. The catalogue can list a folder twice — the
 * plain set and a RomHacks set — and the plain one comes first, which is the one that is the
 * platform's picture rather than a hack set's.
 */
let artworkCache = null
let artworkAt = 0

function platformArtwork() {
  const base = path.join(app.getPath('appData'), 'NetShell RGSX')
  const catalogue = path.join(base, 'catalog.json')
  let stat
  try {
    stat = fs.statSync(catalogue)
  } catch {
    return artworkCache || new Map()
  }
  if (artworkCache && stat.mtimeMs === artworkAt) return artworkCache
  const map = new Map()
  try {
    const parsed = JSON.parse(fs.readFileSync(catalogue, 'utf8'))
    for (const entry of Array.isArray(parsed.platforms) ? parsed.platforms : []) {
      const folder = String(entry.folder || '').toLowerCase()
      const id = Number(entry.id)
      if (!folder || !Number.isFinite(id) || map.has(folder)) continue
      const image = path.join(base, 'artwork', `${id}.png`)
      if (fs.existsSync(image)) map.set(folder, pathToFileURL(image).href)
    }
  } catch {
    // A catalogue that cannot be read costs the pictures, not the library.
  }
  artworkCache = map
  artworkAt = stat.mtimeMs
  return map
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

/**
 * The whole library: one entry per platform folder that actually holds something playable.
 *
 * The games folder and every drive pool are read as one library, so a collection split across
 * drives is listed once, with all of its games. The same pass gathers what the Manage screen shows:
 * the folders, what the core is, and which emulator each platform resolves to.
 */
function scan() {
  const found = detectedEmulators()
  const roots = paths.romRoots()
  const merged = new Map()
  let coreVersion = null
  let platformsKnown = 0

  for (const root of roots) {
    let base
    try {
      base = core.library.scan({ romsRoot: root, registry: launchers(found), found })
    } catch {
      // A missing or unreadable pool costs its own games, not the rest of the library.
      continue
    }
    if (coreVersion === null) {
      coreVersion = base.coreVersion
      platformsKnown = base.platformsKnown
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
    .map((platform) => {
      const manual = currentRegistry().for(platform.slug)
      const automatic = manual === null ? batoceraLaunch(platform.slug, found) : null
      return {
        slug: platform.slug,
        name: platform.name,
        art: platformArtwork().get(platform.slug.toLowerCase()) || '',
        emulator: platform.launcher === null ? null : platform.launcher.name,
        launcher:
          platform.launcher === null
            ? null
            : {
                name: platform.launcher.name,
                // A path picked by hand is still the user's; everything else is Batocera's table.
                source: manual === null ? 'batocera' : 'registry',
                core: automatic === null ? '' : automatic.core,
                // Set when the core this platform needs is not on disk yet: Play fetches it first.
                pending: automatic !== null && automatic.pending ? automatic.pending : '',
              },
        games: platform.games.map((game) => ({
          title: game.title,
          path: game.path,
          file: game.file,
          art: coverFor(platform.slug, game.path),
        })),
      }
    })

  const shared = paths.read()

  return {
    platforms,
    totalGames: platforms.reduce((total, platform) => total + platform.games.length, 0),
    roots,
    romsRoot: roots[0],
    settings: { romsRoot: shared.romsRoot, pools: shared.pools, emulatorsRoot: shared.emulatorsRoot },
    coreVersion: coreVersion ?? core.platforms.coreVersion(),
    platformsKnown: platformsKnown || core.platforms.all().length,
    emulators: found.map((emulator) => ({ id: emulator.id, name: emulator.name, exePath: emulator.exePath })),
    // What Config's window showed about them: which are installed, what they can be wired for, and
    // the paths picked by hand so the screen can offer to forget them.
    knownEmulators: core.wiring.EMULATORS.map((emulator) => ({
      id: emulator.id,
      name: emulator.name,
      bios: emulator.bios,
      achievements: emulator.achievements,
    })),
    overrides: handPickedOverrides(),
    biosRoot: currentSetup().biosRoot,
    achievementsUsername: currentSetup().achievements.username || '',
  }
}

/**
 * Starts one ROM with the emulator its platform resolves to; the core owns the check and spawn.
 * A platform whose core has never been fetched gets it here, before the emulator is started, so a
 * fresh machine plays on the first press instead of asking which emulator to use.
 */
async function launch(slug, romPath) {
  const found = detectedEmulators()
  const manual = currentRegistry().for(slug)
  const automatic = manual === null ? batoceraLaunch(slug, found) : null
  if (automatic !== null && automatic.pending) {
    const retroArch = found.find((emulator) => emulator.id === 'retroarch') || null
    const wanted = automatic.pendingList && automatic.pendingList.length > 0 ? automatic.pendingList : [automatic.pending]
    const failures = []
    for (const name of wanted) {
      try {
        await retroCores.ensureCore(retroArch, name)
        failures.length = 0
        break
      } catch (error) {
        failures.push((error && error.message) || String(error))
      }
    }
    if (failures.length > 0) throw new Error(failures[failures.length - 1])
  }
  const result = core.library.launch({
    romsRoot: rootFor(romPath),
    slug,
    romPath,
    registry: launchers(found),
    found,
  })
  // Out of the way until that emulator is closed: see session.js.
  session.start(result && result.pid)
  return result
}

function ownerWindow() {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined
}

// Minimized while a game runs, back when the emulator's process ends.
const session = createSession({ getWindow: () => ownerWindow() })

/**
 * The games folder and every drive pool get one folder per platform: a collection spread over two
 * drives needs the folders in both, or the games put in the second one have nowhere to go.
 */
function createPlatformFolders() {
  const roots = paths.romRoots()
  for (const root of roots) core.platforms.ensureSlugFoldersExist(root)
  return { roots, romsRoot: roots[0], count: core.platforms.all().length }
}

/** Turns per-emulator wiring results into the one line the screen shows. */
function summarize(results) {
  const files = results.flatMap((result) => result.changes || [])
  return {
    emulators: results.length,
    files: files.length,
    changed: files.filter((file) => file.changed).length,
    errors: results.filter((result) => result.error).map((result) => `${result.emulatorId}: ${result.error}`),
  }
}

function registerHandlers() {
  ipcMain.handle('play:state', () => scan())
  ipcMain.handle('play:rescan', () => scan())
  ipcMain.handle('play:pad', () => {
    try {
      return pad.read()
    } catch {
      return null
    }
  })
  ipcMain.handle('play:launch', (_event, slug, romPath) => launch(String(slug || ''), String(romPath || '')))
  // The start menu's Exit row, and the only caller of this: it is the way out.
  ipcMain.handle('play:close', () => {
    quitNow()
    return { ok: true }
  })

  ipcMain.handle('play:pick-root', async () => {
    const result = await dialog.showOpenDialog(ownerWindow(), {
      title: 'Choose the games folder',
      defaultPath: currentSettings().romsRoot,
      properties: ['openDirectory', 'createDirectory'],
    })

    if (result.canceled || result.filePaths.length === 0) return scan()

    // Written to the shared settings, so every other NetShell program reads the same folder.
    paths.write({ romsRoot: result.filePaths[0] })
    return scan()
  })

  ipcMain.handle('play:set-emulator', async (_event, slug) => {
    if (!core.platforms.isKnownSlug(slug)) throw new Error(`"${slug}" is not in the platform table.`)

    const result = await dialog.showOpenDialog(ownerWindow(), {
      title: `Choose the emulator for ${core.platforms.find(slug).name}`,
      properties: ['openFile'],
      filters: [{ name: 'Executables', extensions: ['exe'] }],
    })

    if (result.canceled || result.filePaths.length === 0) return scan()

    currentRegistry().set(slug, result.filePaths[0])
    currentRegistry().save(registryFile())
    return scan()
  })

  ipcMain.handle('play:clear-emulator', (_event, slug) => {
    currentRegistry().remove(slug)
    currentRegistry().save(registryFile())
    return scan()
  })

  ipcMain.handle('play:pick-bios', async () => {
    const result = await dialog.showOpenDialog(ownerWindow(), {
      title: 'Choose the BIOS folder',
      defaultPath: currentSetup().biosRoot,
      properties: ['openDirectory', 'createDirectory'],
    })

    if (result.canceled || result.filePaths.length === 0) return scan()

    saveSetup({ biosRoot: result.filePaths[0] })
    return scan()
  })

  ipcMain.handle('play:pick-exe', async (_event, id) => {
    const result = await dialog.showOpenDialog(ownerWindow(), {
      title: 'Choose the emulator executable',
      properties: ['openFile'],
      filters: [{ name: 'Executables', extensions: ['exe'] }],
    })

    if (result.canceled || result.filePaths.length === 0) return scan()

    saveSetup({ overrides: { ...currentSetup().overrides, [String(id || '')]: result.filePaths[0] } })
    return scan()
  })

  ipcMain.handle('play:clear-override', (_event, id) => {
    const picked = { ...currentSetup().overrides }
    delete picked[String(id || '')]
    saveSetup({ overrides: picked })
    return scan()
  })

  ipcMain.handle('play:create-folders', () => createPlatformFolders())

  ipcMain.handle('play:wire', () => {
    const { romsRoot } = paths.read()
    const { biosRoot } = currentSetup()
    fs.mkdirSync(romsRoot, { recursive: true })
    fs.mkdirSync(biosRoot, { recursive: true })

    // The pad is named for emulators whose controller handler depends on it, and its GUID for the ones
    // that bind a controller to a device, so wiring picks what is actually connected rather than
    // assuming a pad.
    const connectedPad = pad.read() || {}
    const results = core.wiring.wireAll({
      biosRoot,
      romsRoot,
      emulators: detectedEmulators(),
      padName: connectedPad.name || '',
      padGuid: connectedPad.guid || '',
    })
    return { results, summary: summarize(results) }
  })

  // The family's API keys live in NetShell's profile (Settings → API is the only editor), so Play
  // reads that one file instead of keeping a copy of the RetroAchievements key of its own.
  ipcMain.handle('play:api-keys', () => core.apiKeys.get({ appDataDir: app.getPath('appData') }))

  ipcMain.handle('play:achievements', (_event, payload = {}) => {
    const saved = core.apiKeys.get({ appDataDir: app.getPath('appData') }).retroachievements
    const username = String(payload.username || saved.username || '').trim()
    const token = String(payload.token || saved.key || '').trim()
    const emulators = detectedEmulators().filter((emulator) => emulator.achievements)

    const results = core.wiring.applyAchievements({ username, token, emulators })
    // The token is a credential: it is used for this pass and deliberately never written to disk.
    saveSetup({ achievements: { username } })
    return { results, summary: summarize(results) }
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

// The shell's whole saved prefs, which the shared key grid draws itself in: its palette, its
// secondary, its dim and its font, not only the accent.
function shellPrefs() {
  try {
    const file = path.join(app.getPath('appData'), 'netshell', 'settings.json')
    const prefs = JSON.parse(fs.readFileSync(file, 'utf8'))
    return prefs && typeof prefs === 'object' ? prefs : {}
  } catch {
    return {}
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
  // Alt+F4, a taskbar's close and anything else that asks for the window to go are turned down:
  // Exit in the start menu is the only way out, and it sets the flag this checks first.
  mainWindow.on('close', (event) => {
    if (!quitting) event.preventDefault()
  })
  // A renderer that has crashed has no start menu to leave by, so a gone page is the one time the
  // rest of the program takes the window down itself.
  mainWindow.webContents.on('render-process-gone', () => quitNow())
  mainWindow.on('closed', () => {
    mainWindow = null
  })
  return mainWindow
}

// Whether the feed has named a pad, and the check waiting for the first one to be named.
let padHere = false
let answeredPad = null

function forward(event) {
  // The feed reports the pad it has as a change, so its first name is a controller in hand — which
  // is what decides whether the shelf opens at all (see whenPadIsHere).
  if (event && event.type === 'pad') {
    if (event.name) {
      padHere = true
      if (answeredPad) answeredPad(true)
    }
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('play:input', event)
    return
  }
  // The shared key grid, when it is up, is what the pad drives: the shelf behind it must not also
  // follow the same press.
  if (keyboard.route(event)) return
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('play:input', event)
}

/**
 * Whether a controller is in hand, from the feed that already carries navigation: its first sample
 * naming a pad. A pad that is paired but asleep reports nothing, so two seconds are waited rather
 * than one tick.
 */
function whenPadIsHere(timeoutMs = 2000) {
  return new Promise((resolve) => {
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      answeredPad = null
      resolve(Boolean(value))
    }
    if (padHere) {
      finish(true)
      return
    }
    answeredPad = finish
    setTimeout(() => finish(false), timeoutMs)
  })
}

/**
 * Play is controller only: with no pad it is a fullscreen shelf nothing can be driven on, and the
 * launcher that would take the keyboard back is behind it. So it says what to connect and quits,
 * rather than opening a screen with no way through it.
 */
async function refuseNoController() {
  console.log('Play: no controller — not opening')
  try {
    await dialog.showMessageBox({
      type: 'info',
      title: 'NetShell Play',
      message: 'Connect a controller to open Play.',
      detail:
        'Play is controller only: the shelf, the letter rail and the menu are the pad’s. Plug one in, or pair it, then start Play again.',
      buttons: ['OK'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
  } catch {
    // A dialog that could not open is still no library: quitting is the answer either way.
  }
  quitNow()
}

registerHandlers()

/**
 * --smoke: boots the real window hidden, reports what the renderer built, what the pad reports and
 * what the library holds, so a broken preload, CSP or renderer exception fails a check. The Manage
 * screen is opened and read too, since it is the part that used to live in another program.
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
          platforms: [...document.querySelectorAll('.platform')].map((chip) => chip.getAttribute('aria-label') || chip.textContent.trim()),
          platformMarkWidths: [...document.querySelectorAll('.platform img')].map((image) => Math.round(image.getBoundingClientRect().width)),
          games: document.querySelectorAll('.game').length,
          platformArt: document.querySelectorAll('.platform img').length,
          indexKeys: document.querySelectorAll('.game-index .index-key').length,
          indexFilled: document.querySelectorAll('.game-index .index-key:not(:disabled)').length,
          selected: document.querySelector('.game.selected .title')?.textContent || '',
          hero: document.getElementById('hero-title').textContent,
          heroEmulator: document.getElementById('hero-emulator').textContent,
          empty: document.getElementById('empty').hidden === false,
          accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
        })`,
      )
    } catch (error) {
      errors.push(`executeJavaScript: ${error.message}`)
    }
    let manage = null
    try {
      manage = await window.webContents.executeJavaScript(
        `(async () => {
          document.getElementById('manage-open').click()
          await new Promise((resolve) => setTimeout(resolve, 250))
          const read = {
            shown: !document.getElementById('manage').hidden,
            core: document.getElementById('manage-core').textContent,
            sections: [...document.querySelectorAll('.manage-section h3')].map((heading) => heading.textContent),
            root: document.getElementById('manage-root').textContent,
            bios: document.getElementById('manage-bios').textContent,
            rows: document.querySelectorAll('#manage-platforms .manage-platform').length,
            wired: document.querySelectorAll('#manage-platforms .manage-platform.wired').length,
            platformLaunchers: [...document.querySelectorAll('#manage-platforms .manage-platform')].map((row) => ({
              name: row.querySelector('.manage-platform-name').textContent,
              emulator: row.querySelector('.manage-platform-emulator').textContent,
            })),
            buttons: [...document.querySelectorAll('#manage-platforms button')].map((button) => button.textContent.trim()),
            emulators: [...document.querySelectorAll('#manage-emulators .manage-emulator .manage-emulator-name')].map((name) => name.textContent),
            installed: document.querySelectorAll('#manage-emulators .manage-emulator:not(.missing)').length,
            log: document.querySelectorAll('#manage-log li').length,
          }
          document.getElementById('manage-close').click()
          await new Promise((resolve) => setTimeout(resolve, 120))
          return { ...read, closed: document.getElementById('manage').hidden }
        })()`,
      )
    } catch (error) {
      errors.push(`manage: ${error.message}`)
    }
    // The keys are the shared grid (vendor/netshell-core/src/keyboard), hosted by this program: A on a
    // field opens it, the pad's d-pad picks a key and A types it, and Back puts it away again.
    let keypad = null
    try {
      await window.webContents.executeJavaScript(
        `(document.getElementById('manage-open').click(), document.getElementById('manage-ra-user').focus(), true)`,
      )
      await new Promise((resolve) => setTimeout(resolve, 120))
      window.webContents.send('play:input', { type: 'confirm' })
      // The grid is its own window, and its page is the one the core holds.
      for (let waited = 0; waited < 40 && !keyboard.grid(); waited += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      const grid = keyboard.grid()
      if (!grid) throw new Error('the grid did not open')
      if (grid.webContents.isLoading()) {
        await new Promise((resolve) => grid.webContents.once('did-finish-load', resolve))
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
      // "a" is the second key of the Shift row, three rows down from the first key; "s" is after it.
      for (const step of ['down', 'down', 'down', 'right', 'accept', 'right', 'accept']) {
        grid.webContents.send('keyboard:action', step)
        await new Promise((resolve) => setTimeout(resolve, 80))
      }
      keypad = await window.webContents.executeJavaScript(
        `({ typed: document.getElementById('manage-ra-user').value })`,
      )
      keypad.preview = await grid.webContents.executeJavaScript(`document.getElementById('before').textContent`)
      keypad.keys = await grid.webContents.executeJavaScript(`document.querySelectorAll('#rows .key').length`)
      keyboard.close()
      await new Promise((resolve) => setTimeout(resolve, 120))
      keypad.closed = !keyboard.isOpen()
      keypad.focusKept = await window.webContents.executeJavaScript(
        `document.activeElement === document.getElementById('manage-ra-user')`,
      )
      window.webContents.send('play:input', { type: 'menu' })
      await new Promise((resolve) => setTimeout(resolve, 120))
    } catch (error) {
      errors.push(`keys: ${String((error && error.message) || error)}`)
    }
    // The window cannot be closed from outside: a close asked for here is turned down, and the
    // flag the Exit row sets is what lets the real one (and the end of this run) through. The start
    // menu itself is opened below, through the same `menu` sample the pad sends.
    let closeBlocked = false
    try {
      window.close()
      await new Promise((resolve) => setTimeout(resolve, 200))
      closeBlocked = !window.isDestroyed()
    } catch (error) {
      errors.push(`close: ${String((error && error.message) || error)}`)
    }
    let startMenu = null
    try {
      // The start menu opens on Start, which reaches the renderer as the pad's own `menu` sample.
      window.webContents.send('play:input', { type: 'menu' })
      await new Promise((resolve) => setTimeout(resolve, 120))
      startMenu = await window.webContents.executeJavaScript(
        `(() => {
          const menu = document.getElementById('start-menu')
          const rows = [...menu.querySelectorAll('.start-row')]
          const read = {
            shown: !menu.hidden,
            rows: rows.map((row) => row.textContent.trim()),
            focused: document.activeElement ? document.activeElement.className : '',
          }
          const resume = rows.find((row) => row.dataset.action === 'resume')
          if (resume) resume.click()
          return { ...read, closed: document.getElementById('start-menu').hidden, backOnShelf: document.getElementById('play') !== null }
        })()`,
      )
    } catch (error) {
      errors.push(`start menu: ${error.message}`)
    }
    // The letter rail listens to the triggers alone: the d-pad's left does nothing to it, and an R2
    // press moves the list to the next letter that has titles.
    let letters = null
    try {
      const read = () =>
        window.webContents.executeJavaScript(
          `({
            title: (document.querySelector('.game.selected .title') || {}).textContent || '',
            letter: (document.querySelector('.game-index .index-key.active') || {}).textContent || '',
          })`,
        )
      const before = await read()
      // The d-pad's Left, as the pad sends it: the rail is the triggers' alone.
      window.webContents.send('play:input', { type: 'nav', direction: 'left' })
      await new Promise((resolve) => setTimeout(resolve, 80))
      const afterLeft = await read()
      window.webContents.send('play:input', { type: 'trigger', direction: 'right' })
      await new Promise((resolve) => setTimeout(resolve, 180))
      const afterTrigger = await read()
      window.webContents.send('play:input', { type: 'trigger', direction: 'left' })
      await new Promise((resolve) => setTimeout(resolve, 180))
      const afterBack = await read()
      letters = {
        before,
        afterLeft,
        afterTrigger,
        afterBack,
        // Left must not touch the rail, R2 must land on a different letter, and L2 must step back.
        leftIgnored: afterLeft.title === before.title,
        triggerMoved: afterTrigger.title !== before.title && afterTrigger.letter !== before.letter,
        triggerSteppedBack: afterBack.letter === before.letter && afterBack.title === before.title,
      }
    } catch (error) {
      errors.push(`letters: ${String((error && error.message) || error)}`)
    }
    // Back on the bare shelf is not an exit: the same B that leaves the menu and Manage must not
    // close the program from the shelf itself.
    let backBlocked = false
    try {
      window.webContents.send('play:input', { type: 'back' })
      await new Promise((resolve) => setTimeout(resolve, 250))
      backBlocked = !window.isDestroyed()
    } catch (error) {
      errors.push(`back: ${String((error && error.message) || error)}`)
    }
    let sample = null
    try {
      sample = pad.read()
    } catch (error) {
      errors.push(`pad: ${String((error && error.message) || error)}`)
    }
    const state = scan()
    // The folder writer is the one Manage action a hidden smoke run may perform, and only when the
    // profile is a throwaway one: it creates a folder per platform under the games folder it reads.
    let folders = null
    if (process.env.NSPLAY_SMOKE_FOLDERS) {
      try {
        folders = createPlatformFolders()
      } catch (error) {
        errors.push(`create-folders: ${String((error && error.message) || error)}`)
      }
    }
    process.stdout.write(
      `${JSON.stringify({
        ok: errors.length === 0,
        totalGames: state.totalGames,
        folders,
        platforms: state.platforms.map((platform) => `${platform.slug}:${platform.games.length}`),
        emulators: state.emulators.map((emulator) => emulator.id),
        coreVersion: state.coreVersion,
        romsRoot: state.romsRoot,
        manage,
        keypad,
        closeBlocked,
        backBlocked,
        letters,
        startMenu,
        pad: sample,
        rendered,
        errors,
      })}\n`,
    )
    quitNow()
  })
}

app.whenReady().then(() => {
  // Windows signing out is not a quit the menu asked for, so it goes through: a session that could
  // not end would hold the sign-out at the frontend's window.
  powerMonitor.on('shutdown', () => {
    quitting = true
  })
  // Started in both modes: the feed is what navigation reads, so the smoke check has to exercise
  // the same path a visible window does. The feed itself says when a game it started has the pad, so
  // nothing here watches this window's focus: that went to overlays and left navigation dead.
  pad.start(forward)
  // The shared grid's host: its keys land in Play's own renderer rather than through SendInput, and
  // the accent it tints with is the one the shell's Settings → Theme holds.
  keyboard.start({
    typed: (text) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('play:typed', text)
    },
    key: (vk) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('play:key', vk)
    },
    prefs: shellPrefs,
  })
  if (SMOKE) {
    runSmoke()
    return
  }
  // Play is controller only. Started from its checkout with no pad — by its folder, or by the
  // Store — it says what to connect and quits rather than opening a shelf nothing can drive. The
  // launcher's own tile is refused before it gets this far, with the same words.
  whenPadIsHere().then((here) => {
    if (!here) {
      refuseNoController()
      return
    }
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
})

app.on('will-quit', () => {
  keyboard.stop()
  pad.stop()
})

app.on('window-all-closed', () => app.quit())
