import { mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { COMMAND_LINE_MARK, commandLineSyncDir } from '@zennotes/cloud-node/cloud-sync-hosts'
import { DesktopCloudSyncService } from '@zennotes/cloud-node/cloud-sync-service'
import { refuseCommandLineFolder } from './cloud-other-host'

const scratch: string[] = []
afterEach(async () => {
  await Promise.all(scratch.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

async function tempDir(label: string): Promise<string> {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), `zen-other-host-${label}-`)))
  scratch.push(directory)
  return directory
}

const markFile = (folder: string): string => path.join(folder, ...COMMAND_LINE_MARK.split('/'))

/**
 * The command line client, linking a folder the way it really does: a link
 * record through the shared sync service, in its own state folder, and its
 * mark in the folder.
 */
async function commandLineLinks(stateHome: string, folder: string): Promise<void> {
  const client = {
    listVaults: async () => ({
      data: [{ id: 'vault-1', name: 'Work', cursor: 0, created_at: 'x', updated_at: 'x' }]
    })
  }
  const service = new DesktopCloudSyncService({
    storageDirectory: commandLineSyncDir({ env: { ZENNOTES_CLOUD_HOME: stateHome } }),
    accountStatus: async () => ({
      state: 'connected',
      account: {
        base_url: 'https://zennotes.org',
        user: { name: 'Ada', email: 'ada@example.com' },
        device: { id: 'device-1', name: 'zn-cloud on box', platform: 'cli' },
        connected_at: '2026-11-30T12:00:00.000Z'
      }
    }),
    getSecret: async () => 'token',
    createClient: () => client as never,
    setVaultSettings: async () => undefined
  })
  await service.link(folder, 'vault-1')
  await mkdir(path.dirname(markFile(folder)), { recursive: true })
  await writeFile(markFile(folder), JSON.stringify({ vault_id: 'vault-1', linked_at: '2026-11-30T12:00:00.000Z' }))
}

describe('a folder the command line client syncs', () => {
  it('is refused, and the refusal names the vault and both ways out', async () => {
    const stateHome = await tempDir('state')
    const vault = await tempDir('vault')
    await commandLineLinks(stateHome, vault)

    const refusal = refuseCommandLineFolder(vault, { env: { ZENNOTES_CLOUD_HOME: stateHome } })

    await expect(refusal).rejects.toThrow(/zn-cloud already syncs this folder with the Cloud vault “Work”/)
    // With the client: unlink. Without it: the one file that says so.
    await expect(refusal).rejects.toThrow(/zn-cloud unlink/)
    await expect(refusal).rejects.toThrow(/delete \.zennotes\/zn-cloud\.json in the folder/)
  })

  it('is found when the app knows the folder by a symlink', async () => {
    const stateHome = await tempDir('state')
    const vault = await tempDir('vault')
    const holder = await tempDir('links')
    const alias = path.join(holder, 'notes')
    // A junction on Windows, where a plain symlink needs a privilege.
    await symlink(vault, alias, 'junction')
    await commandLineLinks(stateHome, vault)

    await expect(refuseCommandLineFolder(alias, { env: { ZENNOTES_CLOUD_HOME: stateHome } })).rejects.toThrow(
      /zn-cloud already syncs this folder with the Cloud vault “Work”/
    )
  })

  it('is refused when the client keeps its records where this app does not look', async () => {
    // A variable in a shell profile moves the client's state. An app started
    // from the Dock never sees that variable and looks in the usual place.
    const whereTheClientKeepsThem = await tempDir('state')
    const whereTheAppLooks = await tempDir('elsewhere')
    const vault = await tempDir('vault')
    await commandLineLinks(whereTheClientKeepsThem, vault)

    const refusal = refuseCommandLineFolder(vault, { env: { ZENNOTES_CLOUD_HOME: whereTheAppLooks } })

    await expect(refusal).rejects.toThrow(/zn-cloud already syncs this folder on this computer/)
    await expect(refusal).rejects.toThrow(/zn-cloud unlink/)
  })

  it('is refused when the client’s record cannot be read', async () => {
    const stateHome = await tempDir('state')
    const vault = await tempDir('vault')
    await commandLineLinks(stateHome, vault)
    const links = path.join(commandLineSyncDir({ env: { ZENNOTES_CLOUD_HOME: stateHome } }), 'links')
    const [file] = await readdir(links)
    await writeFile(path.join(links, file!), '{ not json')

    await expect(refuseCommandLineFolder(vault, { env: { ZENNOTES_CLOUD_HOME: stateHome } })).rejects.toThrow(
      /zn-cloud already syncs this folder on this computer/
    )
  })

  it('lets every other folder through', async () => {
    const stateHome = await tempDir('state')
    const linked = await tempDir('vault')
    const other = await tempDir('other')
    await commandLineLinks(stateHome, linked)

    await expect(refuseCommandLineFolder(other, { env: { ZENNOTES_CLOUD_HOME: stateHome } })).resolves.toBeUndefined()
  })

  it('lets a folder through on a computer the client has never run on', async () => {
    const vault = await tempDir('vault')
    const nowhere = path.join(await tempDir('home'), 'never-made')

    await expect(refuseCommandLineFolder(vault, { env: { ZENNOTES_CLOUD_HOME: nowhere } })).resolves.toBeUndefined()
  })

  it('lets a folder through once its mark is gone, which is the way out when the client is', async () => {
    // The client will not sync a folder without its mark, so a folder
    // without one has no second sync client, whatever records were left.
    const stateHome = await tempDir('state')
    const vault = await tempDir('vault')
    await commandLineLinks(stateHome, vault)
    await rm(markFile(vault))

    await expect(refuseCommandLineFolder(vault, { env: { ZENNOTES_CLOUD_HOME: stateHome } })).resolves.toBeUndefined()
  })

  it('does not take a folder of that name for the mark', async () => {
    const vault = await tempDir('vault')
    await mkdir(markFile(vault), { recursive: true })

    await expect(refuseCommandLineFolder(vault, { env: {} })).resolves.toBeUndefined()
  })
})
