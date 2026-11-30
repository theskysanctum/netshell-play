'use strict'

// Navigation from the controller NetShell is already holding.
//
// This program cannot read the pad itself: NetShell's SDL3 keeps it open and HidHide can hide it
// from every other process, so SDL_GetGamepads comes back empty in here even while the launcher is
// reading the very same pad. So the launcher publishes the samples it reads (electron/pad-feed.js)
// on a loopback socket, and this file turns them into the few navigation events the frontend needs.
// SDL3 stays as the fallback for a frontend started on its own, with no NetShell to share with,
// which is the case its controller database and mapping file are vendored for.

const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')

// koffi belongs to the fallback alone, and it is a native module a fresh checkout may not have yet.
// Loading it up here would stop the whole program on a missing module, when the launcher's feed is
// the only source navigation needs; so it is asked for when the fallback is actually used, and a
// copy that is not there leaves the fallback off instead of the program broken.
let ffi = null
function koffi() {
  if (ffi === null) {
    try {
      ffi = require('koffi')
    } catch {
      ffi = false
    }
  }
  return ffi || null
}

const FEED_TICK_MS = 33 // follows the launcher's own feed rate
const FEED_STALE_MS = 500 // three missed feeds and the feed is treated as gone
const FEED_RETRY_MS = 2000
// Where the launcher publishes its port and token; the environment variable exists so a harness can
// stand a fake feed up without a launcher running.
const FEED_FILE = process.env.NETSHELL_PAD_FEED || ''

const VENDOR = path.join(__dirname, 'vendor')
const DB = path.join(VENDOR, 'GameControllerDB', 'gamecontrollerdb.txt')
const SDL_INIT_GAMEPAD = 0x2000

// SDL3's gamepad button order, which the launcher's samples use as well.
const BUTTON = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  BACK: 4,
  GUIDE: 5,
  START: 6,
  LEFT_SHOULDER: 9,
  RIGHT_SHOULDER: 10,
  DPAD_UP: 11,
  DPAD_DOWN: 12,
  DPAD_LEFT: 13,
  DPAD_RIGHT: 14,
}
const AXIS_X = 0
const AXIS_Y = 1
// The triggers, as SDL reports them: 0 from released, 32767 when fully pulled.
const AXIS_L2 = 4
const AXIS_R2 = 5
const DEADZONE = 0.55
// Half of a trigger's travel is the press, and it lets go well below that, so a trigger resting at a
// few percent does not chatter the letter rail.
const TRIGGER_ON = 0.5
const TRIGGER_OFF = 0.18
const FIRST_REPEAT_MS = 400
const REPEAT_MS = 120

let feed = null // the open pipe
let feedRetry = null
let feedBuffer = ''
let feedSample = null
let feedAt = 0
let stopped = true

let api = null
let pad = null
let timer = null
let closed = false // SDL was shut down, so load() must not hand out a dead table
let held = { direction: '', since: 0, last: 0 }
let pressed = { confirm: false, back: false, menu: false, previous: false, next: false, triggerLeft: false, triggerRight: false }
let reported = '' // the pad name the page was last told about, so the footer does not wait 5 s

//
// The launcher's feed
//

function fresh(now = Date.now()) {
  return Boolean(feedSample) && now - feedAt < FEED_STALE_MS
}

function onLine(text) {
  const trimmed = text.trim()
  if (!trimmed) return
  try {
    feedSample = JSON.parse(trimmed)
    feedAt = Date.now()
  } catch {
    // a partial or garbled line is dropped; the next one carries a whole sample
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM means the process is there but not ours to signal, which still counts as running.
    return Boolean(error && error.code === 'EPERM')
  }
}

function feedFile() {
  if (FEED_FILE) return FEED_FILE
  // The same app data folder every program in the family reads its shared files from.
  const { app } = require('electron')
  return path.join(app.getPath('appData'), 'netshell', 'pad-feed.json')
}

function retrySoon() {
  if (stopped || feedRetry) return
  feedRetry = setTimeout(again, FEED_RETRY_MS)
}

function connect() {
  if (stopped || feed) return
  let published = null
  try {
    published = JSON.parse(fs.readFileSync(feedFile(), 'utf8'))
  } catch {
    // NetShell is not running, or has not published its feed yet.
  }
  const port = Number(published && published.port)
  const token = String((published && published.token) || '')
  const owner = Number(published && published.pid)
  // A launcher that was killed rather than quit leaves its file behind; the port in it is nobody's
  // now, so wait for the next launcher to publish instead of knocking on a stranger's door.
  if (!port || !token || (owner && !alive(owner))) {
    retrySoon()
    return
  }
  feedBuffer = ''
  const socket = net.connect(port, '127.0.0.1')
  feed = socket
  socket.setEncoding('utf8')
  socket.setNoDelay(true)
  socket.on('connect', () => socket.write(`${token}\n`))
  socket.on('data', (chunk) => {
    feedBuffer += chunk
    const lines = feedBuffer.split('\n')
    feedBuffer = lines.pop() || ''
    for (const text of lines) onLine(text)
  })
  socket.on('error', () => {}) // no launcher running yet, or it quit: retried below
  socket.on('close', () => {
    if (feed === socket) feed = null
    feedSample = null
    feedAt = 0
    retrySoon()
  })
}

function again() {
  feedRetry = null
  connect()
}

function closeFeed() {
  if (feedRetry) {
    clearTimeout(feedRetry)
    feedRetry = null
  }
  const socket = feed
  feed = null
  feedSample = null
  feedAt = 0
  if (socket) {
    try {
      socket.destroy()
    } catch {
      // already closed
    }
  }
}

//
// The fallback reader, for a frontend running without NetShell
//

function load() {
  if (api) return api
  const ffi = koffi()
  if (!ffi) return null
  const sdl = ffi.load(path.join(VENDOR, 'SDL3.dll'))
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
    const instances = koffi().decode(list, 'int32', Math.min(count[0], 8))
    const first = Array.isArray(instances) ? instances[0] : instances
    if (!first) return null
    pad = n.open(first)
  } catch {
    pad = null
  }
  return pad
}

//
// Both sources answer the same question: which way is pushed, which buttons are down
//

function fromButtons(buttons, axes) {
  const x = (axes[AXIS_X] || 0) / 32767
  const y = (axes[AXIS_Y] || 0) / 32767
  let direction = ''
  if (buttons[BUTTON.DPAD_LEFT] || x < -DEADZONE) direction = 'left'
  else if (buttons[BUTTON.DPAD_RIGHT] || x > DEADZONE) direction = 'right'
  else if (buttons[BUTTON.DPAD_UP] || y < -DEADZONE) direction = 'up'
  else if (buttons[BUTTON.DPAD_DOWN] || y > DEADZONE) direction = 'down'
  return {
    direction,
    confirm: Boolean(buttons[BUTTON.A]),
    back: Boolean(buttons[BUTTON.B]) || Boolean(buttons[BUTTON.BACK]),
    menu: Boolean(buttons[BUTTON.START]),
    // L1/R1: the platform axis, which used to be left and right on the d-pad.
    previous: Boolean(buttons[BUTTON.LEFT_SHOULDER]),
    next: Boolean(buttons[BUTTON.RIGHT_SHOULDER]),
    // L2/R2 as levels rather than buttons: the edge that moves the letter rail is worked out in
    // tick(), where the trigger's last state is known and the press can have a little hysteresis.
    triggerLeft: Math.max(0, (axes[AXIS_L2] || 0) / 32767),
    triggerRight: Math.max(0, (axes[AXIS_R2] || 0) / 32767),
  }
}

/** Whether a trigger counts as pulled this tick, given whether it counted as pulled last tick. */
function triggerDown(level, held) {
  const value = Number(level) || 0
  return held ? value > TRIGGER_OFF : value > TRIGGER_ON
}

function readFallback() {
  const n = load()
  const current = findPad(n)
  if (!n || !current) return null
  try {
    const buttons = []
    for (const index of Object.values(BUTTON)) buttons[index] = n.button(current, index)
    const axes = [0, 0, 0, 0, 0, 0]
    axes[AXIS_X] = n.axis(current, AXIS_X)
    axes[AXIS_Y] = n.axis(current, AXIS_Y)
    // Only the triggers are wanted alongside the sticks; the right stick's axes are left at zero.
    axes[AXIS_L2] = n.axis(current, AXIS_L2)
    axes[AXIS_R2] = n.axis(current, AXIS_R2)
    return { name: String(n.name(current) || 'Controller'), source: 'sdl', ...fromButtons(buttons, axes) }
  } catch {
    return null
  }
}

/** The pad as it stands this tick, or null when neither source has one. */
function input() {
  if (fresh()) {
    if (!feedSample.connected) return null
    return {
      name: feedSample.name || 'Controller',
      source: 'launcher',
      // The launcher says when a game or an emulator it started has taken the pad, and when its own
      // panel is up. Those samples are that program's input as well, so they must not steer this
      // frontend behind it — a Resume press in the panel must not also land on the grid.
      owner: Boolean(feedSample.owner),
      panel: Boolean(feedSample.panel),
      // Only the launcher can read the pad, so the GUID an emulator names it by comes from there too.
      guid: String(feedSample.guid || ''),
      ...fromButtons(feedSample.buttons || [], feedSample.axes || []),
    }
  }
  // The feed is not answering: either NetShell is not running or it quit, so try the pad directly.
  return readFallback()
}

function tick(handler) {
  const now = Date.now()
  const current = input()
  // The launcher says when a pad owner is the window in front — a game or an emulator started from
  // here — and when NetShell's own panel is up, and in both cases the samples belong to that program,
  // not to this frontend behind it. This window's own focus is deliberately not consulted: overlays
  // such as the Game Bar take it without the user going anywhere, and an emulator left open behind
  // the frontend kept navigation dead. The state below is followed either way, so the first press
  // after coming back is not a stale edge.
  const send = current && !current.owner && !current.panel ? handler : null
  // The footer follows the pad as it comes and goes, rather than on the page's own slow poll.
  if ((current ? current.name : '') !== reported) {
    reported = current ? current.name : ''
    if (send) send({ type: 'pad', name: reported })
  }
  if (!current) {
    held = { direction: '', since: 0, last: 0 }
    pressed = { confirm: false, back: false, menu: false, previous: false, next: false, triggerLeft: false, triggerRight: false }
    return
  }
  const direction = current.direction
  if (direction !== held.direction) {
    held = { direction, since: now, last: now }
    if (direction && send) send({ type: 'nav', direction })
  } else if (direction && now - held.since >= FIRST_REPEAT_MS && now - held.last >= REPEAT_MS) {
    held.last = now
    if (send) send({ type: 'nav', direction })
  }
  // Edges, not levels: a sample arrives every 33 ms and holding A must not launch a game 30 times
  // a second.
  if (current.confirm && !pressed.confirm && send) send({ type: 'confirm' })
  if (current.back && !pressed.back && send) send({ type: 'back' })
  if (current.menu && !pressed.menu && send) send({ type: 'menu' })
  if (current.previous && !pressed.previous && send) send({ type: 'shoulder', direction: 'left' })
  if (current.next && !pressed.next && send) send({ type: 'shoulder', direction: 'right' })
  // The triggers are the letter rail: L2 steps back through the letters, R2 forward. Edges only, so
  // a trigger held down moves one letter rather than running the whole alphabet.
  const triggerLeft = triggerDown(current.triggerLeft, pressed.triggerLeft)
  const triggerRight = triggerDown(current.triggerRight, pressed.triggerRight)
  if (triggerLeft && !pressed.triggerLeft && send) send({ type: 'trigger', direction: 'left' })
  if (triggerRight && !pressed.triggerRight && send) send({ type: 'trigger', direction: 'right' })
  pressed = {
    confirm: current.confirm,
    back: current.back,
    menu: current.menu,
    previous: current.previous,
    next: current.next,
    triggerLeft,
    triggerRight,
  }
}

/**
 * Calls onEvent({ type, direction }) while a pad is reachable:
 *   pad     which pad appeared or went away, as { type: 'pad', name }
 *   nav     a direction was pushed, then repeated while held
 *   confirm A
 *   back    B or Back
 *   menu    Start
 *   shoulder  L1 (left) or R1 (right): the platform axis
 *   trigger   L2 / LT (left) or R2 / RT (right): the letter rail, and the only control it has
 *
 * Navigation is held back only while the launcher's feed says a pad owner is the window in front —
 * a game or an emulator started from here — since those samples are that program's input as well.
 */
function start(onEvent) {
  const handler = typeof onEvent === 'function' ? onEvent : () => {}
  if (timer) return { running: true }
  stopped = false
  connect()
  timer = setInterval(() => tick(handler), FEED_TICK_MS)
  return { running: true }
}

function stop() {
  stopped = true
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  closeFeed()
  held = { direction: '', since: 0, last: 0 }
  pressed = { confirm: false, back: false, menu: false, previous: false, next: false, triggerLeft: false, triggerRight: false }
  reported = ''
  shutdown()
}

/** What a pad reports right now, for the smoke run: null when there is none. */
function read() {
  const current = input()
  if (!current) return null
  return {
    name: current.name,
    source: current.source,
    guid: current.guid || '',
    panel: Boolean(current.panel),
    owner: Boolean(current.owner),
    direction: current.direction,
    confirm: current.confirm,
    back: current.back,
    menu: current.menu,
    previous: current.previous,
    next: current.next,
    triggerLeft: Number(current.triggerLeft) || 0,
    triggerRight: Number(current.triggerRight) || 0,
  }
}

module.exports = { start, stop, read }
