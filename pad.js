'use strict'

// SDL3, the same bindings NetShell's own pointer and controller bridge use, read here for one job:
// turning a pad into a few navigation events so the frontend never needs a keyboard or a mouse.
//
// The three lessons from the launcher's gamepad bridge apply here too: SDL has to be given the
// controller database for non-Xbox pads, its device list goes stale when a pad comes back from
// hiding, and a pad plugged in after start-up is not always listed. So no pad means the list is
// re-read, and the pad is opened once and kept open while it answers.

const path = require('node:path')
const koffi = require('koffi')

const VENDOR = path.join(__dirname, 'vendor')
const DB = path.join(VENDOR, 'GameControllerDB', 'gamecontrollerdb.txt')
const SDL_INIT_GAMEPAD = 0x2000

// SDL3's gamepad button order.
const BUTTON = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  BACK: 4,
  GUIDE: 5,
  START: 6,
  DPAD_UP: 11,
  DPAD_DOWN: 12,
  DPAD_LEFT: 13,
  DPAD_RIGHT: 14,
}
const AXIS_X = 0
const AXIS_Y = 1
const DEADZONE = 0.55
const POLL_MS = 60
const FIRST_REPEAT_MS = 400
const REPEAT_MS = 120

let api = null
let pad = null
let timer = null
let closed = false // SDL was shut down, so load() must not hand out a dead table
let held = { direction: '', since: 0, last: 0 }

function load() {
  if (api) return api
  const sdl = koffi.load(path.join(VENDOR, 'SDL3.dll'))
  api = {
    init: sdl.func('uint8 SDL_Init(uint32 flags)'),
    quit: sdl.func('void SDL_Quit()'),
    mappings: sdl.func('int SDL_AddGamepadMappingsFromFile(const char *file)'),
    list: sdl.func('void *SDL_GetGamepads(int *count)'),
    open: sdl.func('void *SDL_OpenGamepad(int32 instance)'),
    close: sdl.func('void SDL_CloseGamepad(void *gamepad)'),
    name: sdl.func('const char *SDL_GetGamepadName(void *gamepad)'),
    axis: sdl.func('int16 SDL_GetGamepadAxis(void *gamepad, int axis)'),
    button: sdl.func('uint8 SDL_GetGamepadButton(void *gamepad, int button)'),
  }
  try {
    api.mappings(DB)
  } catch {
    // No mapping file: Xbox-style pads still work, others fall back to SDL's own guess.
  }
  if (!api.init(SDL_INIT_GAMEPAD)) return null
  return api
}

function shutdown() {
  if (!api || closed) return
  closed = true
  try {
    if (pad) api.close(pad)
  } catch {
    // a pad that is already gone needs no closing
  }
  pad = null
  try {
    api.quit()
  } catch {
    // nothing left to shut down
  }
}

// The first pad SDL lists, opened once and re-opened only when it stops answering.
function findPad(n = load()) {
  if (!n) return null
  if (pad) return pad
  try {
    const count = [0]
    const list = n.list(count)
    if (!list || count[0] === 0) return null
    const instances = koffi.decode(list, 'int32', Math.min(count[0], 8))
    const first = Array.isArray(instances) ? instances[0] : instances
    if (!first) return null
    pad = n.open(first)
  } catch {
    pad = null
  }
  return pad
}

function directionOf(n, current) {
  try {
    const x = n.axis(current, AXIS_X) / 32767
    const y = n.axis(current, AXIS_Y) / 32767
    if (n.button(current, BUTTON.DPAD_LEFT) || x < -DEADZONE) return 'left'
    if (n.button(current, BUTTON.DPAD_RIGHT) || x > DEADZONE) return 'right'
    if (n.button(current, BUTTON.DPAD_UP) || y < -DEADZONE) return 'up'
    if (n.button(current, BUTTON.DPAD_DOWN) || y > DEADZONE) return 'down'
  } catch {
    // the pad went away mid-poll: it will be re-opened
  }
  return ''
}

function edge(n, current, button) {
  try {
    return Boolean(n.button(current, button))
  } catch {
    return false
  }
}

/**
 * Calls onEvent({ type, direction }) while a pad is attached:
 *   nav     a direction was pushed, then repeated while held
 *   confirm A
 *   back    B or Back
 *   menu    Start
 */
function start(onEvent) {
  const handler = typeof onEvent === 'function' ? onEvent : () => {}
  if (timer) return { running: true }
  const tick = () => {
    const n = findPad()
    if (!n) {
      held = { direction: '', since: 0, last: 0 }
      return
    }
    const current = pad
    const direction = directionOf(n, current)
    const now = Date.now()
    if (direction !== held.direction) {
      held = { direction, since: now, last: now }
      if (direction) handler({ type: 'nav', direction })
    } else if (direction && now - held.since >= FIRST_REPEAT_MS && now - held.last >= REPEAT_MS) {
      held.last = now
      handler({ type: 'nav', direction })
    }
    if (edge(n, current, BUTTON.A)) handler({ type: 'confirm' })
    if (edge(n, current, BUTTON.B) || edge(n, current, BUTTON.BACK)) handler({ type: 'back' })
    if (edge(n, current, BUTTON.START)) handler({ type: 'menu' })
  }
  timer = setInterval(tick, POLL_MS)
  return { running: true }
}

function stop() {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  held = { direction: '', since: 0, last: 0 }
  shutdown()
}

/** What a pad reports right now, for the smoke run: null when there is none. */
function read() {
  const n = findPad()
  if (!n) return null
  const current = pad
  try {
    return {
      name: String(n.name(current) || 'Controller'),
      x: n.axis(current, AXIS_X),
      y: n.axis(current, AXIS_Y),
      buttons: [BUTTON.A, BUTTON.B, BUTTON.X, BUTTON.Y].filter((button) => n.button(current, button)),
    }
  } catch {
    return null
  }
}

module.exports = { start, stop, read }
