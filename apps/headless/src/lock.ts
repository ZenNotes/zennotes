import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { rootFingerprint } from '@zennotes/cloud-node/cloud-sync-service'
import { CliError, EXIT } from './errors'

/**
 * One sync client per folder.
 *
 * Two runs on one folder each read the other's writes as edits and write the
 * same state file. The desktop app never meets this because it is a single
 * process; a command line is started by scripts and agents, so it has to
 * check. The lock is a file in this client's state folder, named for the
 * folder, holding who has it. Its modification time is when the holder last
 * said it was still there: the holder touches the file and never rewrites
 * it, so a heartbeat can never overwrite another run that has taken over.
 */
export interface FolderLock {
  /** True once another process has taken the lock away. Stop writing. */
  lost(): boolean
  release(): Promise<void>
}

export interface LockRecord {
  token: string
  pid: number
  hostname: string
  command: string
  root: string
  started_at: string
}

interface SeenLock {
  record: LockRecord
  /** When the holder last said it was still there. */
  heardAt: number
}

export interface LockOptions {
  locksDir: string
  root: string
  /** What is running, for the sentence another run prints when it is refused. */
  command: string
  now?: () => Date
  pid?: number
  hostname?: string
  /** How often the holder says it is still here. */
  heartbeatMs?: number
  /** A holder silent for this long is treated as gone. */
  staleMs?: number
  /** Whether a process id on this machine is still running. */
  isAlive?: (pid: number) => boolean
  /** How long to wait before checking the lock is still this run's. */
  settleMs?: number
}

const HEARTBEAT_MS = 15_000
const STALE_MS = 2 * 60_000

export function lockPath(locksDir: string, root: string): string {
  return path.join(locksDir, `${rootFingerprint(root)}.json`)
}

export async function acquireFolderLock(options: LockOptions): Promise<FolderLock> {
  const now = options.now ?? (() => new Date())
  const pid = options.pid ?? process.pid
  const hostname = options.hostname ?? os.hostname()
  const heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS
  const staleMs = options.staleMs ?? STALE_MS
  const isAlive = options.isAlive ?? processIsAlive
  const file = lockPath(options.locksDir, options.root)

  const record: LockRecord = {
    token: randomUUID(),
    pid,
    hostname,
    command: options.command,
    root: options.root,
    started_at: now().toISOString()
  }

  const stale = (existing: SeenLock): boolean => {
    if (now().getTime() - existing.heardAt > staleMs) return true
    // A run that crashed leaves its lock behind. On this machine that is
    // visible at once: the process is gone.
    return existing.record.hostname === hostname && !isAlive(existing.record.pid)
  }

  await fs.mkdir(options.locksDir, { recursive: true, mode: 0o700 })

  let held = false
  for (let attempt = 0; attempt < 3 && !held; attempt++) {
    try {
      await fs.writeFile(file, JSON.stringify(record, null, 2), {
        encoding: 'utf8',
        flag: 'wx',
        mode: 0o600
      })
      held = true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const existing = await readLock(file)
      if (existing === null) {
        // Unreadable: another run is writing it this instant, or it is
        // damaged. Old and unreadable is damage.
        if (!(await olderThan(file, staleMs, now))) throw busy(null, options.root)
      } else if (!stale(existing)) {
        throw busy(existing.record, options.root)
      }
      // Take a dead lock away only if it is still the one that was judged.
      // Without this, two runs that both found it dead could each remove the
      // other's fresh lock.
      const again = await readLock(file)
      if (again?.record.token !== existing?.record.token) continue
      await fs.rm(file, { force: true })
    }
  }
  if (!held) throw busy((await readLock(file))?.record ?? null, options.root)

  // Another run may have judged the same dead lock at the same moment and
  // replaced this one. Wait a beat, then make sure the file is still ours.
  await sleep(options.settleMs ?? 20 + Math.floor(Math.random() * 40))
  const settled = await readLock(file)
  if (settled?.record.token !== record.token) throw busy(settled?.record ?? null, options.root)

  let lost = false
  let beating: Promise<void> = Promise.resolve()
  const beat = async (): Promise<void> => {
    const current = await readLock(file)
    if (current?.record.token !== record.token) {
      lost = true
      clearInterval(timer)
      return
    }
    // A touch, not a rewrite. If another run takes the folder between the
    // look above and this line, the touch lands on its lock and does no harm.
    const at = now()
    await fs.utimes(file, at, at).catch(() => undefined)
  }
  const timer = setInterval(() => {
    beating = beating.then(beat).catch(() => undefined)
  }, heartbeatMs)
  // The lock never keeps a finished command alive.
  timer.unref()

  return {
    lost: () => lost,
    async release(): Promise<void> {
      clearInterval(timer)
      await beating
      const current = await readLock(file)
      if (current?.record.token === record.token) await fs.rm(file, { force: true })
    }
  }
}

/** Who holds a folder right now, or null when nobody live does. For `status`. */
export async function currentHolder(
  options: Pick<LockOptions, 'locksDir' | 'root' | 'now' | 'hostname' | 'staleMs' | 'isAlive'>
): Promise<LockRecord | null> {
  const now = options.now ?? (() => new Date())
  const existing = await readLock(lockPath(options.locksDir, options.root))
  if (!existing) return null
  if (now().getTime() - existing.heardAt > (options.staleMs ?? STALE_MS)) return null
  if (
    existing.record.hostname === (options.hostname ?? os.hostname()) &&
    !(options.isAlive ?? processIsAlive)(existing.record.pid)
  ) {
    return null
  }
  return existing.record
}

async function readLock(file: string): Promise<SeenLock | null> {
  try {
    const handle = await fs.open(file, 'r')
    let raw: string
    let heardAt: number
    try {
      // The same open file for both, so the time belongs to the words read.
      heardAt = (await handle.stat()).mtimeMs
      raw = await handle.readFile('utf8')
    } finally {
      await handle.close()
    }
    const parsed = JSON.parse(raw) as Partial<LockRecord> | null
    if (
      parsed &&
      typeof parsed.token === 'string' &&
      typeof parsed.pid === 'number' &&
      typeof parsed.hostname === 'string'
    ) {
      return {
        heardAt,
        record: {
          token: parsed.token,
          pid: parsed.pid,
          hostname: parsed.hostname,
          command: typeof parsed.command === 'string' ? parsed.command : 'zn-cloud',
          root: typeof parsed.root === 'string' ? parsed.root : '',
          started_at: typeof parsed.started_at === 'string' ? parsed.started_at : new Date(heardAt).toISOString()
        }
      }
    }
    return null
  } catch {
    return null
  }
}

async function olderThan(file: string, ms: number, now: () => Date): Promise<boolean> {
  try {
    return now().getTime() - (await fs.stat(file)).mtimeMs > ms
  } catch {
    // Gone between the two looks: nothing is in the way.
    return true
  }
}

function busy(holder: LockRecord | null, root: string): CliError {
  const who = holder
    ? `zn-cloud ${holder.command} (process ${holder.pid}${
        holder.hostname === os.hostname() ? '' : ` on ${holder.hostname}`
      })`
    : 'Another zn-cloud run'
  return new CliError(
    'FOLDER_BUSY',
    `${who} is using ${root}. Wait for it to finish, or stop it, then run this again. ` +
      'Two runs on one folder would undo each other’s work.',
    EXIT.refused
  )
}

/** Whether a process with this id is running on this machine. */
export function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: it exists and belongs to someone else. Only "no such process"
    // means it is gone.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
