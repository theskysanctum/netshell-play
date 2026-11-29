'use strict'

// RetroArch cores as files.
//
// Batocera's table names a libretro core for each platform, but a stock RetroArch can have an empty
// cores folder — this machine's does — so "wired" is not the same as "can play". Rather than ask which
// emulator to use, the program follows the table and the first time a platform is actually played it
// fetches that platform's core from libretro's buildbot into RetroArch's own cores folder. Nothing is
// downloaded until a game is started, and a core that is already there is never touched.

const fs = require('node:fs')
const https = require('node:https')
const os = require('node:os')
const path = require('node:path')
const zlib = require('node:zlib')

const BUILD = 'https://buildbot.libretro.com/nightly/windows/x86_64/latest'
const REDIRECTS = 4
const TIMEOUT_MS = 120000

function coreFile(core) {
  return `${core}_libretro.dll`
}

function corePath(retroArch, core) {
  return path.join(retroArch.installDir, 'cores', coreFile(core))
}

function hasCore(retroArch, core) {
  try {
    const stat = fs.statSync(corePath(retroArch, core))
    return stat.isFile() && stat.size > 0
  } catch {
    return false
  }
}

/**
 * The first DLL inside a zip, inflated. Buildbot's archives hold one and nothing else worth reading;
 * sizes come from the central directory, so a streamed entry with no sizes in its local header still
 * unpacks.
 */
function dllFromZip(buffer) {
  const END = 0x06054b50
  let end = -1
  for (let at = buffer.length - 22; at >= 0 && at >= buffer.length - 66000; at -= 1) {
    if (buffer.readUInt32LE(at) === END) {
      end = at
      break
    }
  }
  if (end < 0) throw new Error('the file is not a zip archive')

  const count = buffer.readUInt16LE(end + 10)
  let offset = buffer.readUInt32LE(end + 16)
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('the zip has a broken directory')
    const method = buffer.readUInt16LE(offset + 10)
    const packed = buffer.readUInt32LE(offset + 20)
    const nameLength = buffer.readUInt16LE(offset + 28)
    const extraLength = buffer.readUInt16LE(offset + 30)
    const commentLength = buffer.readUInt16LE(offset + 32)
    const localOffset = buffer.readUInt32LE(offset + 42)
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength)

    if (name.toLowerCase().endsWith('.dll')) {
      if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('the zip has a broken entry')
      const start = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28)
      const data = buffer.subarray(start, start + packed)
      return method === 0 ? Buffer.from(data) : zlib.inflateRawSync(data)
    }

    offset += 46 + nameLength + extraLength + commentLength
  }
  throw new Error('the archive holds no core')
}

function download(url, redirects = REDIRECTS) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { headers: { 'user-agent': 'NetShell Play' } }, (response) => {
      const status = response.statusCode || 0
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume()
        if (redirects <= 0) reject(new Error('too many redirects'))
        else resolve(download(new URL(response.headers.location, url).toString(), redirects - 1))
        return
      }
      if (status !== 200) {
        response.resume()
        reject(new Error(`libretro answered ${status}`))
        return
      }
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => resolve(Buffer.concat(chunks)))
      response.on('error', reject)
    })
    request.on('error', reject)
    request.setTimeout(TIMEOUT_MS, () => request.destroy(new Error('the download timed out')))
  })
}

/** Makes sure that core is in that RetroArch's cores folder, downloading it only when it is missing. */
async function ensureCore(retroArch, core) {
  if (!retroArch || !core) throw new Error('There is no RetroArch to put a core in.')
  const target = corePath(retroArch, core)
  if (hasCore(retroArch, core)) return target

  let archive
  try {
    archive = await download(`${BUILD}/${coreFile(core)}.zip`)
  } catch (error) {
    throw new Error(`The ${core} core could not be downloaded: ${(error && error.message) || error}`)
  }

  let dll
  try {
    dll = dllFromZip(archive)
  } catch (error) {
    throw new Error(`The ${core} core archive could not be read: ${(error && error.message) || error}`)
  }

  fs.mkdirSync(path.dirname(target), { recursive: true })
  const partial = `${target}.part`
  fs.writeFileSync(partial, dll)
  fs.renameSync(partial, target)
  return target
}

module.exports = { BUILD, coreFile, corePath, hasCore, ensureCore, download, dllFromZip }
