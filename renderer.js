'use strict'

// The whole frontend is one selection: which platform, which game on it. Everything on screen is a
// view of that pair, so the pad and a click do the same thing and there is no second source of truth
// to fall out of step.
//
// The pad is the only way through it: the keyboard is not a second set of controls, so nothing here
// listens for its keys. A username or token typed into Manage is the browser's own text entry, which
// needs no handler of this page's.
//
// The Manage screen is the library's own settings — the folders and the emulator each platform opens
// in — which used to be a second window in NetShell ROMs. It is a screen over the shelf rather than
// a place of its own: B closes it and the selection is exactly where it was.

const api = window.netshellPlay

const platformsEl = document.getElementById('platforms')
const indexEl = document.getElementById('game-index')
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
const manageBiosEl = document.getElementById('manage-bios')
const manageHintEl = document.getElementById('manage-hint')
const managePlatformsEl = document.getElementById('manage-platforms')
const manageEmulatorsEl = document.getElementById('manage-emulators')
const manageErrorEl = document.getElementById('manage-error')
const manageOpenButton = document.getElementById('manage-open')
const manageCloseButton = document.getElementById('manage-close')
const manageRescanButton = document.getElementById('manage-rescan')
const manageRootButton = document.getElementById('manage-root-pick')
const manageBiosButton = document.getElementById('manage-bios-pick')
const manageCreateFoldersButton = document.getElementById('manage-create-folders')
const startMenuEl = document.getElementById('start-menu')
const manageFoldersHintEl = document.getElementById('manage-folders-hint')
const manageWireButton = document.getElementById('manage-wire')
const manageWireHintEl = document.getElementById('manage-wire-hint')
const manageAchievementsForm = document.getElementById('manage-achievements')
const manageRaUserEl = document.getElementById('manage-ra-user')
const manageRaTokenEl = document.getElementById('manage-ra-token')
const manageRaHintEl = document.getElementById('manage-ra-hint')
const manageLogEl = document.getElementById('manage-log')

let state = { platforms: [], totalGames: 0 }
let platformIndex = 0
let gameIndex = 0
let busy = false
let managing = false
// The start menu is its own small place over the shelf: Resume, Manage, Exit.
let startMenuOpen = false

// The shelf's left rail: 0-9 and A-Z, cut the way a record bin or a channel list is. It is the way
// into a 500-game platform without holding Down for a minute, and it replaces the initials that used
// to sit in front of every title.
const INDEX_KEYS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
let bucketFirst = new Map() // first game index under each rail key, for the platform on screen
// The rows the shelf was built with, and the rail's keys, kept beside the platform they belong to:
// a press moves the selection between them rather than building 817 rows again for one title.
// Rebuilding them measured 220ms a press, and a letter jump 646ms.
let rowCache = []
let indexKeys = []
// The hero's picture, kept while it stays the same one: removing and re-inserting the same file
// on every press is a reload of it, and a flicker over the hero.
let heroArtUrl = null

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

/** The rail key a title files under: its first digit or letter. A title that opens with a symbol —
 *  a "[BIOS]" file — has no bin of its own, and is reached by walking the list to the top. */
function bucketOf(title) {
  const first = String(title || '').trim().charAt(0).toUpperCase()
  return /[0-9A-Z]/.test(first) ? first : ''
}

/**
 * Scrolls one container to show one of its children, and only that container.
 *
 * scrollIntoView also scrolls every ancestor it can — the window included — which is what made the
 * shelf jump on each d-pad press, and let the page drift sideways when a chip was wider than its
 * strip.
 */
function keepVisible(container, element, axis, centre = false) {
  if (!container || !element) return
  const box = element.getBoundingClientRect()
  if (axis === 'x') {
    const left = box.left - container.getBoundingClientRect().left
    if (centre) {
      container.scrollLeft += left - (container.clientWidth - box.width) / 2
      return
    }
    const margin = 12
    if (left < margin) container.scrollLeft += left - margin
    else if (left + box.width > container.clientWidth - margin) {
      container.scrollLeft += left + box.width - (container.clientWidth - margin)
    }
  } else {
    const top = box.top - container.getBoundingClientRect().top
    const margin = 12
    if (top < margin) container.scrollTop += top - margin
    else if (top + box.height > container.clientHeight - margin) {
      container.scrollTop += top + box.height - (container.clientHeight - margin)
    }
  }
}

const markCache = new Map()
const marksReady = new Map()

/**
 * RGSX's platform art is a picture, not a cut-out mark: V.Smile's file is a 320×240 page of light blue
 * with the logo in its middle third, Atari's a 1921×418 banner with a margin either side. Drawn whole,
 * the mark shrinks to the size of the page it was cut from — V.Smile became a smudge in a white box.
 *
 * So each file is turned into a mark once, in the page: pixels that match the page's own colour become
 * transparent, what is left is trimmed to its box, and each pixel is painted as its inverted luminance
 * (a black logo turns white) so a mark reads on the dark pill whatever colours it was drawn in. The
 * lights of a curved edge keep a share of their alpha rather than being thresholded into a staircase.
 */
function markArtwork(url) {
  if (markCache.has(url)) return markCache.get(url)
  const promise = new Promise((resolve) => {
    const image = new Image()
    image.onerror = () => resolve(null)
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = image.naturalWidth
        canvas.height = image.naturalHeight
        const context = canvas.getContext('2d', { willReadFrequently: true })
        context.drawImage(image, 0, 0)
        const source = context.getImageData(0, 0, canvas.width, canvas.height)
        const { data, width, height } = source
        const at = (x, y) => (y * width + x) * 4
        const corner = (x, y) => {
          const index = at(x, y)
          return [data[index], data[index + 1], data[index + 2], data[index + 3]]
        }
        // The page's own colour, voted by the corners so a mark that bleeds off one edge still leaves
        // three corners agreeing on the background.
        const corners = [corner(0, 0), corner(width - 1, 0), corner(0, height - 1), corner(width - 1, height - 1)]
        const cutOut = corners.every((sample) => sample[3] < 8)
        const background = corners
          .map((sample) => ({
            sample,
            count: corners.filter(
              (other) =>
                Math.abs(other[0] - sample[0]) + Math.abs(other[1] - sample[1]) + Math.abs(other[2] - sample[2]) < 24,
            ).length,
          }))
          .sort((a, b) => b.count - a.count)[0].sample
        const gap = 22
        let minX = width
        let minY = height
        let maxX = -1
        let maxY = -1
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const index = at(x, y)
            const distance = cutOut
              ? 255
              : Math.max(
                  Math.abs(data[index] - background[0]),
                  Math.abs(data[index + 1] - background[1]),
                  Math.abs(data[index + 2] - background[2]),
                )
            let alpha = data[index + 3]
            if (!cutOut) {
              if (distance <= gap) alpha = 0
              else if (distance <= gap * 2) alpha = Math.round((alpha * (distance - gap)) / gap)
            }
            if (alpha <= 8) {
              data[index + 3] = 0
              continue
            }
            const shade = Math.round(255 - (0.299 * data[index] + 0.587 * data[index + 1] + 0.114 * data[index + 2]))
            data[index] = shade
            data[index + 1] = shade
            data[index + 2] = shade
            data[index + 3] = alpha
            if (x < minX) minX = x
            if (x > maxX) maxX = x
            if (y < minY) minY = y
            if (y > maxY) maxY = y
          }
        }
        if (maxX <= minX || maxY <= minY) {
          resolve(null)
          return
        }
        const cropped = document.createElement('canvas')
        cropped.width = maxX - minX + 3
        cropped.height = maxY - minY + 3
        cropped.getContext('2d').putImageData(source, 1 - minX, 1 - minY)
        resolve(cropped.toDataURL('image/png'))
      } catch {
        // A picture that cannot be read is still a picture: the file itself stands.
        resolve(null)
      }
    }
    image.src = url
  })
  markCache.set(url, promise)
  return promise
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
    // The platform's mark instead of its name: RGSX downloads the console's logo for the folder, and
    // at couch distance a wordmark reads faster than a sentence. The name stays as the tab's label
    // for anything that has to say it in words, and as the fallback for a platform with no artwork.
    chip.title = entry.name
    chip.setAttribute('aria-label', entry.name)
    if (entry.art) {
      const image = document.createElement('img')
      image.alt = ''
      // A prepared mark is used directly: swapping it in after the chip has been measured would widen
      // the chip under the strip's scroll position on every platform change.
      image.src = marksReady.get(entry.art) || entry.art
      chip.append(image)
      // Nothing prepared yet: the file shows first, then its mark replaces it a frame later, and the
      // strip re-centres if this was the platform on screen — the mark is wider than the page it was
      // cut from, so the chip it belongs to just moved.
      if (!marksReady.has(entry.art)) {
        markArtwork(entry.art).then((mark) => {
          if (!mark) return
          marksReady.set(entry.art, mark)
          if (!image.isConnected) return
          image.src = mark
          if (index === platformIndex) keepVisible(platformsEl, chip, 'x', true)
        })
      }
    } else {
      chip.append(document.createTextNode(entry.name))
    }
    const n = document.createElement('span')
    n.className = 'n'
    n.textContent = String(entry.games.length)
    chip.append(n)
    chip.addEventListener('click', () => {
      selectPlatform(index)
    })
    platformsEl.append(chip)
  })
  keepVisible(platformsEl, platformsEl.children[platformIndex], 'x', true)
}

function renderGames() {
  gamesEl.textContent = ''
  rowCache = []
  const current = platform()
  const games = current ? current.games : []
  bucketFirst = new Map()
  games.forEach((entry, index) => {
    const bucket = bucketOf(entry.title)
    if (bucket && !bucketFirst.has(bucket)) bucketFirst.set(bucket, index)
  })
  // Built into a fragment, so the shelf is laid out once per platform instead of once a row.
  const fragment = document.createDocumentFragment()
  games.forEach((entry, index) => {
    const row = document.createElement('button')
    row.type = 'button'
    row.className = 'game'
    row.setAttribute('role', 'option')

    const title = document.createElement('span')
    title.className = 'title'
    title.textContent = entry.title

    const ext = document.createElement('span')
    ext.className = 'ext'
    ext.textContent = extensionOf(entry.file)

    row.append(title, ext)
    row.addEventListener('click', () => {
      selectGame(index)
      launchSelected()
    })
    fragment.append(row)
    rowCache.push(row)
  })
  gamesEl.append(fragment)
  paintSelection()
  keepVisible(gamesEl, rowCache[gameIndex], 'y')
  emptyEl.hidden = games.length > 0
  renderIndex()
}

/**
 * Marks the selected row and clears the one before it — all a press changes. The two class names
 * are a fraction of a millisecond; throwing the list away and building it again was 220ms.
 */
function paintSelection(previous = gameIndex) {
  const before = rowCache[previous]
  if (before) {
    before.classList.remove('selected')
    before.setAttribute('aria-selected', 'false')
  }
  const after = rowCache[gameIndex]
  if (after) {
    after.classList.add('selected')
    after.setAttribute('aria-selected', 'true')
  }
}

/** The rail, built with what the platform on screen actually has. */
function renderIndex() {
  indexEl.textContent = ''
  indexKeys = []
  INDEX_KEYS.forEach((key) => {
    const available = bucketFirst.has(key)
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'index-key'
    button.textContent = key
    button.disabled = !available
    button.setAttribute('aria-label', available ? `Jump to titles under ${key}` : `Nothing under ${key}`)
    button.addEventListener('click', () => jumpToBucket(key))
    indexEl.append(button)
    indexKeys.push(button)
  })
  indexEl.hidden = bucketFirst.size === 0
  paintIndex()
}

/** Marks the rail key the selected title files under. The keys stay, so this is all a press moves. */
function paintIndex() {
  const selected = game()
  const activeKey = selected ? bucketOf(selected.title) : ''
  INDEX_KEYS.forEach((key, position) => {
    const button = indexKeys[position]
    if (button) button.classList.toggle('active', key === activeKey)
  })
}

/** Jumps the list to the first title under a rail key. */
function jumpToBucket(key) {
  const first = bucketFirst.get(key)
  if (first === undefined) return
  selectGame(first)
}

/**
 * L2 and R2 step the letter rail: the next key that has titles under it, wrapping at both ends. The
 * triggers are the rail's only control — the d-pad walks the titles and nothing else, so a stray
 * Left no longer drops into the letters.
 */
function stepLetters(step) {
  if (bucketFirst.size === 0) return
  const here = INDEX_KEYS.indexOf(bucketOf((game() || {}).title))
  // A title with no bucket — a "[BIOS]" file — is before the '0' bin going forward and after the
  // 'Z' one going back, so the step lands on the first or the last bin there is; started at -1, a
  // step back reached 'Y' and skipped 'Z'.
  let at = here < 0 ? (step > 0 ? -1 : INDEX_KEYS.length) : here
  for (let count = 0; count < INDEX_KEYS.length; count += 1) {
    at = (at + step + INDEX_KEYS.length) % INDEX_KEYS.length
    if (bucketFirst.has(INDEX_KEYS[at])) {
      jumpToBucket(INDEX_KEYS[at])
      return
    }
  }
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
  if (!current.emulator) {
    heroEmulator.textContent = 'No emulator is known for this platform — Batocera lists none this program can start'
  } else {
    const launcher = current.launcher || {}
    const core = launcher.core ? ` · ${launcher.core}` : ''
    heroEmulator.textContent = `Opens in ${current.emulator}${core}${
      launcher.pending ? ' — the core is fetched on first play' : ''
    }`
  }
  heroInitial.textContent = entry.art ? '' : initialOf(entry.title)
  // Only a different picture is swapped in: the same file re-inserted is a reload of it.
  if (heroArtUrl !== (entry.art || '')) {
    heroArtUrl = entry.art || ''
    heroArt.querySelector('img')?.remove()
    if (entry.art) {
      const image = document.createElement('img')
      image.alt = ''
      image.src = entry.art
      heroArt.prepend(image)
    }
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
  const next = Math.max(0, Math.min(current.games.length - 1, index))
  const previous = gameIndex
  gameIndex = next
  setStatus('')
  // No other title under the cursor — a press past either end — moves nothing on the shelf.
  if (next === previous) return
  paintSelection(previous)
  paintIndex()
  keepVisible(gamesEl, rowCache[gameIndex], 'y')
  renderHero()
}

function move(direction) {
  const current = platform()
  if (!current) return
  // The d-pad walks the titles. The rail is not on it at all: the letters are L2 and R2 (see
  // stepLetters), so Left and Right do nothing here rather than stepping into the rail.
  if (direction === 'up') selectGame(gameIndex - 1)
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
  // Nothing else is behind the shelf, so Back ends here: it is not an exit. Exit in the start menu
  // is the only way out of the program, and one press too many on the pad cannot take the library
  // down with it.
}

// ---- the Manage screen -------------------------------------------------------------------------

function showManageError(message) {
  manageErrorEl.textContent = message || ''
  manageErrorEl.hidden = !message
}

function logLine(message, tone) {
  const item = document.createElement('li')
  if (tone) item.className = tone
  const time = document.createElement('span')
  time.className = 'manage-log-time'
  time.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const text = document.createElement('span')
  text.textContent = message
  item.append(time, text)
  manageLogEl.prepend(item)
  while (manageLogEl.children.length > 30) manageLogEl.lastElementChild.remove()
}

function summaryLine(summary) {
  const parts = [`${summary.files} config file${summary.files === 1 ? '' : 's'} checked`, `${summary.changed} updated`]
  if (summary.errors.length > 0) parts.push(`${summary.errors.length} failed`)
  return parts.join(', ')
}

function manageBadge(text, tone) {
  const span = document.createElement('span')
  span.className = `manage-badge${tone ? ` ${tone}` : ''}`
  span.textContent = text
  return span
}

/** One row per emulator the core knows, installed or not, as Config's window listed them. */
function manageEmulatorRow(known, emulator) {
  const row = document.createElement('div')
  row.className = emulator ? 'manage-emulator' : 'manage-emulator missing'
  row.setAttribute('role', 'listitem')

  const name = document.createElement('span')
  name.className = 'manage-emulator-name'
  name.textContent = known.name

  const detail = document.createElement('span')
  detail.className = 'manage-emulator-path'
  detail.textContent = emulator ? emulator.exePath : 'Not found'
  detail.title = detail.textContent

  const badges = document.createElement('span')
  badges.className = 'manage-emulator-badges'
  if (emulator) {
    if (known.bios) badges.append(manageBadge('BIOS', 'on'))
    if (known.achievements) badges.append(manageBadge('Achievements', 'on'))
    if (state.overrides && state.overrides[known.id]) badges.append(manageBadge('manual path', 'muted'))
  }

  const actions = document.createElement('span')
  actions.className = 'manage-platform-actions'

  const locate = document.createElement('button')
  locate.type = 'button'
  locate.className = 'manage-button'
  locate.textContent = emulator ? 'Change…' : 'Locate…'
  locate.addEventListener('click', () => pickExe(known.id, locate))
  actions.append(locate)

  if (state.overrides && state.overrides[known.id]) {
    const forget = document.createElement('button')
    forget.type = 'button'
    forget.className = 'manage-button'
    forget.textContent = 'Forget path'
    forget.addEventListener('click', () => forgetExe(known.id, forget))
    actions.append(forget)
  }

  row.append(name, detail, badges, actions)
  return row
}

function renderEmulators() {
  const found = new Map((state.emulators || []).map((emulator) => [emulator.id, emulator]))
  manageEmulatorsEl.textContent = ''
  for (const known of state.knownEmulators || []) {
    manageEmulatorsEl.append(manageEmulatorRow(known, found.get(known.id)))
  }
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

  // The row is one line beside ten others, so it names the emulator and leaves "opens in" to the
  // tooltip: a 40-character sentence twice per row is what squeezed the platform grid before.
  const emulator = document.createElement('span')
  emulator.className = wired ? 'manage-platform-emulator' : 'manage-platform-emulator muted'
  const core = wired && entry.launcher.core ? ` · ${entry.launcher.core}` : ''
  emulator.textContent = wired ? `${entry.launcher.name}${core}` : 'No emulator'
  emulator.title = wired
    ? `Opens in ${entry.launcher.name}${core}${
        entry.launcher.source === 'batocera'
          ? entry.launcher.pending
            ? ' — Batocera’s default, its core fetched on first play'
            : ' — Batocera’s default'
          : ' — chosen by hand'
      }`
    : 'No emulator is set for this platform'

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
  manageBiosEl.textContent = state.biosRoot || ''
  manageBiosEl.title = state.biosRoot || ''
  if (document.activeElement !== manageRaUserEl) manageRaUserEl.value = state.achievementsUsername || ''
  renderEmulators()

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
    settleManageLayout()
    return
  }
  for (const entry of state.platforms) managePlatformsEl.append(managePlatformRow(entry))
  settleManageLayout()
}

/**
 * Two columns only while they fit. When they do not — a long platform list, a window that is not
 * 1536 wide, a short screen — the body stacks into one column, so the d-pad's order is the page's
 * order and walking it down never scrolls backwards to reach a control that was laid out above.
 */
function settleManageLayout() {
  const body = manageBodyEl()
  if (!body) return
  const fits = () => body.scrollHeight <= body.clientHeight + 1
  manageEl.classList.remove('stacked')
  if (fits()) return
  manageEl.classList.add('stacked')
}

window.addEventListener('resize', () => {
  if (managing) settleManageLayout()
})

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

function manageBodyEl() {
  return manageEl.querySelector('.manage-body')
}

/**
 * Every control the pad can land on, in the order the sections are laid out. Ten platforms are six
 * rows tall, forty are twenty: the list is read from the DOM rather than assumed.
 */
function manageFocusables() {
  return [...manageEl.querySelectorAll('button, input, [tabindex]:not([tabindex="-1"])')].filter(
    (element) => !element.disabled && element.getClientRects().length > 0,
  )
}

/**
 * Keeps the focused control on screen by scrolling the body the amount it is out by. Nearest with a
 * margin, not centred: the next few rows stay visible, so a press does not move the page for nothing.
 */
function revealInManage(element) {
  const body = manageBodyEl()
  if (!body || !element) return
  const box = element.getBoundingClientRect()
  const view = body.getBoundingClientRect()
  const margin = 28
  if (box.top < view.top + margin) body.scrollTop -= view.top + margin - box.top
  else if (box.bottom > view.bottom - margin) body.scrollTop += box.bottom - (view.bottom - margin)
}

/** Moves the pad's focus by one control, wrapping at either end. */
function moveManageFocus(step) {
  const items = manageFocusables()
  if (items.length === 0) return
  const current = items.indexOf(document.activeElement)
  const index = current === -1 ? (step > 0 ? 0 : items.length - 1) : (current + step + items.length) % items.length
  items[index].focus({ preventScroll: true })
  revealInManage(items[index])
}

function activateManageFocus() {
  const active = document.activeElement
  // The two text fields are the shared grid's: A asks the main process for it, because there is no
  // keyboard on a couch to open. The grid is vendor/netshell-core/src/keyboard, the same one the
  // shell's keyboard shows; its window never takes focus, so these fields keep it and receive the keys.
  if (active === manageRaUserEl || active === manageRaTokenEl) {
    api.showKeys()
    return
  }
  if (active && manageEl.contains(active) && typeof active.click === 'function') active.click()
}

// A click moves focus too, and a control focused by mouse should come into view the same way.
manageEl.addEventListener('focusin', (event) => revealInManage(event.target))

// ---- what the shared key grid types -----------------------------------------------------------

/** The field that has focus, which is where the shared grid's keys go. */
function focusedField() {
  const active = document.activeElement
  return active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') ? active : null
}

function typeIntoFocused(text) {
  const field = focusedField()
  if (!field) return
  const start = field.selectionStart == null ? field.value.length : field.selectionStart
  const end = field.selectionEnd == null ? start : field.selectionEnd
  field.value = field.value.slice(0, start) + text + field.value.slice(end)
  const caret = start + text.length
  if (field.setSelectionRange) field.setSelectionRange(caret, caret)
}

function backspaceFocused() {
  const field = focusedField()
  if (!field) return
  const start = field.selectionStart == null ? field.value.length : field.selectionStart
  const end = field.selectionEnd == null ? start : field.selectionEnd
  if (start !== end) {
    field.value = field.value.slice(0, start) + field.value.slice(end)
    if (field.setSelectionRange) field.setSelectionRange(start, start)
    return
  }
  if (start === 0) return
  field.value = field.value.slice(0, start - 1) + field.value.slice(start)
  if (field.setSelectionRange) field.setSelectionRange(start - 1, start - 1)
}

async function pickExe(id, button) {
  button.disabled = true
  showManageError('')
  try {
    const next = await api.pickExe(id)
    applyState(next)
    const found = (next.emulators || []).find((emulator) => emulator.id === id)
    if (found) logLine(`${found.name}: ${found.exePath}`, 'good')
  } catch (error) {
    showManageError(String((error && error.message) || 'That emulator could not be located.'))
  } finally {
    button.disabled = false
  }
}

async function forgetExe(id, button) {
  button.disabled = true
  showManageError('')
  try {
    applyState(await api.clearOverride(id))
    logLine(`${id}: hand-picked path forgotten.`)
  } catch (error) {
    showManageError(String((error && error.message) || 'That path could not be forgotten.'))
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
  const body = manageBodyEl()
  if (body) body.scrollTop = 0
  // The top of the screen, not the footer: a d-pad that starts at the first control walks the
  // sections in the order they are read.
  const first = manageFocusables()[0]
  if (first) first.focus({ preventScroll: true })
  const found = (state.emulators || []).length
  if (manageLogEl.children.length === 0) logLine(`${found} emulator${found === 1 ? '' : 's'} detected.`)
  showShellKeys()
}

function closeManage() {
  if (!managing) return
  // The grid is up in its own window: leaving the screen puts it away with the screen.
  api.hideKeys()
  managing = false
  manageEl.hidden = true
  document.body.classList.remove('managing')
  playButton.focus()
}

// ---- the start menu ----------------------------------------------------------------------------

function startRows() {
  return [...startMenuEl.querySelectorAll('.start-row')]
}

function openStartMenu() {
  if (startMenuOpen) return
  startMenuOpen = true
  startMenuEl.hidden = false
  const rows = startRows()
  if (rows[0]) rows[0].focus({ preventScroll: true })
}

function closeStartMenu(restoreFocus = true) {
  if (!startMenuOpen) return
  startMenuOpen = false
  startMenuEl.hidden = true
  if (restoreFocus) playButton.focus({ preventScroll: true })
}

function toggleStartMenu() {
  if (startMenuOpen) closeStartMenu()
  else openStartMenu()
}

/** One row up or down, wrapping at both ends, from wherever the focus is. */
function moveStartFocus(step) {
  const rows = startRows()
  if (rows.length === 0) return
  const at = rows.indexOf(document.activeElement)
  const next = at < 0 ? 0 : (at + step + rows.length) % rows.length
  rows[next].focus({ preventScroll: true })
}

for (const row of startRows()) {
  row.addEventListener('click', () => {
    const action = row.dataset.action
    // The menu is gone either way; Manage opens its own screen, Exit leaves for the launcher.
    closeStartMenu(action === 'resume')
    if (action === 'manage') openManage()
    else if (action === 'exit' && api && typeof api.close === 'function') api.close()
  })
}

// What Settings → API holds for RetroAchievements, shown here rather than asked for again.
async function showShellKeys() {
  if (!api || typeof api.apiKeys !== 'function') return
  try {
    const keys = await api.apiKeys()
    const saved = (keys && keys.retroachievements) || {}
    if (saved.username && document.activeElement !== manageRaUserEl) manageRaUserEl.value = saved.username
    manageRaHintEl.textContent =
      saved.username && saved.key
        ? 'Using the username and key from NetShell Settings → API. Apply writes them to your emulators.'
        : 'Saved in NetShell Settings → API. Find the key on retroachievements.org under Settings → Keys.'
  } catch {
    // The fields keep whatever is in them; Apply reports its own failure.
  }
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

manageBiosButton.addEventListener('click', async () => {
  manageBiosButton.disabled = true
  showManageError('')
  try {
    applyState(await api.pickBios())
  } catch (error) {
    showManageError(String((error && error.message) || 'That folder could not be chosen.'))
  } finally {
    manageBiosButton.disabled = false
  }
})

manageCreateFoldersButton.addEventListener('click', async () => {
  manageCreateFoldersButton.disabled = true
  showManageError('')
  try {
    const result = await api.createFolders()
    const roots = result.roots || [result.romsRoot]
    const where = roots.length > 1 ? `${roots.length} game folders and pools` : roots[0]
    manageFoldersHintEl.textContent = `${result.count} folders ready under ${where}`
    logLine(`Platform folders created under ${where} (${result.count} platforms).`, 'good')
  } catch (error) {
    showManageError(String((error && error.message) || 'The platform folders could not be created.'))
  } finally {
    manageCreateFoldersButton.disabled = false
  }
})

manageWireButton.addEventListener('click', async () => {
  manageWireButton.disabled = true
  showManageError('')
  try {
    const { results, summary } = await api.wire()
    for (const result of results) {
      if (result.error) logLine(`${result.emulatorId}: ${result.error}`, 'bad')
      for (const change of result.changes || []) {
        if (change.changed) logLine(`${result.emulatorId}: ${change.file}`, 'good')
      }
    }
    manageWireHintEl.textContent = summaryLine(summary)
    logLine(`BIOS wiring: ${summaryLine(summary)}.`, summary.errors.length > 0 ? 'bad' : 'good')
  } catch (error) {
    showManageError(String((error && error.message) || 'The BIOS folders could not be written.'))
  } finally {
    manageWireButton.disabled = false
  }
})

manageAchievementsForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  const button = event.currentTarget.querySelector('button')
  const username = manageRaUserEl.value.trim()
  const token = manageRaTokenEl.value.trim()

  // The key can come from Settings → API, so only a username has to be here.
  if (username.length === 0) {
    manageRaHintEl.textContent = 'A username is needed; the key can come from Settings → API.'
    return
  }

  button.disabled = true
  showManageError('')
  try {
    const { results, summary } = await api.achievements({ username, token })
    manageRaTokenEl.value = ''
    manageRaHintEl.textContent = `Applied: ${summaryLine(summary)}`
    logLine(`RetroAchievements applied for ${username}: ${summaryLine(summary)}.`, 'good')
    for (const result of results) {
      for (const change of result.changes || []) {
        if (change.changed) logLine(`${result.emulatorId}: ${change.file}`, 'good')
      }
    }
  } catch (error) {
    manageRaHintEl.textContent = String((error && error.message) || 'RetroAchievements could not be applied.')
    logLine(manageRaHintEl.textContent, 'bad')
  } finally {
    button.disabled = false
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

playButton.addEventListener('click', () => launchSelected())

if (api && typeof api.onInput === 'function') {
  api.onInput((event) => {
    if (!event) return
    if (event.type === 'pad') {
      padEl.textContent = event.name ? `Pad: ${event.name}` : 'Pad: none detected'
      return
    }
    if (event.type === 'menu') {
      // Start leaves the screen it is on; while the shared key grid is up the backend gives it Start
      // instead, so that press reaches the grid and not this handler.
      if (managing) closeManage()
      else toggleStartMenu()
      return
    }
    if (startMenuOpen) {
      if (event.type === 'back') closeStartMenu()
      else if (event.type === 'nav') moveStartFocus(event.direction === 'up' || event.direction === 'left' ? -1 : 1)
      else if (event.type === 'confirm') {
        const row = document.activeElement && document.activeElement.closest ? document.activeElement.closest('.start-row') : null
        if (row) row.click()
      }
      return
    }
    if (event.type === 'back') {
      back()
      return
    }
    if (managing) {
      // The pad has no pointer and no scroll gesture, so the d-pad walks the controls and the body
      // follows the focus. While the shared grid is up the backend gives it the pad instead, untouched
      // by this handler, and Back there puts the grid away rather than leaving the screen.
      if (event.type === 'nav') moveManageFocus(event.direction === 'up' || event.direction === 'left' ? -1 : 1)
      else if (event.type === 'confirm') activateManageFocus()
      return
    }
    // Shoulders change platform, the d-pad walks titles, and the triggers are the letter rail.
    if (event.type === 'shoulder') selectPlatform(platformIndex + (event.direction === 'left' ? -1 : 1))
    else if (event.type === 'trigger') stepLetters(event.direction === 'left' ? -1 : 1)
    else if (event.type === 'nav') move(event.direction)
    else if (event.type === 'confirm') launchSelected()
  })
  // The shared key grid types into whichever field has focus; it never takes the keyboard itself, so the
  // field keeps it and receives what the grid sends.
  if (typeof api.onTyped === 'function') api.onTyped((text) => typeIntoFocused(text))
  if (typeof api.onKey === 'function') {
    api.onKey((vk) => {
      // Enter is the end of the field: the grid closes itself after sending it, so only backspace acts.
      if (vk === 8) backspaceFocused()
    })
  }
}

// The footer says which pad is in hand, so a pad that is not being picked up is visible.
async function showPad() {
  if (!api || typeof api.pad !== 'function') return
  try {
    const found = await api.pad()
    padEl.textContent = found && found.name ? `Pad: ${found.name}` : 'Pad: none detected'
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
