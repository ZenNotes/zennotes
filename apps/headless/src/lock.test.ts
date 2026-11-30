import { mkdtemp, readFile, rm, stat, writeFile, utimes } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { acquireFolderLock, currentHolder, lockPath, type LockRecord } from './lock'

const scratch: string[] = []
afterEach(async () => {
  await Promise.all(scratch.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

async function locksDir(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'zn-cloud-locks-'))
  scratch.push(directory)
  return directory
}

async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
  const started = Date.now()
  while (!(await condition())) {
    if (Date.now() - started > 5_000) throw new Error('waited too long')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

const ROOT = '/vaults/notes'
const base = { root: ROOT, command: 'sync', settleMs: 0, hostname: 'box' }

/** Another run's lock, last heard from `silentForMs` ago. */
async function plant(dir: string, record: Partial<LockRecord>, silentForMs = 0): Promise<void> {
  await writeFile(
    lockPath(dir, ROOT),
    JSON.stringify({
      token: 'someone-else',
      pid: 4242,
      hostname: 'box',
      command: 'sync --watch',
      root: ROOT,
      started_at: new Date().toISOString(),
      ...record
    })
  )
  const heard = new Date(Date.now() - silentForMs)
  await utimes(lockPath(dir, ROOT), heard, heard)
}

describe('the folder lock', () => {
  it('is held by one run at a time and names the holder to the other', async () => {
    const dir = await locksDir()
    const first = await acquireFolderLock({ ...base, locksDir: dir, command: 'sync --watch', pid: 111, isAlive: () => true })

    await expect(acquireFolderLock({ ...base, locksDir: dir, isAlive: () => true })).rejects.toMatchObject({
      code: 'FOLDER_BUSY',
      message: expect.stringContaining('zn-cloud sync --watch (process 111')
    })

    await first.release()
    const second = await acquireFolderLock({ ...base, locksDir: dir })
    await second.release()
    await expect(readFile(lockPath(dir, ROOT), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('does not get in the way of another folder', async () => {
    const dir = await locksDir()
    const first = await acquireFolderLock({ ...base, locksDir: dir })
    const other = await acquireFolderLock({ ...base, locksDir: dir, root: '/vaults/other' })

    await first.release()
    await other.release()
  })

  it('takes over from a run on this machine whose process is gone', async () => {
    const dir = await locksDir()
    await plant(dir, { pid: 4242 })

    const lock = await acquireFolderLock({ ...base, locksDir: dir, isAlive: (pid) => pid !== 4242 })

    expect(lock.lost()).toBe(false)
    await lock.release()
  })

  it('waits for a run on another machine until it has been silent too long', async () => {
    const dir = await locksDir()
    // Another machine's process id means nothing here: only its silence does.
    await plant(dir, { hostname: 'elsewhere' }, 30_000)

    await expect(
      acquireFolderLock({ ...base, locksDir: dir, staleMs: 60_000, isAlive: () => false })
    ).rejects.toMatchObject({ code: 'FOLDER_BUSY', message: expect.stringContaining('on elsewhere') })

    const lock = await acquireFolderLock({ ...base, locksDir: dir, staleMs: 10_000, isAlive: () => false })
    await lock.release()
  })

  it('treats a live process that stopped saying so as gone', async () => {
    const dir = await locksDir()
    await plant(dir, {}, 10 * 60_000)

    const lock = await acquireFolderLock({ ...base, locksDir: dir, isAlive: () => true })

    await lock.release()
  })

  it('leaves a lock file it cannot read alone unless it is old', async () => {
    const dir = await locksDir()
    await writeFile(lockPath(dir, ROOT), '{ half a rec')

    await expect(acquireFolderLock({ ...base, locksDir: dir })).rejects.toMatchObject({ code: 'FOLDER_BUSY' })

    const longAgo = new Date(Date.now() - 60 * 60_000)
    await utimes(lockPath(dir, ROOT), longAgo, longAgo)
    const lock = await acquireFolderLock({ ...base, locksDir: dir })
    await lock.release()
  })

  it('says it is still here, and notices when another run has taken the folder', async () => {
    const dir = await locksDir()
    const lock = await acquireFolderLock({ ...base, locksDir: dir, heartbeatMs: 15, isAlive: () => true })
    const read = async (): Promise<LockRecord> => JSON.parse(await readFile(lockPath(dir, ROOT), 'utf8'))
    const longAgo = new Date(Date.now() - 60_000)
    await utimes(lockPath(dir, ROOT), longAgo, longAgo)

    // It touches the file, and the words in it stay exactly as written.
    const before = await readFile(lockPath(dir, ROOT), 'utf8')
    await until(async () => (await stat(lockPath(dir, ROOT))).mtimeMs > longAgo.getTime() + 30_000)
    expect(await readFile(lockPath(dir, ROOT), 'utf8')).toBe(before)
    expect(lock.lost()).toBe(false)

    // Its heartbeat keeps running while the folder is taken from it, and
    // must not write its own name back over the new holder's.
    await plant(dir, { token: 'taken' })
    await until(() => lock.lost())
    expect((await read()).token).toBe('taken')

    // Releasing a lock that is no longer ours leaves the new holder's alone.
    await lock.release()
    expect((await read()).token).toBe('taken')
  })

  it('reports the live holder, and nobody once the holder is gone', async () => {
    const dir = await locksDir()
    await plant(dir, { pid: 4242 })

    const live = await currentHolder({ locksDir: dir, root: ROOT, hostname: 'box', isAlive: () => true })
    const gone = await currentHolder({ locksDir: dir, root: ROOT, hostname: 'box', isAlive: () => false })

    expect(live).toMatchObject({ pid: 4242, command: 'sync --watch' })
    expect(gone).toBeNull()
  })
})
