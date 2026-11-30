import os from 'node:os'
import path from 'node:path'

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

  const configDir =
    set('ZENNOTES_CONFIG_DIR') ??
    (set('XDG_CONFIG_HOME')
      ? path.join(set('XDG_CONFIG_HOME')!, 'zennotes')
      : platform === 'win32'
        ? path.join(set('APPDATA') ?? path.join(home, 'AppData', 'Roaming'), 'zennotes')
        : path.join(home, '.config', 'zennotes'))

  const stateDir =
    set('ZENNOTES_CLOUD_HOME') ??
    (set('XDG_STATE_HOME')
      ? path.join(set('XDG_STATE_HOME')!, 'zennotes-cloud')
      : platform === 'win32'
        ? path.join(set('LOCALAPPDATA') ?? path.join(home, 'AppData', 'Local'), 'zennotes-cloud')
        : path.join(home, '.local', 'state', 'zennotes-cloud'))

  // Electron's `userData` for an app named ZenNotes. A development build can
  // be pointed elsewhere with the same variable the app itself reads.
  const desktopDefault =
    platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support', 'ZenNotes')
      : platform === 'win32'
        ? path.join(set('APPDATA') ?? path.join(home, 'AppData', 'Roaming'), 'ZenNotes')
        : path.join(set('XDG_CONFIG_HOME') ?? path.join(home, '.config'), 'ZenNotes')
  const desktopOverride = set('ZENNOTES_USER_DATA_PATH')
  const desktopDataDirs = desktopOverride
    ? [path.resolve(desktopOverride), desktopDefault]
    : [desktopDefault]

  return {
    configDir: path.resolve(configDir),
    tokenFile: path.join(path.resolve(configDir), 'cloud.json'),
    stateDir: path.resolve(stateDir),
    accountDir: path.join(path.resolve(stateDir), 'account'),
    syncDir: path.join(path.resolve(stateDir), 'cloud-sync'),
    locksDir: path.join(path.resolve(stateDir), 'locks'),
    foldersDir: path.join(path.resolve(stateDir), 'folders'),
    desktopDataDirs
  }
}
