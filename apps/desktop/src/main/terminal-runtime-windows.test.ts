/**
 * The Windows layout of the managed CLI (#1141), exercised on any host: the
 * runtime only branches on the platform it is given, and a shell script named
 * zn.exe stands in for the real executable (it runs on macOS and Linux, which
 * is where this suite runs; Windows itself is checked by hand on a VM).
 */
import { mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import os from 'node:os'
import { afterEach, describe, expect, it } from 'vitest'
import {
  installTerminalUpdate,
  prepareTerminalRuntime,
  readActiveTerminalRuntime,
  windowsLauncherDir,
} from './terminal-runtime'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const fakeZn = (version: string) =>
  `#!/bin/sh\nif [ "$1" = --desktop-integration ]; then\n  echo '{"protocol":1,"version":"${version}"}'\n  exit\nfi\necho run\n`
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')

async function fixture(version = '1.0.0') {
  const root = await mkdtemp(path.join(os.tmpdir(), 'zn windows '))
  roots.push(root)
  const bundleDir = path.join(root, 'resources', 'zn-cli')
  await mkdir(bundleDir, { recursive: true })
  await writeFile(path.join(bundleDir, 'zn.exe'), fakeZn(version), { mode: 0o755 })
  await writeFile(
    path.join(bundleDir, 'manifest.json'),
    JSON.stringify({ schemaVersion: 1, protocol: 1, version, platform: 'win32', arch: 'x64' }),
  )
  return {
    bundleDir,
    userData: path.join(root, 'user data'),
    platform: 'win32',
    arch: 'x64',
    legacyCommand: [],
    appPath: 'C:\\Program Files\\ZenNotes\\ZenNotes.exe',
  }
}

describe.skipIf(process.platform === 'win32')('the Windows layout of the managed CLI', () => {
  it('keeps a real zn.exe in cli/bin with the marker zn reads, behind a current.json pointer', async () => {
    const options = await fixture()
    const runtime = await prepareTerminalRuntime(options)
    const bin = windowsLauncherDir(options.userData)
    expect(runtime?.launcherPath).toBe(path.join(bin, 'zn.exe'))
    expect(runtime?.version).toBe('1.0.0')

    // The launcher is a byte-for-byte copy of the active version, not a script.
    const launcher = await readFile(path.join(bin, 'zn.exe'))
    expect(sha(launcher)).toBe(sha(fakeZn('1.0.0')))
    expect(JSON.parse(await readFile(path.join(bin, 'zn.desktop.json'), 'utf8'))).toEqual({
      schemaVersion: 1,
      appPath: 'C:\\Program Files\\ZenNotes\\ZenNotes.exe',
    })

    // No symlink: the active version is named by a pointer file.
    const runtimeRoot = path.join(options.userData, 'cli', 'terminal')
    const pointer = JSON.parse(await readFile(path.join(runtimeRoot, 'current.json'), 'utf8'))
    expect(pointer.schemaVersion).toBe(1)
    expect(await readdir(path.join(runtimeRoot, 'versions'))).toEqual([pointer.version])
    expect(await readdir(runtimeRoot)).not.toContain('current')

    expect(await readActiveTerminalRuntime(options.userData, 'win32')).toMatchObject({
      version: '1.0.0',
      launcherPath: path.join(bin, 'zn.exe'),
    })
  })

  it('moves a running zn.exe aside to update it, and keeps the app path when an update knows none', async () => {
    const options = await fixture()
    await prepareTerminalRuntime(options)
    const bin = windowsLauncherDir(options.userData)
    const updated = await installTerminalUpdate({
      userData: options.userData,
      bytes: Buffer.from(fakeZn('1.1.0')),
      version: '1.1.0',
      protocol: 1,
      platform: 'win32',
      arch: 'x64',
    })
    expect(updated.version).toBe('1.1.0')
    expect(sha(await readFile(path.join(bin, 'zn.exe')))).toBe(sha(fakeZn('1.1.0')))
    expect(JSON.parse(await readFile(path.join(bin, 'zn.desktop.json'), 'utf8')).appPath).toBe(
      'C:\\Program Files\\ZenNotes\\ZenNotes.exe',
    )
    // The replaced copy was swept (nothing was running it here).
    expect((await readdir(bin)).sort()).toEqual(['zn.desktop.json', 'zn.exe'])
    // An older bundle at the next launch does not move it back.
    const again = await prepareTerminalRuntime(options)
    expect(again?.version).toBe('1.1.0')
  })

  it('refuses a zn.exe in cli/bin without the ZenNotes marker', async () => {
    const options = await fixture()
    const bin = windowsLauncherDir(options.userData)
    await mkdir(bin, { recursive: true })
    await writeFile(path.join(bin, 'zn.exe'), 'someone else')
    await expect(prepareTerminalRuntime(options)).rejects.toThrow(/not a managed ZenNotes launcher/)
  })

  it('treats a damaged pointer as no active version, and staging repairs it', async () => {
    const options = await fixture()
    await prepareTerminalRuntime(options)
    const pointer = path.join(options.userData, 'cli', 'terminal', 'current.json')
    await writeFile(pointer, JSON.stringify({ schemaVersion: 1, version: '../escape' }))
    expect(await readActiveTerminalRuntime(options.userData, 'win32')).toBeNull()
    const repaired = await prepareTerminalRuntime(options)
    expect(repaired?.version).toBe('1.0.0')
    expect(await readActiveTerminalRuntime(options.userData, 'win32')).not.toBeNull()
  })

  it('leaves macOS and Linux on the symlink and shell launcher', async () => {
    const options = await fixture()
    await rename(path.join(options.bundleDir, 'zn.exe'), path.join(options.bundleDir, 'zn'))
    await writeFile(
      path.join(options.bundleDir, 'manifest.json'),
      JSON.stringify({ schemaVersion: 1, protocol: 1, version: '1.0.0', platform: 'linux', arch: 'x64' }),
    )
    const runtime = await prepareTerminalRuntime({ ...options, platform: 'linux' })
    expect(runtime?.launcherPath).toBe(path.join(options.userData, 'cli', 'zn'))
    expect((await readFile(runtime!.launcherPath, 'utf8')).startsWith('#!/bin/sh\n')).toBe(true)
  })
})
