import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  commandLineStateDir,
  commandLineSyncDir,
  desktopDataDirs,
  desktopSyncDir,
  readHostLink
} from './cloud-sync-hosts'
import { rootFingerprint } from './cloud-sync-service'

const scratch: string[] = []
afterEach(async () => {
  await Promise.all(scratch.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

// Written with this system's separators, so the same test reads true on
// Windows, where `/home/ada` gains a drive letter.
const at = (...parts: string[]): string => path.resolve(path.join(...parts))
const home = at('/home/ada')

describe('where each sync host keeps its records', () => {
  it('finds the command line client by its own variable, then XDG, then the default', () => {
    expect(commandLineStateDir({ env: {}, platform: 'linux', home })).toBe(
      at(home, '.local', 'state', 'zennotes-cloud')
    )
    expect(commandLineStateDir({ env: { XDG_STATE_HOME: at('/x/state') }, platform: 'linux', home })).toBe(
      at('/x/state', 'zennotes-cloud')
    )
    expect(
      commandLineStateDir({
        env: { XDG_STATE_HOME: at('/x/state'), ZENNOTES_CLOUD_HOME: at('/own') },
        platform: 'linux',
        home
      })
    ).toBe(at('/own'))
    expect(commandLineStateDir({ env: { LOCALAPPDATA: at('/local') }, platform: 'win32', home })).toBe(
      at('/local', 'zennotes-cloud')
    )
    expect(commandLineSyncDir({ env: {}, platform: 'darwin', home })).toBe(
      at(home, '.local', 'state', 'zennotes-cloud', 'cloud-sync')
    )
  })

  it('finds the desktop app where each system keeps an app named ZenNotes', () => {
    expect(desktopDataDirs({ env: {}, platform: 'darwin', home })).toEqual([
      path.join(home, 'Library', 'Application Support', 'ZenNotes')
    ])
    expect(desktopDataDirs({ env: {}, platform: 'linux', home })).toEqual([path.join(home, '.config', 'ZenNotes')])
    expect(desktopDataDirs({ env: { APPDATA: at('/roaming') }, platform: 'win32', home })).toEqual([
      path.join(at('/roaming'), 'ZenNotes')
    ])
    // A development build pointed elsewhere is looked at first.
    expect(desktopDataDirs({ env: { ZENNOTES_USER_DATA_PATH: at('/dev/data') }, platform: 'darwin', home })).toEqual([
      at('/dev/data'),
      path.join(home, 'Library', 'Application Support', 'ZenNotes')
    ])
    expect(desktopSyncDir(at('/dev/data'))).toBe(path.join(at('/dev/data'), 'cloud-sync'))
  })
})

describe('reading the link another host keeps for a folder', () => {
  async function syncDir(): Promise<string> {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'zen-hosts-'))
    scratch.push(directory)
    await mkdir(path.join(directory, 'links'), { recursive: true })
    return directory
  }
  const record = (directory: string, root: string, body: string): Promise<void> =>
    writeFile(path.join(directory, 'links', `${rootFingerprint(root)}.json`), body)

  it('finds it under any spelling of the folder the caller has', async () => {
    const directory = await syncDir()
    await record(directory, at('/vaults/real'), JSON.stringify({ vault_id: 'v1', vault_name: 'Work' }))

    expect(await readHostLink(directory, [at('/vaults/alias'), at('/vaults/real')])).toEqual({
      vault_id: 'v1',
      vault_name: 'Work'
    })
    expect(await readHostLink(directory, [at('/vaults/alias')])).toBeNull()
  })

  it('names a vault by its id when the record has no name', async () => {
    const directory = await syncDir()
    await record(directory, at('/vaults/real'), JSON.stringify({ vault_id: 'v1' }))

    expect(await readHostLink(directory, [at('/vaults/real')])).toEqual({ vault_id: 'v1', vault_name: 'v1' })
  })

  it('takes neither a damaged record nor a missing folder for a link', async () => {
    const directory = await syncDir()
    await record(directory, at('/vaults/real'), '{ not json')
    await record(directory, at('/vaults/other'), JSON.stringify({ vault_name: 'No id' }))

    expect(await readHostLink(directory, [at('/vaults/real'), at('/vaults/other')])).toBeNull()
    expect(await readHostLink(path.join(directory, 'never-made'), [at('/vaults/real')])).toBeNull()
  })
})
