import os from 'node:os'
import path from 'node:path'
import { commandLineStateDir, desktopDataDirs } from '@zennotes/cloud-node/cloud-sync-hosts'

/** Every place this client reads or writes outside a vault. */
export interface HeadlessPaths {
  /** The folder `zn` keeps its settings in. The sign-in token lives here. */
  configDir: string
  tokenFile: string
  /** Links, sync state, locks and the account record. Never inside a vault. */
  stateDir: string
  /** The signed-in account and a sign-in that is still waiting for its answer. */
  accountDir: string
  /** Links and sync state, laid out as the desktop app lays out its own. */
  syncDir: string
  locksDir: string
  /** One record per linked folder: where it is and how its last run went. */
  foldersDir: string
  /** Decisions handed to a run that is holding a folder, and its answers. */
  requestsDir: string
  /** Where a ZenNotes app on this machine keeps its data, to see what it syncs. */
  desktopDataDirs: string[]
}

export interface PathEnvironment {
  env: NodeJS.ProcessEnv
  platform: NodeJS.Platform
  home: string
}

export function resolvePaths(
  environment: Partial<PathEnvironment> = {}
): HeadlessPaths {
  const env = environment.env ?? process.env
  const platform = environment.platform ?? process.platform
  const home = environment.home ?? os.homedir()
  const set = (name: string): string | null => env[name]?.trim() || null

  const configDir = path.resolve(
    set('ZENNOTES_CONFIG_DIR') ??
      (set('XDG_CONFIG_HOME')
        ? path.join(set('XDG_CONFIG_HOME')!, 'zennotes')
        : platform === 'win32'
          ? path.join(set('APPDATA') ?? path.join(home, 'AppData', 'Roaming'), 'zennotes')
          : path.join(home, '.config', 'zennotes'))
  )

  // Where this client's state is, and where the app's is, are each known in
  // one place that both programs read: each has to find the other's links.
  const stateDir = commandLineStateDir({ env, platform, home })

  return {
    configDir,
    tokenFile: path.join(configDir, 'cloud.json'),
    stateDir,
    accountDir: path.join(stateDir, 'account'),
    syncDir: path.join(stateDir, 'cloud-sync'),
    locksDir: path.join(stateDir, 'locks'),
    foldersDir: path.join(stateDir, 'folders'),
    requestsDir: path.join(stateDir, 'requests'),
    desktopDataDirs: desktopDataDirs({ env, platform, home })
  }
}
