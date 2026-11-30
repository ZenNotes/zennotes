import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DesktopCloudSyncService } from '@zennotes/cloud-node/cloud-sync-service'
import { setVaultSettings } from './vault'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

/**
 * The Cloud sync service lives in `@zennotes/cloud-node` and is handed the
 * way to write vault settings, because the vault layer is this app's. Its own
 * tests check that the right settings are handed over. This one checks the
 * half only the desktop app can: wired the way `index.ts` wires it, taking
 * the Cloud's copy lands in vault.json through the vault's own normalizer.
 */
describe('a settings conflict answered in the desktop app', () => {
  it('writes the cloud’s settings through the vault’s own normalizer', async () => {
    const localRoot = await mkdtemp(path.join(os.tmpdir(), 'zennotes-local-vault-'))
    const storageDirectory = await mkdtemp(path.join(os.tmpdir(), 'zennotes-cloud-state-'))
    temporaryDirectories.push(localRoot, storageDirectory)
    const service = new DesktopCloudSyncService({
      storageDirectory,
      accountStatus: async () => ({ state: 'disconnected', account: null }),
      getSecret: async () => null,
      createClient: () => {
        throw new Error('Answering a settings conflict needs no connection.')
      },
      setVaultSettings
    })
    const settingsPath = path.join(localRoot, '.zennotes', 'vault.json')
    const parkedPath = path.join(localRoot, '.zennotes', 'vault.cloud-conflict.json')
    await mkdir(path.join(localRoot, '.zennotes'), { recursive: true })
    await writeFile(settingsPath, JSON.stringify({ favorites: ['local.md'] }))
    await writeFile(parkedPath, JSON.stringify({ favorites: ['cloud.md'] }))

    await service.resolveSettingsConflict(localRoot, 'cloud')

    expect(await service.settingsConflict(localRoot)).toBeNull()
    const written = JSON.parse(await readFile(settingsPath, 'utf8')) as Record<string, unknown>
    expect(written.favorites).toEqual(['cloud.md'])
    // The normalizer filled in what the parked copy did not say, which a
    // plain copy of the file would not have.
    expect(written.primaryNotesLocation).toBeDefined()
  })
})
