import { spawn } from 'node:child_process'
import type { CloudAccount } from '@zennotes/bridge-contract/cloud-sync'
import { CloudAuthLoopbackServer } from '@zennotes/cloud-node/cloud-auth-loopback'
import { CLOUD_SIGN_IN_UNEXPECTED_MESSAGE } from '@zennotes/shared-domain/cloud-error-copy'
import { CliError, EXIT, SIGN_IN_COMMAND } from './errors'
import type { HeadlessHost } from './host'

export interface BrowserLoginOptions {
  host: HeadlessHost
  /** How long the approval may take. The website's own limit is five minutes. */
  timeoutMs?: number
  /** After the answer arrives, how long the browser gets to load its closing page. */
  graceMs?: number
  /** Aborted when the process is asked to stop. */
  stop?: AbortSignal
}

/**
 * The sign-in the desktop app uses: a browser on this machine opens the
 * website, the user approves there, and the website sends the browser back to
 * a one-use address on this machine. No password and no token is typed or
 * shown anywhere.
 *
 * The address is handed to the host's `openExternal`, which the command line
 * wires to "print it and open a browser".
 */
export async function loginWithBrowser(options: BrowserLoginOptions): Promise<CloudAccount> {
  const { host } = options
  const loopback = new CloudAuthLoopbackServer()

  let finish!: (account: CloudAccount) => void
  let fail!: (error: unknown) => void
  const finished = new Promise<CloudAccount>((resolve, reject) => {
    finish = resolve
    fail = reject
  })
  // It may fail before anyone is waiting on it.
  finished.catch(() => undefined)

  const callbackUrl = await loopback.start(async (request) => {
    try {
      const status = await host.auth.complete(request)
      if (status.state !== 'connected' || !status.account) {
        throw new Error(CLOUD_SIGN_IN_UNEXPECTED_MESSAGE)
      }
      finish(status.account)
    } catch (error) {
      fail(error)
      // The loopback server shows the browser its "did not work" page.
      throw error
    }
  })

  let timer: NodeJS.Timeout | undefined
  const onStop = (): void =>
    fail(new CliError('STOPPED', 'Sign-in was stopped before it finished.', EXIT.signedOut))
  try {
    await host.auth.connect(host.baseUrl, callbackUrl)
    // The loopback server never keeps a process alive on its own (the app has
    // a window for that). This timer is what holds the command open.
    const timedOut = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new CliError(
              'SIGN_IN_TIMED_OUT',
              `Nobody approved the sign-in in time. Run: ${SIGN_IN_COMMAND}`,
              EXIT.signedOut
            )
          ),
        options.timeoutMs ?? 5 * 60_000
      )
    })
    options.stop?.addEventListener('abort', onStop, { once: true })
    if (options.stop?.aborted) onStop()

    const account = await Promise.race([finished, timedOut])
    // The browser has been sent to the page that says the tab can be closed.
    await new Promise((resolve) => setTimeout(resolve, options.graceMs ?? 1_500))
    return account
  } catch (error) {
    // A request nobody answered would otherwise read as "still signing in"
    // until it expired. Signing out with no account only clears it.
    const status = await host.auth.status().catch(() => null)
    if (status && status.state !== 'connected') await host.auth.logout().catch(() => undefined)
    throw error
  } finally {
    clearTimeout(timer)
    options.stop?.removeEventListener('abort', onStop)
    // Closing waits for the browser to let go of its connection, which a
    // browser does in its own time. The command has its answer; it does not
    // wait for that.
    await Promise.race([loopback.stop(), new Promise((resolve) => setTimeout(resolve, 250))])
  }
}

/**
 * Open an address in the user's browser. Resolves false when this machine has
 * nothing to open it with, which on a server is the usual case: the caller
 * has already printed the address.
 */
export function openInBrowser(url: string, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  // No shell on any platform: the address carries `&`, which a shell would
  // read as "run the next command".
  const [command, args]: [string, string[]] =
    platform === 'darwin'
      ? ['open', [url]]
      : platform === 'win32'
        ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
        : ['xdg-open', [url]]
  return new Promise((resolve) => {
    try {
      const child = spawn(command, args, { stdio: 'ignore', detached: true })
      child.once('error', () => resolve(false))
      child.once('spawn', () => {
        child.unref()
        resolve(true)
      })
    } catch {
      resolve(false)
    }
  })
}
