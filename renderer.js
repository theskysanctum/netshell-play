'use strict'

// The whole frontend is one selection: which platform, which game on it. Everything on screen is a
// view of that pair, so the pad, the keyboard and a click all do the same thing and there is no
// second source of truth to fall out of step.
//
// The Manage screen is the library's own settings — the folders and the emulator each platform opens
// in — which used to be a second window in NetShell ROMs. It is a screen over the shelf rather than
// a place of its own: B closes it and the selection is exactly where it was.

const api = window.netshellPlay

const platformsEl = document.getElementById('platforms')
const gamesEl = document.getElementById('games')
const emptyEl = document.getElementById('empty')
const countEl = document.getElementById('count')
const heroArt = document.getElementById('hero-art')
const heroInitial = document.getElementById('hero-initial')
const heroPlatform = document.getElementById('hero-platform')
const heroTitle = document.getElementById('hero-title')
const heroFile = document.getElementById('hero-file')
const heroEmulator = document.getElementById('hero-emulator')
const playButton = document.getElementById('play')
const statusEl = document.getElementById('status')
const padEl = document.getElementById('pad')

const manageEl = document.getElementById('manage')
const manageCoreEl = document.getElementById('manage-core')
const manageRootEl = document.getElementById('manage-root')
const manageHintEl = document.getElementById('manage-hint')
const managePlatformsEl = document.getElementById('manage-platforms')
const manageErrorEl = document.getElementById('manage-error')
const manageOpenButton = document.getElementById('manage-open')
const manageCloseButton = document.getElementById('manage-close')
const manageRescanButton = document.getElementById('manage-rescan')
const manageRootButton = document.getElementById('manage-root-pick')

let state = { platforms: [], totalGames: 0 }
let platformIndex = 0
let gameIndex = 0
let busy = false
let managing = false

function platform() {
  return state.platforms[platformIndex] || null
}

function game() {
  const current = platform()
  return current && current.games[gameIndex] ? current.games[gameIndex] : null
}

function initialOf(title) {
  return (String(title || '').trim().charAt(0) || '?').toUpperCase()
}

function extensionOf(name) {
  const match = /\.([a-z0-9]+)$/i.exec(String(name || ''))
  return match ? match[1] : ''
}

function setStatus(message, bad = false) {
  statusEl.textContent = message || ''
  statusEl.classList.toggle('bad', Boolean(bad))
}

// ---- the shelf ---------------------------------------------------------------------------------

function renderPlatforms() {
  platformsEl.textContent = ''
  state.platforms.forEach((entry, index) => {
    const chip = document.createElement('button')
    chip.type = 'button'
    chip.className = 'platform'
    chip.setAttribute('role', 'tab')
    chip.setAttribute('aria-selected', String(index === platformIndex))
    chip.classList.toggle('active', index === platformIndex)
    chip.append(document.createTextNode(entry.name))
    const n = document.createElement('span')
    n.className = 'n'
    n.textContent = String(entry.games.length)
    chip.append(n)
    chip.addEventListener('click', () => {
      selectPlatform(index)
    })
    platformsEl.append(chip)
  })
  const active = platformsEl.children[platformIndex]
  if (active) active.scrollIntoView({ block: 'nearest', inline: 'center' })
}

function renderGames() {
  gamesEl.textContent = ''
  const current = platform()
  const games = current ? current.games : []
  games.forEach((entry, index) => {
    const row = document.createElement('button')
    row.type = 'button'
    row.className = 'game'
    row.setAttribute('role', 'option')
    row.setAttribute('aria-selected', String(index === gameIndex))
    row.classList.toggle('selected', index === gameIndex)

    const thumb = document.createElement('span')
    thumb.className = 'thumb'
    if (entry.art) {
      const image = document.createElement('img')
      image.alt = ''
      image.src = entry.art
      thumb.append(image)
    } else {
      thumb.textContent = initialOf(entry.title)
    }

    const title = document.createElement('span')
    title.className = 'title'
    title.textContent = entry.title

    const ext = document.createElement('span')
    ext.className = 'ext'
    ext.textContent = extensionOf(entry.file)

    row.append(thumb, title, ext)
    row.addEventListener('click', () => {
      selectGame(index)
      launchSelected()
    })
    gamesEl.append(row)
  })
  const active = gamesEl.children[gameIndex]
  if (active) active.scrollIntoView({ block: 'nearest' })
  emptyEl.hidden = games.length > 0
}

function renderHero() {
  const current = platform()
  const entry = game()
  if (!current || !entry) {
    heroPlatform.textContent = ''
    heroTitle.textContent = 'Nothing to play yet'
    heroFile.textContent = ''
    heroEmulator.textContent = ''
    heroInitial.textContent = ''
    playButton.disabled = true
    document.getElementById('play-label').textContent = 'Play'
    return
  }
  heroPlatform.textContent = current.name
  heroTitle.textContent = entry.title
  heroFile.textContent = entry.file
  heroEmulator.textContent = current.emulator ? `Opens in ${current.emulator}` : 'No emulator is set for this platform — Manage wires one'
  heroInitial.textContent = entry.art ? '' : initialOf(entry.title)
  heroArt.querySelector('img')?.remove()
  if (entry.art) {
    const image = document.createElement('img')
    image.alt = ''
    image.src = entry.art
    heroArt.prepend(image)
  }
  playButton.disabled = busy || !current.emulator
  document.getElementById('play-label').textContent = busy ? 'Starting…' : 'Play'
}

function render() {
  renderPlatforms()
  renderGames()
  renderHero()
  countEl.textContent = state.totalGames
    ? `${state.totalGames} game${state.totalGames === 1 ? '' : 's'} · ${state.platforms.length} platform${state.platforms.length === 1 ? '' : 's'}`
    : ''
}

function selectPlatform(index) {
  if (!state.platforms.length) return
  platformIndex = Math.max(0, Math.min(state.platforms.length - 1, index))
  gameIndex = 0
  setStatus('')
  render()
}

function selectGame(index) {
  const current = platform()
  if (!current || !current.games.length) return
  gameIndex = Math.max(0, Math.min(current.games.length - 1, index))
  setStatus('')
  renderGames()
  renderHero()
}

function move(direction) {
  const current = platform()
  if (!current) return
  if (direction === 'left') selectPlatform(platformIndex - 1)
  else if (direction === 'right') selectPlatform(platformIndex + 1)
  else if (direction === 'up') selectGame(gameIndex - 1)
  else if (direction === 'down') selectGame(gameIndex + 1)
}

async function launchSelected() {
  const current = platform()
  const entry = game()
  if (!current || !entry || busy) return
  if (!current.emulator) {
    setStatus('No emulator is set for this platform. Press M — or Start — to open Manage.', true)
    return
  }
  busy = true
  renderHero()
  setStatus(`Starting ${entry.title}…`)
  try {
    const result = await api.launch(current.slug, entry.path)
    if (result && result.ok) {
      setStatus(`Started ${entry.title}${result.emulator ? ` in ${result.emulator}` : ''}.`)
    } else {
      setStatus(String((result && (result.error || result.message)) || 'That game could not start.'), true)
    }
  } catch (error) {
    setStatus(String((error && error.message) || 'That game could not start.'), true)
  } finally {
    busy = false
    renderHero()
  }
}

function back() {
  if (managing) {
    closeManage()
    return
  }
  if (api && typeof api.close === 'function') api.close()
}

// ---- the Manage screen -------------------------------------------------------------------------

function showManageError(message) {
  manageErrorEl.textContent = message || ''
  manageErrorEl.hidden = !message
}

function managePlatformRow(entry) {
  const row = document.createElement('div')
  row.className = 'manage-platform'
  row.setAttribute('role', 'listitem')
  const wired = entry.launcher !== null
  row.classList.toggle('wired', wired)

  const name = document.createElement('span')
  name.className = 'manage-platform-name'
  name.textContent = entry.name

  const count = document.createElement('span')
  count.className = 'manage-platform-count'
  count.textContent = `${entry.games.length} game${entry.games.length === 1 ? '' : 's'}`

  const emulator = document.createElement('span')
  emulator.className = wired ? 'manage-platform-emulator' : 'manage-platform-emulator muted'
  emulator.textContent = wired
    ? `Opens in ${entry.launcher.name}${entry.launcher.source === 'core-map' ? ' (core map)' : ''}`
    : 'No emulator set'

  const actions = document.createElement('span')
  actions.className = 'manage-platform-actions'

  const set = document.createElement('button')
  set.type = 'button'
  set.className = 'manage-button'
  set.textContent = wired ? 'Change…' : 'Set emulator…'
  set.addEventListener('click', () => wire(entry.slug, set))
  actions.append(set)

  if (wired && entry.launcher.source === 'registry') {
    const clear = document.createElement('button')
    clear.type = 'button'
    clear.className = 'manage-button'
    clear.textContent = 'Use default'
    clear.addEventListener('click', () => unwire(entry.slug, clear))
    actions.append(clear)
  }

  row.append(name, count, emulator, actions)
  return row
}

function renderManage() {
  const emulators = Array.isArray(state.emulators) ? state.emulators : []
  manageCoreEl.textContent = `Core ${state.coreVersion || '—'} · ${state.platformsKnown || 0} platforms · ${
    emulators.length
  } emulator${emulators.length === 1 ? '' : 's'} found`
  manageRootEl.textContent = state.settings ? state.settings.romsRoot : ''
  manageRootEl.title = state.settings ? state.settings.romsRoot : ''

  const withGames = state.platforms.length
  manageHintEl.textContent = withGames
    ? `${withGames} platform${withGames === 1 ? '' : 's'} with games · ${state.totalGames} game${
        state.totalGames === 1 ? '' : 's'
      } in the library`
    : 'No games found. Choose the folder your platform folders live in, then Rescan.'

  managePlatformsEl.textContent = ''
  if (withGames === 0) {
    const note = document.createElement('p')
    note.className = 'manage-empty'
    note.textContent = 'Nothing to wire yet — a platform appears here once its folder holds a game.'
    managePlatformsEl.append(note)
    return
  }
  for (const entry of state.platforms) managePlatformsEl.append(managePlatformRow(entry))
}

function applyState(next) {
  if (next) state = next
  platformIndex = Math.min(platformIndex, Math.max(0, state.platforms.length - 1))
  const current = platform()
  gameIndex = current ? Math.min(gameIndex, Math.max(0, current.games.length - 1)) : 0
  render()
  if (managing) renderManage()
}

async function wire(slug, button) {
  button.disabled = true
  showManageError('')
  try {
    applyState(await api.setEmulator(slug))
  } catch (error) {
    showManageError(String((error && error.message) || 'That emulator could not be set.'))
  } finally {
    button.disabled = false
  }
}

async function unwire(slug, button) {
  button.disabled = true
  showManageError('')
  try {
    applyState(await api.clearEmulator(slug))
  } catch (error) {
    showManageError(String((error && error.message) || 'That emulator could not be cleared.'))
  } finally {
    button.disabled = false
  }
}

function openManage() {
  if (managing) return
  managing = true
  manageEl.hidden = false
  document.body.classList.add('managing')
  showManageError('')
  setStatus('')
  renderManage()
  manageCloseButton.focus()
}

function closeManage() {
  if (!managing) return
  managing = false
  manageEl.hidden = true
  document.body.classList.remove('managing')
  playButton.focus()
}

manageOpenButton.addEventListener('click', openManage)
manageCloseButton.addEventListener('click', closeManage)

manageRootButton.addEventListener('click', async () => {
  manageRootButton.disabled = true
  showManageError('')
  try {
    applyState(await api.pickRoot())
  } catch (error) {
    showManageError(String((error && error.message) || 'That folder could not be chosen.'))
  } finally {
    manageRootButton.disabled = false
  }
})

manageRescanButton.addEventListener('click', async () => {
  manageRescanButton.disabled = true
  showManageError('')
  try {
    applyState(await api.rescan())
  } catch (error) {
    showManageError(String((error && error.message) || 'The library could not be read.'))
  } finally {
    manageRescanButton.disabled = false
  }
})

// ---- input -----------------------------------------------------------------------------------

document.addEventListener('keydown', (event) => {
  const key = event.key
  if (key === 'Escape') back()
  else if (key === 'm' || key === 'M') {
    if (managing) closeManage()
    else openManage()
  } else if (managing) {
    // The screen is a place, not an overlay over a list: nothing under it moves while it is open.
    return
  } else if (key === 'ArrowLeft') move('left')
  else if (key === 'ArrowRight') move('right')
  else if (key === 'ArrowUp') move('up')
  else if (key === 'ArrowDown') move('down')
  else if (key === 'Enter' || key === ' ') launchSelected()
  else return
  event.preventDefault()
})

playButton.addEventListener('click', () => launchSelected())

if (api && typeof api.onInput === 'function') {
  api.onInput((event) => {
    if (!event) return
    if (event.type === 'pad') {
      padEl.textContent = event.name ? `Pad: ${event.name}` : 'Pad: none detected — keyboard still works'
      return
    }
    if (event.type === 'menu') {
      if (managing) closeManage()
      else openManage()
      return
    }
    if (event.type === 'back') {
      back()
      return
    }
    if (managing) return
    if (event.type === 'nav') move(event.direction)
    else if (event.type === 'confirm') launchSelected()
  })
}

// The footer says which pad is in hand, so a pad that is not being picked up is visible.
async function showPad() {
  if (!api || typeof api.pad !== 'function') return
  try {
    const found = await api.pad()
    padEl.textContent = found && found.name ? `Pad: ${found.name}` : 'Pad: none detected — keyboard still works'
  } catch {
    padEl.textContent = ''
  }
}

async function start() {
  if (api && typeof api.accent === 'function') {
    try {
      const accent = String((await api.accent()) || '')
      if (/^#[0-9a-f]{6}$/i.test(accent)) document.documentElement.style.setProperty('--accent', accent)
    } catch {
      // the default accent stands
    }
  }
  try {
    state = (await api.state()) || { platforms: [], totalGames: 0 }
  } catch (error) {
    state = { platforms: [], totalGames: 0 }
    setStatus(String((error && error.message) || 'The library could not be read.'), true)
  }
  platformIndex = 0
  gameIndex = 0
  render()
  showPad()
  setInterval(showPad, 5000)
}

start()
