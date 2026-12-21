// Run on each Linux release runner against the files about to be uploaded.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { createReadStream, readFileSync, statSync } = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { Arch } = require('electron-builder')
const { getAppImageTools } = require('app-builder-lib/out/toolsets/linux')
const { appImageMetadata } = require('./build-linux.cjs')
const { build, version } = require('../package.json')

const dist = path.resolve(__dirname, '../../../dist')
const arch = process.env.APPIMAGE_ARCH || process.arch
const { entry, update, filename } = appImageMetadata(arch)
const image = path.join(dist, filename)

test('each architecture tracks only its own release assets across versions', () => {
  for (const [cpu, suffix, machine] of [['x64', 'x86_64', 'x86_64'], ['arm64', 'arm64', 'aarch64']]) {
    const next = appImageMetadata(cpu, '9.8.7')
    assert.equal(next.filename, 'ZenNotes-9.8.7-linux-' + suffix + '.AppImage')
    assert.equal(next.entry['X-AppImage-Version'], '9.8.7')
    assert.equal(next.entry['X-AppImage-Arch'], machine)
    assert.equal(next.update, 'gh-releases-zsync|ZenNotes|zennotes|latest|ZenNotes-*-linux-' + suffix + '.AppImage.zsync')
    assert.equal(next.update, appImageMetadata(cpu).update)
  }
})

test('the packaged runtime and desktop file identify this release', async () => {
  const info = execFileSync('readelf', ['-p', '.upd_info', image], { encoding: 'utf8' })
  assert.ok(info.trim().endsWith(update))
  const { runtime } = await getAppImageTools(build.toolsets.appimage, Arch[arch])
  const desktop = execFileSync('unsquashfs', [
    '-offset', String(statSync(runtime).size), '-cat', image, 'ZenNotes.desktop'
  ], { encoding: 'utf8' }).split('\n')
  assert.equal(entry['X-AppImage-Version'], version)
  for (const [key, value] of Object.entries(entry)) assert.ok(desktop.includes(key + '=' + value), key)
})

// #1179: the legacy runtime loaded libfuse.so.2 at every launch (and libz.so on
// arm64), so the AppImage would not start on a system without them.
test('the runtime needs no library from the system', () => {
  const headers = execFileSync('readelf', ['-lW', image], { encoding: 'utf8' })
  assert.match(headers, /\bLOAD\b/)
  assert.doesNotMatch(headers, /\bINTERP\b/)
  const dynamic = execFileSync('readelf', ['-dW', image], { encoding: 'utf8' })
  assert.doesNotMatch(dynamic, /\(NEEDED\)/)
})

test('zsync and the built-in updater cover the same final bytes', async () => {
  const sha1 = createHash('sha1')
  const sha512 = createHash('sha512')
  for await (const chunk of createReadStream(image)) {
    sha1.update(chunk)
    sha512.update(chunk)
  }
  const control = readFileSync(image + '.zsync')
  const end = control.indexOf('\n\n')
  assert.ok(end > 0 && control.length > end + 2)
  const header = control.toString('ascii', 0, end).split('\n')
  assert.ok(header.includes('Filename: ' + filename))
  assert.ok(header.includes('URL: ' + filename))
  assert.ok(header.includes('Length: ' + statSync(image).size))
  assert.ok(header.includes('SHA-1: ' + sha1.digest('hex')))
  const feed = readFileSync(path.join(dist, arch === 'arm64' ? 'latest-linux-arm64.yml' : 'latest-linux.yml'), 'utf8')
  assert.ok(feed.includes('url: ' + filename))
  assert.ok(feed.includes('sha512: ' + sha512.digest('base64')))
})
