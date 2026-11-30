import { promises as fs } from 'node:fs'
import path from 'node:path'
import { rootFingerprint } from '@zennotes/cloud-node/cloud-sync-service'
import { CliError, EXIT } from './errors'
import type { FolderRecord } from './folders'
import type { HeadlessPaths } from './paths'

/**
 * The folder a command names, as one fixed path.
 *
 * Links, state and locks are filed under a hash of the path, so `notes`,
 * `./notes` and a symlink to it must all come out as the same string. The
 * real path is that string.
 */
export async function canonicalRoot(
  cwd: string,
  folder: string,
  options: { create?: boolean } = {}
): Promise<string> {
  const resolved = path.resolve(cwd, folder)
  if (options.create) await fs.mkdir(resolved, { recursive: true })
  let real: string
  try {
    real = await fs.realpath(resolved)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new CliError('NO_FOLDER', `There is no folder at ${resolved}.`, EXIT.refused)
    }
    throw error
  }
  const found = await fs.stat(real).catch((error: NodeJS.ErrnoException) => {
    // Gone between the two looks.
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (found === null) {
    throw new CliError('NO_FOLDER', `There is no folder at ${resolved}.`, EXIT.refused)
  }
  if (!found.isDirectory()) {
    throw new CliError('NOT_A_FOLDER', `${resolved} is a file, not a folder.`, EXIT.refused)
  }
  return real
}

/**
 * Linking uploads everything in the folder. A slip of the working directory
 * should not send a whole home folder or a whole disk to Cloud.
 */
export async function refuseSweepingRoot(root: string, home: string): Promise<void> {
  const realHome = await fs.realpath(home).catch(() => path.resolve(home))
  if (root === path.parse(root).root) {
    throw new CliError(
      'FOLDER_TOO_WIDE',
      'That is the top of a disk. Link the folder your notes are in.',
      EXIT.refused
    )
  }
  if (root === realHome) {
    throw new CliError(
      'FOLDER_TOO_WIDE',
      'That is your home folder, and linking uploads everything inside the folder. ' +
        'Link the folder your notes are in.',
      EXIT.refused
    )
  }
}

/**
 * A folder a ZenNotes app on this machine already syncs is that app's.
 *
 * The app keeps a link record per folder, filed the way this client files
 * its own. Finding one means two sync clients would share the folder, each
 * reading the other's writes as edits. An offline copy of a self-hosted
 * server is refused for the same reason, as the app itself refuses it.
 */
export async function refuseDesktopFolder(
  root: string,
  asGiven: string,
  paths: Pick<HeadlessPaths, 'desktopDataDirs'>
): Promise<void> {
  // The app files a folder under the path it was opened by, which may be a
  // symlink this client has already resolved. Look under both.
  const fingerprints = new Set([rootFingerprint(root), rootFingerprint(asGiven)])
  for (const dataDir of paths.desktopDataDirs) {
    const mirrors = path.join(dataDir, 'remote-mirrors')
    const realMirrors = await fs.realpath(mirrors).catch(() => mirrors)
    if (root === realMirrors || root.startsWith(`${realMirrors}${path.sep}`)) {
      throw new CliError(
        'OFFLINE_COPY',
        'This folder is the ZenNotes app’s offline copy of a self-hosted server. It syncs ' +
          'with that server, and a second sync client would undo its work.',
        EXIT.refused
      )
    }
    for (const fingerprint of fingerprints) {
      const linked = await readVaultName(path.join(dataDir, 'cloud-sync', 'links', `${fingerprint}.json`))
      if (linked === null) continue
      throw new CliError(
        'DESKTOP_SYNCS_FOLDER',
        `The ZenNotes app on this machine already syncs this folder with the Cloud vault ` +
          `“${linked}”. Two sync clients on one folder would undo each other’s work. ` +
          'Let the app sync it, or unlink it there first (Settings → Cloud).',
        EXIT.refused
      )
    }
  }
}

/** Two linked folders, one inside the other, would sync the same files into two vaults. */
export function refuseOverlap(root: string, linked: readonly FolderRecord[]): void {
  for (const other of linked) {
    if (other.root === root) continue
    if (root.startsWith(`${other.root}${path.sep}`)) {
      throw new CliError(
        'FOLDER_OVERLAPS',
        `This folder is inside ${other.root}, which is already linked. Its files would ` +
          'sync into two vaults.',
        EXIT.refused
      )
    }
    if (other.root.startsWith(`${root}${path.sep}`)) {
      throw new CliError(
        'FOLDER_OVERLAPS',
        `${other.root} is inside this folder and is already linked. Its files would ` +
          'sync into two vaults.',
        EXIT.refused
      )
    }
  }
}

async function readVaultName(file: string): Promise<string | null> {
  try {
    const parsed = JSON.parse(await fs.readFile(file, 'utf8')) as { vault_id?: unknown; vault_name?: unknown } | null
    if (!parsed || typeof parsed.vault_id !== 'string') return null
    return typeof parsed.vault_name === 'string' && parsed.vault_name ? parsed.vault_name : parsed.vault_id
  } catch {
    return null
  }
}
