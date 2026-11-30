import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { watchFolder } from './watch'

const scratch: string[] = []
afterEach(async () => {
  await Promise.all(scratch.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

async function until(condition: () => boolean, timeoutMs = 20_000): Promise<void> {
  const started = Date.now()
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error('waited too long')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

/**
 * The one place the system's own file watcher is used in a test. What a
 * watcher reports differs between macOS, Linux and Windows, and this is the
 * part of the client that most depends on it, so it is tried for real: a
 * folder on disk, nothing standing in for anything but Cloud.
 */
describe('watching a real folder', () => {
  async function watched() {
    const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'zn-cloud-watch-')))
    scratch.push(root)
    // There before the watch starts: a folder made later is picked up by the
    // system in its own time, and the run every minute covers that gap.
    await mkdir(path.join(root, 'Plans'))
    await mkdir(path.join(root, '.git'))
    const stop = new AbortController()
    let runs = 0
    const ending = watchFolder({
      root,
      stop: stop.signal,
      lockLost: () => false,
      hasRemoteChanges: async () => false,
      onError: () => 'retry',
      syncOnce: async () => {
        runs += 1
      },
      debounceMs: 50,
      // Long enough that only the watcher can be the reason for a second run.
      intervalMs: 10 * 60_000,
      remoteCheckMs: 10 * 60_000
    })
    await until(() => runs >= 1)
    // macOS hands a new watcher the changes made just before it started (the
    // two folders above), which is one more run. Let that pass, so that what
    // a test counts is what the test itself did.
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    return { root, stop, ending, runs: () => runs }
  }

  it('runs when a note is saved in a subfolder', async () => {
    const { root, stop, ending, runs } = await watched()
    const before = runs()

    await writeFile(path.join(root, 'Plans', 'Trip.md'), '# Trip\n')
    await until(() => runs() > before)

    stop.abort()
    expect(await ending).toBe('stopped')
  })

  it('does not run for a file that never syncs', async () => {
    const { root, stop, ending, runs } = await watched()
    const before = runs()

    await writeFile(path.join(root, '.git', 'index'), 'x')
    await new Promise((resolve) => setTimeout(resolve, 800))

    expect(runs()).toBe(before)
    stop.abort()
    expect(await ending).toBe('stopped')
  })
})
