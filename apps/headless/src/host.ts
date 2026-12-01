import os from 'node:os'
import path from 'node:path'
import type { VaultSettings } from '@zennotes/bridge-contract/ipc'
import { writeFileAtomic } from '@zennotes/cloud-node/atomic-write'
import { CloudAuthManager, resolveCloudBaseUrl } from '@zennotes/cloud-node/cloud-auth'
import { fetchDownload } from '@zennotes/cloud-node/cloud-download-fetch'
import { createCloudSyncClient } from '@zennotes/cloud-node/cloud-sync-client'
import {
  DesktopCloudSyncService,
  type DesktopCloudSyncServiceDependencies
} from '@zennotes/cloud-node/cloud-sync-service'
import { CLOUD_SYNC_VAULT_SETTINGS_PATH } from '@zennotes/shared-domain/cloud-sync'
import { AccessRecord, isReadOnly } from './access'
import { retryUnopenedConnection } from './connect-retry'
import { CredentialStore } from './credentials'
import { FolderRecords } from './folders'
import { behindTheMark, requireMark } from './mark'
import { resolvePaths, type HeadlessPaths } from './paths'

/**
 * The fourth host of the Cloud sync engine, after the desktop app and the two
 * phones. It supplies what a host supplies and nothing else: where the token
 * lives, where links and state live, and how settings are written.
 */
export interface HeadlessHost {
  paths: HeadlessPaths
  /** The service this machine signs in to. zennotes.org unless a developer says otherwise. */
  baseUrl: string
  credentials: CredentialStore
  folders: FolderRecords
  /** What the service said this device may do, as last learned. */
  access: AccessRecord
  auth: CloudAuthManager
  sync: DesktopCloudSyncService
  /** The fetch every request to the service goes through, a sign-in's included. */
  fetch: typeof fetch
}

export interface HostOptions {
  version: string
  env?: NodeJS.ProcessEnv
  home?: string
  hostname?: string
  fetchImplementation?: typeof fetch
  /** Shows the sign-in address: opens a browser, prints it, or both. */
  openExternal?: (url: string) => Promise<void>
  now?: () => Date
  /** Stands in for the HTTP client, in tests that bring their own Cloud. */
  createClient?: DesktopCloudSyncServiceDependencies['createClient']
}

export function createHost(options: HostOptions): HeadlessHost {
  const env = options.env ?? process.env
  const paths = resolvePaths({ env, home: options.home })
  const credentials = new CredentialStore(paths.tokenFile)
  const access = new AccessRecord(paths.accountDir)
  // One more try for a connection that never opened: see connect-retry.ts.
  const fetchImplementation = retryUnopenedConnection(options.fetchImplementation ?? fetch)

  // The variable the desktop's development builds read. Set, it points this
  // client at a local copy of the website; unset, there is one service.
  const developmentBaseUrl = env['ZENNOTES_CLOUD_BASE_URL']?.trim()
  const baseUrl = resolveCloudBaseUrl(undefined, !developmentBaseUrl, developmentBaseUrl)

  const auth = new CloudAuthManager({
    storageDirectory: paths.accountDir,
    appVersion: options.version,
    deviceName: `zn-cloud on ${options.hostname ?? (os.hostname() || 'this machine')}`,
    // Not an app: the service gives a command line device less than one.
    platform: 'cli',
    fetchImplementation,
    openExternal: options.openExternal ?? (async () => undefined),
    getSecret: (url) => credentials.get(url),
    // The manager reads `false` as "the keychain refused". A file either
    // writes or throws with the reason, so there is no false to give.
    setSecret: async (url, token) => {
      await credentials.set(url, token)
      return true
    },
    deleteSecret: (url) => credentials.delete(url),
    // Plain http is for a website running on this machine, and only when a
    // developer has pointed the client at one.
    allowInsecureLocalDevelopment: Boolean(developmentBaseUrl),
    now: options.now
  })

  const sync = new DesktopCloudSyncService({
    storageDirectory: paths.syncDir,
    accountStatus: () => auth.status(),
    getSecret: (url) => credentials.get(url),
    createClient:
      options.createClient ??
      ((url, token, clientOptions) => createCloudSyncClient(url, token, fetchImplementation, clientOptions)),
    fetchImplementation,
    // A file's contents come over Node's own http client. The built-in
    // fetch does not survive a download that the server ends by closing the
    // connection (see cloud-download-fetch.ts), and this client runs
    // unattended, where a process that dies is a sync that stops.
    downloads: { fetchImplementation: options.fetchImplementation ?? fetchDownload },
    now: options.now,
    setVaultSettings: writeVaultSettings,
    // The engine reaches a folder only through this, and each time it does,
    // the folder has to carry the mark of the vault it is linked to. A disk
    // can stop being mounted between two steps of one run.
    repository: (root, vaultId, base) => behindTheMark(base, () => requireMark(root, vaultId)),
    // A device signed in as read only never sends anything: the engine is
    // built to pull, whatever command is run. The service would refuse a
    // write anyway; this is what keeps the client from trying.
    pullOnly: async () => isReadOnly(await access.read())
    // No `accountKeyStore`. Without one the service never sends the
    // encryption header and refuses an encrypted vault, which is the point:
    // opening one would put the account key, the key to every encrypted vault
    // the account has, on a machine the user may not own.
  })

  return {
    paths,
    baseUrl,
    credentials,
    folders: new FolderRecords(paths.foldersDir),
    access,
    auth,
    sync,
    fetch: fetchImplementation
  }
}

/**
 * Settings land here in one case: a settings conflict answered with Cloud's
 * copy. The desktop passes them through its vault layer's normalizer. This
 * host has no vault layer, and does not need one: the copy is another
 * ZenNotes device's own vault.json, already parsed as JSON by the service,
 * and every app normalizes settings when it reads them.
 */
async function writeVaultSettings(root: string, settings: VaultSettings): Promise<void> {
  await writeFileAtomic(
    path.join(root, ...CLOUD_SYNC_VAULT_SETTINGS_PATH.split('/')),
    JSON.stringify(settings, null, 2)
  )
}
