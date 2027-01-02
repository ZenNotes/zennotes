/**
 * Where a saved remote's extra headers live (#1091, zennotesios#131): the
 * host's secure store, one JSON entry per remote, which is the Keychain on the
 * iPhone. Their values are secrets and appear nowhere else. The saved profile,
 * in the host's preferences, holds only their names, which is also how a
 * remote without headers never has to ask the secure store for anything.
 */
import {
  formatRemoteHeaders,
  parseRemoteHeaders,
  sanitizeRemoteHeaders,
  type RemoteHeader
} from '@zennotes/shared-domain/remote-headers'
import { mayFollowWithHeaders } from '@zennotes/shared-domain/remote-gateway'
import { portableHost } from './host'
import { secureStorageReady } from './secure-storage'

function storageKey(profileId: string): string {
  return `remote-headers.${profileId}`
}

/**
 * A header list from the UI, read again under the shared rules: one that does
 * not parse is refused with the reason, never sent in part. `undefined` means
 * "not given" (keep what is saved); an empty list means none.
 */
export function readRemoteHeaderInput(
  headers: readonly RemoteHeader[] | null | undefined
): RemoteHeader[] | undefined {
  if (headers === undefined || headers === null) return undefined
  const parsed = parseRemoteHeaders(formatRemoteHeaders(headers))
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.headers
}

/** What the secure store holds for a remote. The address is beside the values,
 *  so they can never be sent to one they were not entered for: the saved server
 *  is written separately, and the two can come apart (a write that fails, an
 *  app closed between them, a connect in the middle of a save). */
interface StoredRemoteHeaders {
  origin: string
  headers: RemoteHeader[]
}

/** Saves a remote's headers for its address, or removes the entry for an empty
 *  list. */
export async function saveRemoteHeaders(
  profileId: string,
  baseUrl: string,
  headers: readonly RemoteHeader[]
): Promise<void> {
  const entry: StoredRemoteHeaders = { origin: new URL(baseUrl).origin, headers: [...headers] }
  await writeRemoteHeaderEntry(profileId, headers.length === 0 ? null : JSON.stringify(entry))
}

/** The entry as it is stored, to put back when a save fails half way. */
export async function readRemoteHeaderEntry(profileId: string): Promise<string | null> {
  const store = portableHost().secrets
  if (!store.available()) return null
  await secureStorageReady()
  return store.get(storageKey(profileId))
}

export async function writeRemoteHeaderEntry(profileId: string, entry: string | null): Promise<void> {
  const store = portableHost().secrets
  if (!store.available()) {
    if (entry === null) return
    throw new Error(
      'ZenNotes could not store the extra headers securely, because no secure storage is available.'
    )
  }
  await secureStorageReady()
  if (entry === null) await store.remove(storageKey(profileId))
  else await store.set(storageKey(profileId), entry)
}

/** The headers in an entry, when they were entered for this address, or for the
 *  http one its server has since moved up from. */
export function remoteHeadersFor(entry: string | null, baseUrl: string): RemoteHeader[] {
  if (!entry) return []
  try {
    const stored = JSON.parse(entry) as Partial<StoredRemoteHeaders> | null
    return stored?.origin && mayFollowWithHeaders(stored.origin, baseUrl) ? sanitizeRemoteHeaders(stored.headers ?? []) : []
  } catch {
    return []
  }
}

/**
 * The headers saved for a remote that has some. An entry that is gone is said
 * out loud: it happens on a new phone, because a restored backup brings the
 * saved remote along but not this device's Keychain, and connecting without
 * the headers would only end in the gateway's refusal.
 */
export async function loadRemoteHeaders(
  profileId: string,
  profileName: string,
  baseUrl: string
): Promise<RemoteHeader[]> {
  const headers = remoteHeadersFor(await readRemoteHeaderEntry(profileId), baseUrl)
  if (headers.length === 0) {
    throw new Error(
      `The extra headers saved for “${profileName}” are not on this device anymore. Edit this remote and enter them again.`
    )
  }
  return headers
}
