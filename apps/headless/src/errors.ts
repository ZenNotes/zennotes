import {
  CLOUD_NOT_LINKED_MESSAGE,
  CLOUD_NOT_SIGNED_IN_MESSAGE,
  CLOUD_OTHER_ACCOUNT_MESSAGE,
  CLOUD_SIGN_IN_EXPIRED_MESSAGE,
  CLOUD_SIGN_IN_REFUSED_MESSAGE,
  describeCloudError
} from '@zennotes/shared-domain/cloud-error-copy'
import {
  CLOUD_VAULT_REMOVED_MESSAGE,
  CLOUD_VAULT_SUPERSEDED_MESSAGE
} from '@zennotes/shared-domain/cloud-vault-availability'

/**
 * What a run ended as, for a script that does not read text. Coarse on
 * purpose: the `code` on an error says which refusal it was.
 */
export const EXIT = {
  /** Done. For `sync`: everything is in step and nothing is waiting. */
  ok: 0,
  /** It failed: no network, a write that did not land, an unexpected answer. */
  failed: 1,
  /** The command line was wrong. Nothing was attempted. */
  usage: 2,
  /** Done, and files are waiting for a decision. */
  attention: 3,
  /** This machine is not signed in, or its sign-in no longer works. */
  signedOut: 4,
  /** Understood, and refused: a folder another client owns, an encrypted vault, a busy folder. */
  refused: 5
} as const

export type ExitCode = (typeof EXIT)[keyof typeof EXIT]

/** An ending this client words itself. Anything else is worded by `wordError`. */
export class CliError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly exit: ExitCode,
    readonly detail: string | null = null
  ) {
    super(message)
    this.name = 'CliError'
  }
}

export const SIGN_IN_COMMAND = 'zn-cloud login'

export function notSignedIn(): CliError {
  return new CliError(
    'NOT_SIGNED_IN',
    `This machine is not signed in to ZenNotes Cloud. Run: ${SIGN_IN_COMMAND}`,
    EXIT.signedOut
  )
}

export function notLinked(folder: string): CliError {
  return new CliError(
    'NOT_LINKED',
    `${folder} is not linked to a Cloud vault. Run: zn-cloud link "${folder}" --vault <name>`,
    EXIT.refused
  )
}

/**
 * The service knows command line devices and is not signing them in: the
 * feature is off, or is on for some accounts and not this one. No other way
 * of signing in gets round it, so this names none.
 */
export function notAvailableYet(scope: 'everyone' | 'account', detail: string | null = null): CliError {
  return new CliError(
    'NOT_AVAILABLE_YET',
    (scope === 'account'
      ? 'ZenNotes Cloud does not sign in command line devices for this account yet'
      : 'ZenNotes Cloud does not sign in command line devices yet') +
      ', so zn-cloud cannot be used for now. Nothing is wrong on this machine.',
    EXIT.refused,
    detail
  )
}

/** Where the owner of a device changes what it may sync and do. */
export const CONNECTED_APPS = 'Connected apps on zennotes.org'

/**
 * The engine words its errors for someone looking at the app ("choose Connect
 * ZenNotes Cloud in Settings"). The few a command line meets are said again
 * here in its own terms; everything else is already a plain sentence about
 * what happened and passes through.
 */
export function wordError(error: unknown): CliError {
  if (error instanceof CliError) return error
  const copy = describeCloudError(error)

  // The two refusals only a command line device meets. The service's own
  // sentence is kept as the detail; these say what to do about it from here.
  const serviceCode = (error as { code?: unknown } | null)?.code
  if (serviceCode === 'VAULT_NOT_ALLOWED') {
    return new CliError(
      'VAULT_NOT_ALLOWED',
      'This device may not sync that vault: it was given chosen vaults only, and ' +
        '`zn-cloud status` says which. To give it this one, change the device under ' +
        `${CONNECTED_APPS}, then run this again.`,
      EXIT.refused,
      copy.detail
    )
  }
  if (serviceCode === 'READ_ONLY_DEVICE') {
    return new CliError(
      'READ_ONLY_DEVICE',
      'This device is read only, so it cannot change anything in Cloud. To let it, change ' +
        `the device under ${CONNECTED_APPS}, then run this again.`,
      EXIT.refused,
      copy.detail
    )
  }
  // The browser sign-in, refused where its code is exchanged. By then an
  // account is known, and it is that account the answer is about.
  if (serviceCode === 'HEADLESS_UNAVAILABLE') return notAvailableYet('account', copy.detail)
  // Refusals about the account, not this machine or this run: the same command
  // gets the same answer until the account changes, so they end as refused,
  // under the service's own code, and not as a failure worth another try. The
  // detail is the status and code: the service's sentence is the message.
  if (
    serviceCode === 'FEATURE_NOT_ENTITLED' ||
    serviceCode === 'ACCOUNT_SUSPENDED' ||
    serviceCode === 'CLOUD_ACCESS_NOT_ENABLED'
  ) {
    // Refused where a browser sign-in's code is exchanged, the error arrives
    // worded already, as a sign-in that took too long. The account is why,
    // and it is said here as it is said for any other request.
    const said =
      copy.message === CLOUD_SIGN_IN_REFUSED_MESSAGE
        ? describeCloudError(
            Object.assign(new Error(''), {
              name: 'CloudServiceRequestError',
              status: 403,
              code: serviceCode,
              details: { feature: 'sync' }
            })
          ).message
        : copy.message
    const status = /^HTTP \d+/.exec(copy.detail ?? '')?.[0]
    return new CliError(
      serviceCode,
      serviceCode === 'ACCOUNT_SUSPENDED'
        ? 'This ZenNotes Cloud account is suspended, so it cannot sync. The files on this machine are untouched.'
        : said,
      EXIT.refused,
      status ? `${status} · ${serviceCode}` : null
    )
  }
  if (serviceCode === 'NOT_ALLOWED_FOR_DEVICE') {
    return new CliError(
      'NOT_ALLOWED_FOR_DEVICE',
      'ZenNotes Cloud does not let a command line device do that. It can sync notes; ' +
        'sharing, backups, encryption and deleting a vault are for the ZenNotes app.',
      EXIT.refused,
      copy.detail
    )
  }

  if (copy.kind === 'signed-out') {
    return new CliError(
      'SIGNED_OUT',
      'ZenNotes Cloud no longer accepts this machine’s sign-in. That happens when the ' +
        'device is removed on zennotes.org, or when the sign-in is too old. ' +
        `Run: ${SIGN_IN_COMMAND}`,
      EXIT.signedOut,
      // The status and code. The service's own sentence after them tells the
      // reader to open the app's Settings, which is not where they are.
      copy.detail?.split(' · ').slice(0, 2).join(' · ') ?? null
    )
  }

  switch (copy.message) {
    case CLOUD_NOT_SIGNED_IN_MESSAGE:
      return notSignedIn()
    case CLOUD_NOT_LINKED_MESSAGE:
      return new CliError(
        'NOT_LINKED',
        'This folder is not linked to a Cloud vault. Run: zn-cloud link <folder> --vault <name>',
        EXIT.refused
      )
    case CLOUD_OTHER_ACCOUNT_MESSAGE:
      return new CliError(
        'OTHER_ACCOUNT',
        'This folder is linked to a vault on a different ZenNotes Cloud account than the ' +
          'one signed in. Sign in with that account, or run zn-cloud unlink and link a ' +
          'vault from this one.',
        EXIT.refused
      )
    case CLOUD_VAULT_SUPERSEDED_MESSAGE:
      return new CliError(
        'VAULT_ENCRYPTED',
        'This Cloud vault is now end-to-end encrypted, and zn-cloud does not open ' +
          'encrypted vaults. The folder has been unlinked; its files are unchanged. ' +
          'Use the ZenNotes app for this vault.',
        EXIT.refused
      )
    case CLOUD_VAULT_REMOVED_MESSAGE:
      return new CliError(
        'VAULT_GONE',
        'This Cloud vault no longer exists. The folder has been unlinked; its files are unchanged.',
        EXIT.refused
      )
    case CLOUD_SIGN_IN_EXPIRED_MESSAGE:
    case CLOUD_SIGN_IN_REFUSED_MESSAGE:
      return new CliError(
        'SIGN_IN_NOT_FINISHED',
        'This sign-in did not go through, usually because it took longer than five ' +
          `minutes or the approval page was used twice. Run: ${SIGN_IN_COMMAND} --browser`,
        EXIT.signedOut,
        copy.detail
      )
  }

  if (copy.kind === 'offline') {
    return new CliError('OFFLINE', forCommandLine(copy.message), EXIT.failed, copy.detail)
  }
  return new CliError('FAILED', forCommandLine(copy.message), EXIT.failed, copy.detail)
}

/**
 * The shared sentences end in what to press in the app. The same sentence
 * serves here once that ending names what to run instead.
 */
function forCommandLine(message: string): string {
  return message
    .replaceAll('Choose Sync now', 'Run zn-cloud sync again')
    .replaceAll('choose Sync now', 'run zn-cloud sync again')
    .replaceAll('Run zn-cloud sync again to try again', 'Run zn-cloud sync again')
    .replaceAll('pdate ZenNotes,', 'pdate zn-cloud,')
    .replaceAll('choose Report an Issue', 'report it at github.com/ZenNotes/zennotes/issues')
    .replaceAll('Choose Report an Issue', 'Report it at github.com/ZenNotes/zennotes/issues')
}
