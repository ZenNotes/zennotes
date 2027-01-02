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

/** Saves a remote's headers, or removes the entry for an empty list. */
export async function saveRemoteHeaders(
  profileId: string,
  headers: readonly RemoteHeader[]
): Promise<void> {
  const store = portableHost().secrets
  if (!store.available()) {
    if (headers.length === 0) return
    throw new Error(
      'ZenNotes could not store the extra headers securely, because no secure storage is available.'
    )
  }
  await secureStorageReady()
  if (headers.length === 0) await store.remove(storageKey(profileId))
  else await store.set(storageKey(profileId), JSON.stringify(headers))
}

/**
 * The headers saved for a remote that has some. An entry that is gone is said
 * out loud: it happens on a new phone, because a restored backup brings the
 * saved remote along but not this device's Keychain, and connecting without
 * the headers would only end in the gateway's refusal.
 */
export async function loadRemoteHeaders(
  profileId: string,
  profileName: string
): Promise<RemoteHeader[]> {
  const store = portableHost().secrets
  let stored: string | null = null
  if (store.available()) {
    await secureStorageReady()
    stored = await store.get(storageKey(profileId))
  }
  const headers = parseStored(stored)
  if (headers.length === 0) {
    throw new Error(
      `The extra headers saved for “${profileName}” are not on this device anymore. Edit this remote and enter them again.`
    )
  }
  return headers
}

function parseStored(stored: string | null): RemoteHeader[] {
  if (!stored) return []
  try {
    return sanitizeRemoteHeaders(JSON.parse(stored))
  } catch {
    return []
  }
}
