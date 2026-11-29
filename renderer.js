'use strict'

// The whole frontend is one selection: which platform, which game on it. Everything on screen is a
// view of that pair, so the pad, the keyboard and a click all do the same thing and there is no
// second source of truth to fall out of step.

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

let state = { platforms: [], totalGames: 0 }
let platformIndex = 0
let gameIndex = 0
let busy = false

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
  heroEmulator.textContent = current.emulator
    ? `Opens in ${current.emulator}`
    : 'No emulator is set for this platform — set one in NetShell ROMs'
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
    setStatus('No emulator is set for this platform. Choose one in NetShell ROMs.', true)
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
  if (api && typeof api.close === 'function') api.close()
}

// ---- input -----------------------------------------------------------------------------------

document.addEventListener('keydown', (event) => {
  const key = event.key
  if (key === 'ArrowLeft') move('left')
  else if (key === 'ArrowRight') move('right')
  else if (key === 'ArrowUp') move('up')
  else if (key === 'ArrowDown') move('down')
  else if (key === 'Enter' || key === ' ') launchSelected()
  else if (key === 'Escape') back()
  else return
  event.preventDefault()
})

playButton.addEventListener('click', () => launchSelected())

if (api && typeof api.onInput === 'function') {
  api.onInput((event) => {
    if (!event) return
    if (event.type === 'nav') move(event.direction)
    else if (event.type === 'confirm') launchSelected()
    else if (event.type === 'back') back()
    else if (event.type === 'pad') padEl.textContent = event.name ? `Pad: ${event.name}` : 'Pad: none detected — keyboard still works'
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
