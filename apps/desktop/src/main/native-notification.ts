import { execFile } from 'node:child_process'
import type { Notification } from 'electron'

// Electron shows a Linux notification through libnotify, whose D-Bus calls are
// synchronous and run on the main thread. When the session bus names a
// notification service that never answers (a D-Bus activatable daemon that
// cannot start under the user's compositor is the usual case), every one of
// those calls waits out D-Bus's 25 second timeout, and the whole app froze 8
// seconds after launch on each day a release was out, when the update notice
// went up (#1160). The service is asked first, from a child process with its
// own short timeout, and a notification is shown only once it has answered.
// The in-app update notice, the task list and the import progress still say
// what the native notification would have said.

const PROBE_TIMEOUT_SECONDS = 3
/** How long an answer holds before the service is asked again. A dead
 *  service is retried sooner: it may have been starting with the session. */
const ANSWERED_TTL_MS = 10 * 60_000
const SILENT_TTL_MS = 60_000

export type ProbeRunner = (file: string, args: string[], timeoutMs: number) => Promise<'ok' | 'missing' | 'failed'>

const runProbe: ProbeRunner = (file, args, timeoutMs) =>
  new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true }, (error) => {
      if (!error) return resolve('ok')
      resolve((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'failed')
    })
  })

const DEST = 'org.freedesktop.Notifications'
const OBJECT_PATH = '/org/freedesktop/Notifications'
const METHOD = 'org.freedesktop.Notifications.GetServerInformation'

/**
 * Whether the session's notification service answers a call within a few
 * seconds. `gdbus` ships with GLib, which Electron itself needs on Linux;
 * `dbus-send` is the fallback. With neither to ask, the answer is unknown
 * (null) and the caller keeps the old behavior.
 */
export async function probeNotificationService(run: ProbeRunner = runProbe): Promise<boolean | null> {
  const timeoutMs = (PROBE_TIMEOUT_SECONDS + 1) * 1000
  const gdbus = await run(
    'gdbus',
    [
      'call',
      '--session',
      '--dest',
      DEST,
      '--object-path',
      OBJECT_PATH,
      '--method',
      METHOD,
      '--timeout',
      String(PROBE_TIMEOUT_SECONDS)
    ],
    timeoutMs
  )
  if (gdbus !== 'missing') return gdbus === 'ok'
  const dbusSend = await run(
    'dbus-send',
    [
      '--session',
      '--print-reply',
      `--reply-timeout=${PROBE_TIMEOUT_SECONDS * 1000}`,
      `--dest=${DEST}`,
      OBJECT_PATH,
      METHOD
    ],
    timeoutMs
  )
  if (dbusSend !== 'missing') return dbusSend === 'ok'
  return null
}

export interface NotificationGate {
  /** Resolves true when a native notification may be shown now. */
  canShow(): Promise<boolean>
}

export function createNotificationGate(options: {
  platform: NodeJS.Platform
  probe?: () => Promise<boolean | null>
  now?: () => number
  onSilent?: () => void
}): NotificationGate {
  const probe = options.probe ?? (() => probeNotificationService())
  const now = options.now ?? Date.now
  let cached: { answer: boolean; at: number } | null = null
  let inFlight: Promise<boolean> | null = null
  let reportedSilent = false
  return {
    async canShow() {
      if (options.platform !== 'linux') return true
      if (cached && now() - cached.at < (cached.answer ? ANSWERED_TTL_MS : SILENT_TTL_MS)) {
        return cached.answer
      }
      inFlight ??= probe()
        .then((result) => {
          const answer = result !== false
          cached = { answer, at: now() }
          if (!answer && !reportedSilent) {
            reportedSilent = true
            options.onSilent?.()
          }
          return answer
        })
        .finally(() => {
          inFlight = null
        })
      return await inFlight
    }
  }
}

const gate = createNotificationGate({
  platform: process.platform,
  onSilent: () =>
    console.warn(
      '[zen:notify] the desktop notification service did not answer, so ZenNotes shows no system notifications until it does'
    )
})

/**
 * Show a native notification once the platform can take it without blocking.
 * `onSkipped` runs instead when it cannot, so a caller that keeps the
 * notification alive until it closes can let it go.
 */
export function showNativeNotification(notification: Notification, onSkipped?: () => void): void {
  void gate.canShow().then(
    (ok) => {
      if (ok) notification.show()
      else onSkipped?.()
    },
    () => onSkipped?.()
  )
}

/**
 * Show a notification that has to answer a click later. Nothing else refers to
 * it by then, so `live` keeps it from being collected until it is clicked,
 * closed or skipped, or the system reports that it could not show it (macOS and
 * Windows; on macOS an unsigned build is enough).
 */
export function showClickableNotification(
  notification: Notification,
  live: Set<Notification>,
  onClick?: () => void
): void {
  const release = (): void => {
    live.delete(notification)
  }
  live.add(notification)
  notification.on('click', () => {
    release()
    onClick?.()
  })
  notification.on('close', release)
  notification.on('failed', (_event, error) => {
    release()
    console.warn('[zen:notify] the system did not show a notification:', error)
  })
  showNativeNotification(notification, release)
}
