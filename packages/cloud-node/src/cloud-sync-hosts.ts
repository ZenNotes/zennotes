import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { rootFingerprint } from './cloud-sync-service'

/**
 * Two programs on one computer can sync a folder with ZenNotes Cloud: the
 * desktop app and the command line client. Each keeps its links in its own
 * storage, filed under the same fingerprint of the folder's path, and each
 * must refuse a folder the other has linked: two sync clients on one folder
 * read each other's writes as edits. This is where each learns where the
 * other keeps its records, so the two cannot come to disagree about it.
 */
export interface HostEnvironment {
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  home?: string
}

/** Where the command line client keeps its links, sync state and locks. */
export function commandLineStateDir(environment: HostEnvironment = {}): string {
  const { env, platform, home } = resolved(environment)
  const explicit = value(env, 'ZENNOTES_CLOUD_HOME')
  if (explicit) return path.resolve(explicit)
  const xdg = value(env, 'XDG_STATE_HOME')
  if (xdg) return path.resolve(xdg, 'zennotes-cloud')
  if (platform === 'win32') {
    return path.resolve(value(env, 'LOCALAPPDATA') ?? path.join(home, 'AppData', 'Local'), 'zennotes-cloud')
  }
  return path.resolve(home, '.local', 'state', 'zennotes-cloud')
}

/**
 * The file the command line client leaves in every folder it links, and will
 * not sync a folder without. It is in the folder itself, so the app finds it
 * whatever either program's environment says about where state is kept: an
 * app started from the Dock does not see what a shell profile sets.
 */
export const COMMAND_LINE_MARK = '.zennotes/zn-cloud.json'

/** Whether the command line client has left its mark in this folder. */
export async function hasCommandLineMark(root: string): Promise<boolean> {
  try {
    return (await fs.stat(path.join(root, ...COMMAND_LINE_MARK.split('/')))).isFile()
  } catch {
    return false
  }
}

/** The folder inside the command line client's state where links and sync state live. */
export function commandLineSyncDir(environment: HostEnvironment = {}): string {
  return path.join(commandLineStateDir(environment), 'cloud-sync')
}

/**
 * Where a ZenNotes desktop app on this computer keeps its data: Electron's
 * `userData` for an app named ZenNotes. A development build can be pointed
 * elsewhere with the variable the app itself reads, and that place is looked
 * at first.
 */
export function desktopDataDirs(environment: HostEnvironment = {}): string[] {
  const { env, platform, home } = resolved(environment)
  const standard =
    platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support', 'ZenNotes')
      : platform === 'win32'
        ? path.join(value(env, 'APPDATA') ?? path.join(home, 'AppData', 'Roaming'), 'ZenNotes')
        : path.join(value(env, 'XDG_CONFIG_HOME') ?? path.join(home, '.config'), 'ZenNotes')
  const override = value(env, 'ZENNOTES_USER_DATA_PATH')
  return override ? [path.resolve(override), standard] : [standard]
}

/** The folder inside a desktop data folder where links and sync state live. */
export function desktopSyncDir(dataDir: string): string {
  return path.join(dataDir, 'cloud-sync')
}

export interface HostLink {
  vault_id: string
  vault_name: string
}

/**
 * The link a sync host keeps for a folder, read from that host's storage.
 *
 * A host files a folder under the path it knows it by, which may be a
 * symlink where another host has the real path, so every spelling the
 * caller has is tried.
 */
export async function readHostLink(
  syncDir: string,
  roots: readonly string[]
): Promise<HostLink | null> {
  for (const fingerprint of new Set(roots.map((root) => rootFingerprint(root)))) {
    try {
      const parsed = JSON.parse(
        await fs.readFile(path.join(syncDir, 'links', `${fingerprint}.json`), 'utf8')
      ) as { vault_id?: unknown; vault_name?: unknown } | null
      if (!parsed || typeof parsed.vault_id !== 'string') continue
      return {
        vault_id: parsed.vault_id,
        vault_name: typeof parsed.vault_name === 'string' && parsed.vault_name ? parsed.vault_name : parsed.vault_id
      }
    } catch {
      // No record under this spelling, or one that cannot be read.
    }
  }
  return null
}

function resolved(environment: HostEnvironment): Required<HostEnvironment> {
  return {
    env: environment.env ?? process.env,
    platform: environment.platform ?? process.platform,
    home: environment.home ?? os.homedir()
  }
}

function value(env: NodeJS.ProcessEnv, name: string): string | null {
  return env[name]?.trim() || null
}
