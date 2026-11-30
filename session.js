'use strict'

// The frontend steps out of the way while a game runs. An emulator is started detached and takes
// the screen, so this window is minimized until that process is gone: nothing the grid draws can
// sit over the game, and the pad that drives the launcher's panel cannot also drive the grid behind
// it — a second launch out of a Resume press was exactly that.
//
// The emulator's pid is all there is to watch: the launch is detached on purpose, so no exit event
// ever arrives for it.

/** Whether a process is still there, which is how a session ends. */
function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: the process is there but not ours to signal, which still counts as running.
    return Boolean(error && error.code === 'EPERM')
  }
}

/**
 * The frontend is fullscreen by design, and a fullscreen window that was minimized does not always
 * come back that way — the flag usually survives a restore, but a display change or a restore that
 * lands mid-transition can leave the window sitting at the size it was restored at. So it is asked
 * for again, and once more shortly after if the first ask was swallowed.
 */
function ensureFullscreen(win, attempts = 1) {
  if (!win) return
  if (typeof win.isDestroyed === 'function' && win.isDestroyed()) return
  if (typeof win.isFullScreen !== 'function' || typeof win.setFullScreen !== 'function') return
  if (win.isFullScreen()) return
  win.setFullScreen(true)
  if (attempts > 1) setTimeout(() => ensureFullscreen(win, attempts - 1), 300)
}

/**
 * One game session at a time. `getWindow` hands over the frontend's window, `isAlive` answers whether
 * the emulator is still running, and the interval is the poll that notices it going.
 */
function createSession({ getWindow = () => null, isAlive = alive, intervalMs = 1000 } = {}) {
  let pid = 0
  let timer = null

  function end() {
    if (timer) clearInterval(timer)
    timer = null
    pid = 0
    const win = getWindow()
    if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return false
    if (win.isMinimized()) win.restore()
    if (!win.isVisible()) win.show()
    win.focus()
    ensureFullscreen(win, 2)
    return true
  }

  function start(next, { minimize = true } = {}) {
    const target = Number(next)
    if (!Number.isInteger(target) || target <= 0) return null
    if (timer) clearInterval(timer)
    pid = target
    const win = getWindow()
    if (minimize && win && !(typeof win.isDestroyed === 'function' && win.isDestroyed()) && win.isVisible()) {
      win.minimize()
    }
    timer = setInterval(() => {
      if (isAlive(pid)) return
      end()
    }, intervalMs)
    return target
  }

  function watching() {
    return pid
  }

  return { start, end, watching }
}

module.exports = { createSession, alive, ensureFullscreen }
