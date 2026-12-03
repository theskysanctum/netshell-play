'use strict'

// The on-screen key grid: it draws the keys, keeps the selection, shift, caps and modifier state,
// and hands every key to the host to be typed into the focused window. All navigation arrives as
// actions from the host's keyboard window — NetShell's electron/keyboard.js, Play's keyboard.js — since
// the window itself never takes focus.
//
// The grid is drawn in the shell's own theme, which sits beside it in the core (../theme): the host
// passes the prefs it saved through window.keyboard.prefs — palette, secondary, dim and font — and the
// theme module applies them, so the grid looks the same in either program.
//
// Two layouts share the one window: the full keyboard, and a digits-only pad for a PIN field. The
// host says which before each open, so the pad is never the full grid with the letters simply
// unreachable.

const api = window.keyboard
const beforeEl = document.getElementById('before')
const afterEl = document.getElementById('after')
const rowsEl = document.getElementById('rows')
const hintEl = document.getElementById('hint')

const VK = {
  TAB: 0x09,
  ENTER: 0x0d,
  BACK: 0x08,
  LEFT: 0x25,
  UP: 0x26,
  RIGHT: 0x27,
  DOWN: 0x28,
  SPACE: 0x20,
  CTRL: 0x11,
  ALT: 0x12,
  WIN: 0x5b,
}

const SHIFT_TAP_MS = 350 // a second tap inside this window locks (caps lock)
const NORMAL_HINT = 'D-pad move · R-stick move window · A type · X backspace · Y space · R3 shift · B close'
const NINTENDO_HINT = 'D-pad move · R-stick move window · B type · Y backspace · X space · R3 shift · A close'
const PIN_HINT = 'D-pad move · A type · X backspace · B close'
const PIN_NINTENDO_HINT = 'D-pad move · B type · Y backspace · A close'

function charKey(char, shifted) {
  return { label: char, shift: shifted || '', action: 'char', char }
}

// NetShell's layout, row for row: symbol row on its own, then numbers, qwerty, home, letters, and
// the modifiers + space + Left/Right. The indents keep the stagger of a real keyboard.
const TEXT_LAYOUT = [
  { indent: 0, keys: '~!@#$%^&*()_+'.split('').map((char) => charKey(char)) },
  {
    indent: 0,
    keys: [
      charKey('`'),
      ...'1234567890-='.split('').map((char) => charKey(char)),
      { label: 'Bksp', action: 'backspace', compact: '⌫' },
    ],
  },
  {
    indent: 0,
    keys: [
      { label: 'Tab', action: 'key', vk: VK.TAB },
      ...'qwertyuiop'.split('').map((char) => charKey(char)),
      charKey('[', '{'),
      charKey(']', '}'),
      charKey('\\', '|'),
    ],
  },
  {
    indent: 0,
    keys: [
      { label: 'Shift', action: 'shift', compact: '⇧' },
      ...'asdfghjkl'.split('').map((char) => charKey(char)),
      charKey(';', ':'),
      charKey("'", '"'),
      { label: 'Enter', action: 'key', vk: VK.ENTER, compact: '⏎' },
    ],
  },
  {
    indent: 40,
    keys: [
      ...'zxcvbnm'.split('').map((char) => charKey(char)),
      charKey(',', '<'),
      charKey('.', '>'),
      charKey('/', '?'),
    ],
  },
  {
    indent: 120,
    keys: [
      { label: 'Ctrl', action: 'modifier', vk: VK.CTRL },
      { label: 'Alt', action: 'modifier', vk: VK.ALT },
      { label: 'Win', action: 'modifier', vk: VK.WIN, compact: '⊞' },
      { label: 'Space', action: 'space', wide: true },
      { label: 'Left', action: 'key', vk: VK.LEFT, compact: '←' },
      { label: 'Right', action: 'key', vk: VK.RIGHT, compact: '→' },
      { label: 'Done', action: 'done', compact: 'OK' },
    ],
  },
]

// The PIN pad: digits only, three a row, with backspace on the left of the bottom row and Enter on
// the right. Nothing on it can put a letter into a field that only takes numbers.
const PIN_LAYOUT = [
  { indent: 0, keys: ['1', '2', '3'].map((char) => charKey(char)) },
  { indent: 0, keys: ['4', '5', '6'].map((char) => charKey(char)) },
  { indent: 0, keys: ['7', '8', '9'].map((char) => charKey(char)) },
  {
    indent: 0,
    keys: [
      { label: 'Bksp', action: 'backspace', compact: '⌫' },
      charKey('0'),
      { label: 'Enter', action: 'key', vk: VK.ENTER, compact: '⏎' },
    ],
  },
]

let mode = 'text'
let layout = TEXT_LAYOUT
let selectedRow = 0
let selectedCol = 0
let text = ''
let cursor = 0
let shift = false
let caps = false
let lastShiftAt = 0
let nintendo = false
const modifiers = new Set()
const keyEls = []

function applyHint() {
  if (mode === 'pin') hintEl.textContent = nintendo ? PIN_NINTENDO_HINT : PIN_HINT
  else hintEl.textContent = nintendo ? NINTENDO_HINT : NORMAL_HINT
}

function buildRows() {
  rowsEl.textContent = ''
  keyEls.length = 0
  for (const row of layout) {
    const rowEl = document.createElement('div')
    rowEl.className = 'row'
    rowEl.style.setProperty('--indent', `${row.indent}px`)
    const elements = []
    for (const key of row.keys) {
      const el = document.createElement('span')
      el.className = key.wide ? 'key action wide' : key.action !== 'char' ? 'key action' : 'key'
      const label = document.createElement('span')
      label.className = 'label'
      label.textContent = key.label
      el.append(label)
      if (key.shift) {
        const badge = document.createElement('span')
        badge.className = 'badge'
        badge.textContent = key.shift
        el.append(badge)
      }
      if (key.compact) {
        el.classList.add('compact-label')
        const compact = document.createElement('span')
        compact.className = 'compact'
        compact.textContent = key.compact
        el.append(compact)
      }
      rowEl.append(el)
      elements.push({ el, label })
    }
    rowsEl.append(rowEl)
    keyEls.push(elements)
  }
  rowsEl.classList.toggle('pin', mode === 'pin')
}

function shiftedChar(key) {
  if (key.shift) return shift ? key.shift : key.char
  return shift ? key.char.toUpperCase() : key.char
}

function render() {
  keyEls.forEach((row, rowIndex) => {
    row.forEach((entry, colIndex) => {
      const key = layout[rowIndex].keys[colIndex]
      entry.el.classList.toggle('selected', rowIndex === selectedRow && colIndex === selectedCol)
      entry.el.classList.toggle(
        'on',
        (key.action === 'modifier' && modifiers.has(key.vk)) || (key.action === 'shift' && (shift || caps)),
      )
      if (key.action === 'char' && /[a-z]/.test(key.char)) {
        entry.label.textContent = shift ? key.char.toUpperCase() : key.char
      }
    })
  })
  beforeEl.textContent = text.slice(0, cursor)
  afterEl.textContent = text.slice(cursor)
}

function insert(char) {
  text = text.slice(0, cursor) + char + text.slice(cursor)
  cursor += 1
}

function toggleShift() {
  const now = Date.now()
  const double = now - lastShiftAt <= SHIFT_TAP_MS
  lastShiftAt = now
  if (caps) {
    // Any tap while locked turns it off entirely.
    caps = false
    shift = false
  } else if (double) {
    caps = true
    shift = true
  } else {
    shift = !shift
  }
}

// A modifier combination runs a command instead of typing text, so nothing is previewed.
function command(vk) {
  api.combo(vk, [...modifiers])
  modifiers.clear()
}

function press(key) {
  switch (key.action) {
    case 'char': {
      if (modifiers.size && /[a-z0-9]/i.test(key.char)) {
        command(key.char.toUpperCase().charCodeAt(0))
      } else {
        const char = shiftedChar(key)
        api.type(char)
        insert(char)
        if (shift && !caps) shift = false
      }
      break
    }
    case 'key': {
      if (key.vk === VK.LEFT) cursor = Math.max(0, cursor - 1)
      else if (key.vk === VK.RIGHT) cursor = Math.min(text.length, cursor + 1)
      if (modifiers.size) command(key.vk)
      else api.key(key.vk)
      // Enter is the end of what was being typed, so it goes through and then the keyboard goes with
      // it: on the PIN pad that is the submit, and on the full grid it is Done without reaching for B.
      if (key.vk === VK.ENTER) api.close()
      break
    }
    case 'space':
      if (modifiers.size) command(VK.SPACE)
      else {
        api.type(' ')
        insert(' ')
      }
      break
    case 'backspace':
      api.key(VK.BACK)
      if (cursor > 0) {
        text = text.slice(0, cursor - 1) + text.slice(cursor)
        cursor -= 1
      }
      break
    case 'modifier':
      if (modifiers.has(key.vk)) modifiers.delete(key.vk)
      else modifiers.add(key.vk)
      break
    case 'shift':
      toggleShift()
      break
    case 'done':
      api.close()
      break
    default:
      break
  }
  render()
}

function move(rowDelta, colDelta) {
  const nextRow = Math.min(layout.length - 1, Math.max(0, selectedRow + rowDelta))
  selectedRow = nextRow
  selectedCol = Math.min(layout[nextRow].keys.length - 1, Math.max(0, selectedCol + colDelta))
  render()
}

// A fresh keyboard each time it opens: it is typing into a new, unknown context, not continuing a
// previous session.
function reset() {
  text = ''
  cursor = 0
  shift = false
  caps = false
  lastShiftAt = 0
  selectedRow = 0
  selectedCol = 0
  modifiers.clear()
  render()
}

const ACTIONS = {
  up: () => move(-1, 0),
  down: () => move(1, 0),
  left: () => move(0, -1),
  right: () => move(0, 1),
  accept: () => press(layout[selectedRow].keys[selectedCol]),
  backspace: () => press({ action: 'backspace' }),
  space: () => press({ action: 'space' }),
  shift: () => {
    toggleShift()
    render()
  },
  reset,
}

// The grid is drawn in the shell's own theme — palette, secondary, dim and font — so the host passes
// the prefs it saved and the theme module beside this page applies them exactly as every shell page
// does. The page's own width is the scale the host sized the window to.
function applyPrefs(prefs) {
  if (typeof window.applyNetShellTheme === 'function') window.applyNetShellTheme(prefs || {})
  applyScale()
}

function applyScale() {
  // The host sizes the window to the display's scale, so the page's own width is that scale: every
  // key is drawn in multiples of --ui and keeps its proportions on a 4K television.
  const scale = Math.max(1, Math.min(2.4, innerWidth / 880))
  document.documentElement.style.setProperty('--ui', scale.toFixed(3))
}

window.addEventListener('resize', applyScale, { passive: true })

if (api) {
  if (api.prefs) api.prefs().then(applyPrefs).catch(() => applyPrefs({}))
  if (api.onPrefs) api.onPrefs(applyPrefs)
  if (api.onHint) {
    api.onHint((value) => {
      nintendo = Boolean(value)
      applyHint()
    })
  }
  if (api.onMode) {
    api.onMode((value) => {
      const next = value === 'pin' ? 'pin' : 'text'
      if (next === mode) return
      mode = next
      layout = mode === 'pin' ? PIN_LAYOUT : TEXT_LAYOUT
      buildRows()
      reset()
      applyHint()
    })
  }
  api.onAction((action) => {
    const run = ACTIONS[action]
    if (run) run()
  })
}

buildRows()
applyHint()
applyScale()
render()
