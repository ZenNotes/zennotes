/**
 * The one gate in front of the host's secure store. The host's prepare step is
 * where a phone configures it (the iPhone sets its Keychain access and moves
 * records an older build kept under the plugin's default prefix), so every
 * reader and writer, Cloud sign-in and the remote headers alike, awaits this
 * first and none sees a half-configured store.
 *
 * Lazy and retryable, so a transient native failure does not poison every
 * later read for the session.
 */
import { portableHost } from './host'

let setup: Promise<void> | null = null

export function secureStorageReady(): Promise<void> {
  const store = portableHost().secrets
  if (!store.available()) return Promise.resolve()
  if (!setup) {
    setup = (async () => { await store.prepare?.() })()
    setup.catch(() => {
      setup = null
    })
  }
  return setup
}
