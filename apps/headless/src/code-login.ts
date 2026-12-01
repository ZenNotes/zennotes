import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { CloudAccount } from '@zennotes/bridge-contract/cloud-sync'
import { CLOUD_SIGN_IN_UNEXPECTED_MESSAGE } from '@zennotes/shared-domain/cloud-error-copy'
import { CliError, EXIT, notAvailableYet, wordError } from './errors'
import type { HeadlessHost } from './host'

/** What the person signing in has to be shown. */
export interface CodePrompt {
  user_code: string
  verification_uri: string
  /** The same page with the code already filled in, when the service gives one. */
  verification_uri_complete: string | null
  expires_at: string
  /** True when an earlier run started this sign-in and this one picked it up. */
  resumed: boolean
}

export interface CodeLoginOptions {
  host: HeadlessHost
  fetchImplementation: typeof fetch
  deviceName: string
  version: string
  onCode: (prompt: CodePrompt) => void
  /** Aborted when the process is asked to stop. */
  stop?: AbortSignal
  now?: () => Date
  /** Waits between two asks. A test passes one that does not wait. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

/**
 * How much life a pending code needs for a new run to pick it up. Opening a
 * page, typing eight letters and choosing vaults takes about a minute. A run
 * that showed a code with seconds left on it only ran out and said so: seen
 * against production, where a second run picked up a code with under a
 * minute to live. Shorter than this, a new code is asked for.
 */
const RESUME_NEEDS_MS = 60_000

/** A sign-in that has been started and not yet answered. */
interface PendingCode {
  base_url: string
  /** The secret half. Only this client holds it, and only until it is used. */
  device_code: string
  user_code: string
  verification_uri: string
  verification_uri_complete: string | null
  interval: number
  expires_at: string
}

/**
 * Sign in on a machine with no browser.
 *
 * The client asks the service for a pair of codes. It shows the short one and
 * an address; the person opens that address in any browser, on any device,
 * where they are already signed in, types the code, sees what they are
 * approving, and approves. Meanwhile the client asks, every few seconds,
 * whether that has happened, with the long code only it holds. No password
 * and no token is typed or shown anywhere, and the short code is useless
 * without the long one, so it is safe to read aloud or paste into a chat.
 *
 * The pending pair is kept on disk until it is answered. A run that is cut
 * short (an agent's command limit is often two minutes; approving can take
 * longer) is picked up by the next run with the same code, so the person is
 * never asked to type a second one.
 */
export async function loginWithCode(options: CodeLoginOptions): Promise<CloudAccount> {
  const { host } = options
  const now = options.now ?? (() => new Date())
  const sleep = options.sleep ?? abortableSleep
  const file = path.join(host.paths.accountDir, 'pending-code.json')

  let pending = await readPending(file)
  let resumed = true
  if (
    !pending ||
    pending.base_url !== host.baseUrl ||
    Date.parse(pending.expires_at) - now().getTime() < RESUME_NEEDS_MS
  ) {
    pending = await start(options, now)
    await writePending(file, pending)
    resumed = false
  }

  options.onCode({
    user_code: pending.user_code,
    verification_uri: pending.verification_uri,
    verification_uri_complete: pending.verification_uri_complete,
    expires_at: pending.expires_at,
    resumed
  })

  let interval = pending.interval
  while (now().getTime() < Date.parse(pending.expires_at)) {
    try {
      await sleep(interval * 1_000, options.stop)
    } catch {
      // Stopped. The pair stays on disk: the next run goes on waiting for it.
      throw new CliError(
        'STOPPED',
        `Stopped waiting. The code ${pending.user_code} is still good: run zn-cloud login again to go on waiting for it.`,
        EXIT.signedOut
      )
    }

    let response: Response
    try {
      response = await options.fetchImplementation(`${host.baseUrl}/api/v1/app/device/token`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_code: pending.device_code }),
        signal: AbortSignal.timeout(30_000)
      })
    } catch {
      // No answer this time. The code has minutes left; ask again.
      continue
    }
    const payload = await readJson(response)

    if (response.ok) {
      const status = await host.auth.adopt(host.baseUrl, payload)
      await fs.rm(file, { force: true })
      if (status.state !== 'connected' || !status.account) {
        throw new Error(CLOUD_SIGN_IN_UNEXPECTED_MESSAGE)
      }
      return status.account
    }

    const code = errorCode(payload)
    if (code === 'AUTHORIZATION_PENDING') continue
    if (code === 'SLOW_DOWN' || response.status === 429) {
      interval += 5
      continue
    }
    // A service in trouble is not an answer about this sign-in.
    if (response.status >= 500) continue

    await fs.rm(file, { force: true })
    if (code === 'ACCESS_DENIED') {
      throw new CliError(
        'SIGN_IN_CANCELLED',
        'The sign-in was not approved on the website, so this machine is not signed in. ' +
          'To try again, run: zn-cloud login',
        EXIT.signedOut
      )
    }
    if (code === 'EXPIRED_TOKEN') throw ranOut()
    throw new CliError(
      'FAILED',
      CLOUD_SIGN_IN_UNEXPECTED_MESSAGE,
      EXIT.failed,
      `HTTP ${response.status}${code ? ` · ${code}` : ''}`
    )
  }

  await fs.rm(file, { force: true })
  throw ranOut()
}

/** Forget a sign-in that was started and never answered. */
export async function forgetPendingCode(host: HeadlessHost): Promise<void> {
  await fs.rm(path.join(host.paths.accountDir, 'pending-code.json'), { force: true })
}

async function start(options: CodeLoginOptions, now: () => Date): Promise<PendingCode> {
  const { host } = options
  let response: Response
  try {
    response = await options.fetchImplementation(`${host.baseUrl}/api/v1/app/device/start`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_name: options.deviceName,
        platform: 'cli',
        app_version: options.version
      }),
      signal: AbortSignal.timeout(30_000)
    })
  } catch (error) {
    throw wordError(error)
  }
  const payload = await readJson(response)

  // Off for everyone: no account is known at this point. The browser sign-in
  // is behind the same switch, so there is no other command to point at.
  if (errorCode(payload) === 'HEADLESS_UNAVAILABLE') {
    throw notAvailableYet('everyone', `HTTP ${response.status} · HEADLESS_UNAVAILABLE`)
  }
  if (response.status === 404) {
    // Not a ZenNotes Cloud that has heard of this client. One that old would
    // refuse the browser sign-in of a command line device as well.
    throw new CliError(
      'CODE_SIGN_IN_UNAVAILABLE',
      `The ZenNotes Cloud at ${host.baseUrl} has no sign-in for command line devices, so zn-cloud cannot be used with it.`,
      EXIT.refused,
      'HTTP 404'
    )
  }
  if (response.status === 429) {
    throw new CliError(
      'FAILED',
      'ZenNotes Cloud asked for a pause after several sign-in attempts. Wait a minute, then run zn-cloud login again.',
      EXIT.failed
    )
  }
  if (!response.ok) {
    throw new CliError(
      'FAILED',
      CLOUD_SIGN_IN_UNEXPECTED_MESSAGE,
      EXIT.failed,
      `HTTP ${response.status}${errorCode(payload) ? ` · ${errorCode(payload)}` : ''}`
    )
  }

  const deviceCode = payload['device_code']
  const userCode = payload['user_code']
  const page = payload['verification_uri']
  const complete = payload['verification_uri_complete']
  const expiresIn = Number(payload['expires_in'])
  const interval = Number(payload['interval'])
  if (
    typeof deviceCode !== 'string' ||
    deviceCode.length < 20 ||
    typeof userCode !== 'string' ||
    !/^[A-Za-z0-9-]{4,24}$/.test(userCode) ||
    typeof page !== 'string' ||
    !sameOrigin(page, host.baseUrl) ||
    !Number.isFinite(expiresIn) ||
    expiresIn < 30
  ) {
    // The person is about to be told to open this address and type this code.
    // An address anywhere but the service itself is not one to pass on.
    throw new CliError('FAILED', CLOUD_SIGN_IN_UNEXPECTED_MESSAGE, EXIT.failed, 'The sign-in code answer was not in the expected shape.')
  }
  return {
    base_url: host.baseUrl,
    device_code: deviceCode,
    user_code: userCode,
    verification_uri: page,
    verification_uri_complete:
      typeof complete === 'string' && sameOrigin(complete, host.baseUrl) ? complete : null,
    interval: Number.isFinite(interval) ? Math.min(60, Math.max(1, Math.round(interval))) : 5,
    expires_at: new Date(now().getTime() + Math.min(expiresIn, 3_600) * 1_000).toISOString()
  }
}

function ranOut(): CliError {
  return new CliError(
    'SIGN_IN_TIMED_OUT',
    'Nobody approved the sign-in before its code ran out. To get a new one, run: zn-cloud login',
    EXIT.signedOut
  )
}

function sameOrigin(candidate: string, baseUrl: string): boolean {
  try {
    return new URL(candidate).origin === new URL(baseUrl).origin
  } catch {
    return false
  }
}

function errorCode(payload: Record<string, unknown>): string | null {
  const nested = payload['error']
  if (nested && typeof nested === 'object') {
    const code = (nested as { code?: unknown }).code
    if (typeof code === 'string' && code) return code
  }
  return null
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const payload = (await response.json()) as unknown
    return payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

async function readPending(file: string): Promise<PendingCode | null> {
  try {
    const parsed = JSON.parse(await fs.readFile(file, 'utf8')) as Partial<PendingCode> | null
    if (
      parsed &&
      typeof parsed.base_url === 'string' &&
      typeof parsed.device_code === 'string' &&
      typeof parsed.user_code === 'string' &&
      typeof parsed.verification_uri === 'string' &&
      typeof parsed.expires_at === 'string' &&
      typeof parsed.interval === 'number'
    ) {
      return {
        base_url: parsed.base_url,
        device_code: parsed.device_code,
        user_code: parsed.user_code,
        verification_uri: parsed.verification_uri,
        verification_uri_complete:
          typeof parsed.verification_uri_complete === 'string' ? parsed.verification_uri_complete : null,
        interval: parsed.interval,
        expires_at: parsed.expires_at
      }
    }
    return null
  } catch {
    return null
  }
}

async function writePending(file: string, pending: PendingCode): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(temporary, JSON.stringify(pending, null, 2), { encoding: 'utf8', mode: 0o600 })
    await fs.rename(temporary, file)
  } catch (error) {
    await fs.rm(temporary, { force: true })
    throw error
  }
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('stopped'))
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new Error('stopped'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
