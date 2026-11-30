import { watch as watchFileSystem } from 'node:fs'
import { isAtomicWriteTempPath } from '@zennotes/cloud-node/atomic-write'
import { CloudAutoSyncController } from '@zennotes/shared-domain/cloud-auto-sync'
import { shouldSyncVaultPath } from '@zennotes/shared-domain/cloud-sync'

export type WatchEnding =
  /** Asked to stop: Ctrl-C or a TERM signal. */
  | 'stopped'
  /** Another process took this folder's lock. */
  | 'lock-lost'
  /** An error that trying again cannot fix, such as a sign-in that no longer works. */
  | 'fatal'

export interface FolderWatcher {
  close(): void
}

export interface WatchOptions {
  root: string
  /** One whole sync run, reported by the caller. Throws when the run fails. */
  syncOnce: () => Promise<void>
  /** A cheap look at Cloud: has anything changed there since the last run? */
  hasRemoteChanges: () => Promise<boolean>
  /** Told of a failed run and when the next try is. Answer 'stop' to give up. */
  onError: (error: unknown, retryInMs: number) => 'retry' | 'stop'
  lockLost: () => boolean
  stop: AbortSignal
  /** A local change waits this long for the edits around it. */
  debounceMs?: number
  /** A run happens at least this often, whatever was or was not seen. */
  intervalMs?: number
  /** The least time between two looks at Cloud. */
  remoteCheckMs?: number
  retryDelaysMs?: readonly number[]
  lockCheckMs?: number
  watchFolder?: (root: string, onChange: (relativePath: string | null) => void) => FolderWatcher
  /**
   * Work other commands leave for the run that holds the folder: a waiting
   * file to settle, both versions of one to read. `waiting` is a cheap look;
   * `carryOut` does everything that is waiting. It is never called while a
   * sync run is in flight, and no run starts while it is at work.
   */
  work?: {
    waiting: () => Promise<boolean>
    carryOut: () => Promise<void>
  }
  /** How often to look for such work. */
  workCheckMs?: number
}

/**
 * Keep a folder in step until told to stop.
 *
 * This is the controller the apps use, fed by a file watcher instead of an
 * editor: a local change is debounced, a run happens every minute regardless,
 * and a cheap check notices changes made elsewhere. The one difference is how
 * often it looks at Cloud. The rate limit is per account and shared with the
 * user's own apps, so a machine nobody is sitting at asks every half minute,
 * not every five seconds.
 */
export async function watchFolder(options: WatchOptions): Promise<WatchEnding> {
  let ending: WatchEnding | null = null
  let finish!: () => void
  const done = new Promise<void>((resolve) => {
    finish = resolve
  })
  const end = (reason: WatchEnding): void => {
    if (ending !== null) return
    ending = reason
    finish()
  }

  let running: Promise<void> | null = null
  // One thing at a time touches the folder's state: a sync run, or work
  // handed over by another command. Each waits for whatever is before it.
  let turn: Promise<void> = Promise.resolve()
  const inTurn = (work: () => Promise<void>): Promise<void> => {
    const next = turn.then(work, work)
    turn = next.catch(() => undefined)
    return next
  }
  let lastRemoteCheck = 0
  const remoteCheckMs = options.remoteCheckMs ?? 30_000

  const controller = new CloudAutoSyncController({
    ready: () => ending === null,
    sync: async () => {
      running = inTurn(options.syncOnce)
      try {
        await running
      } finally {
        running = null
        // The run itself just read Cloud's cursor.
        lastRemoteCheck = Date.now()
      }
    },
    checkRemoteChanges: async () => {
      // The controller asks every five seconds. Most of those are answered
      // here, without a request.
      if (Date.now() - lastRemoteCheck < remoteCheckMs) return false
      lastRemoteCheck = Date.now()
      return await options.hasRemoteChanges()
    },
    debounceMs: options.debounceMs,
    intervalMs: options.intervalMs,
    retryDelaysMs: options.retryDelaysMs,
    onError: (error, retryInMs) => {
      if (options.onError(error, retryInMs) === 'stop') end('fatal')
    }
  })

  const watcher = (options.watchFolder ?? watchRecursively)(options.root, (relativePath) => {
    // Sync's own temporary files, and files that never sync (.git, caches
    // under .zennotes), are not a reason to run. An event with no name is.
    if (relativePath !== null) {
      if (isAtomicWriteTempPath(relativePath) || !shouldSyncVaultPath(relativePath)) return
    }
    controller.request('local-change')
  })

  const lockTimer = setInterval(() => {
    if (options.lockLost()) end('lock-lost')
  }, options.lockCheckMs ?? 5_000)
  let looking = false
  const workTimer = options.work
    ? setInterval(() => {
        if (looking || ending !== null) return
        looking = true
        void options
          .work!.waiting()
          .then((some) => (some && ending === null ? inTurn(options.work!.carryOut) : undefined))
          .catch(() => undefined)
          .finally(() => {
            looking = false
          })
      }, options.workCheckMs ?? 500)
    : null
  const onStop = (): void => end('stopped')
  options.stop.addEventListener('abort', onStop, { once: true })
  if (options.stop.aborted) onStop()

  controller.start()
  await done

  controller.stop()
  watcher.close()
  clearInterval(lockTimer)
  if (workTimer) clearInterval(workTimer)
  options.stop.removeEventListener('abort', onStop)
  // A run in the middle of writing files is left to finish. Stopping it
  // halfway is safe (the next run picks up), and waiting is kinder.
  await (running as Promise<void> | null)?.catch(() => undefined)
  // And whatever was handed over is finished, not dropped half done.
  await turn
  return ending ?? 'stopped'
}

function watchRecursively(
  root: string,
  onChange: (relativePath: string | null) => void
): FolderWatcher {
  try {
    const watcher = watchFileSystem(root, { recursive: true }, (_event, filename) => {
      onChange(filename === null ? null : String(filename).replaceAll('\\', '/'))
    })
    // A watcher that breaks (the folder was removed, the OS ran out of
    // watches) leaves the minute-by-minute run, which needs no watcher.
    watcher.on('error', () => watcher.close())
    return watcher
  } catch {
    return { close: () => undefined }
  }
}
