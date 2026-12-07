import assert from 'node:assert/strict'
import { test } from 'vitest'
import { CLOUD_SYNC_SETTINGS_CONFLICT_PATH } from '@zennotes/shared-domain/cloud-sync'
import { MemoryVaultFileSystem } from './memory-fs'
import { resolveMobileCloudSettingsConflict } from './mobile-cloud-sync'
import { PortableVault } from './vault-fs'

// "Use the cloud's settings" on a phone wrote the parked copy through the
// vault's normalizer: keys reordered, defaults written out. The settings were
// the same, the file was not, so the next cloud change parked the same
// settings again and the question kept coming back (#1159).

const SETTINGS = '.zennotes/vault.json'

// Key order and spacing as a desktop writes them, daily notes in Journal.
const CLOUD = JSON.stringify(
  {
    primaryNotesLocation: 'root',
    dailyNotes: { enabled: true, directory: 'Journal', legacyPatterns: [], titlePattern: 'YYYY-MM-DD' },
    tasks: { includedFolders: ['Tasks'] },
    someFutureSetting: { kept: true }
  },
  null,
  4
)

function fixture() {
  const fs = new MemoryVaultFileSystem()
  const vault = new PortableVault('Fixture', fs)
  fs.put(SETTINGS, JSON.stringify({ primaryNotesLocation: 'root' }))
  fs.put(CLOUD_SYNC_SETTINGS_CONFLICT_PATH, CLOUD)
  return { fs, vault }
}

test("taking the cloud's settings keeps the cloud file byte for byte (#1159)", async () => {
  const { fs, vault } = fixture()
  await resolveMobileCloudSettingsConflict(vault, 'cloud')
  assert.equal(await fs.readTextOrNull(SETTINGS), CLOUD)
  assert.equal(await fs.readTextOrNull(CLOUD_SYNC_SETTINGS_CONFLICT_PATH), null)
  const settings = await vault.getVaultSettings()
  assert.equal(settings.primaryNotesLocation, 'root')
  assert.equal(settings.dailyNotes.directory, 'Journal')
  assert.deepEqual(settings.tasks, { includedFolders: ['Tasks'] })
})

test('a parked copy that is not a settings object changes nothing', async () => {
  const { fs, vault } = fixture()
  fs.put(CLOUD_SYNC_SETTINGS_CONFLICT_PATH, '[1, 2]')
  await assert.rejects(resolveMobileCloudSettingsConflict(vault, 'cloud'))
  assert.equal(await fs.readTextOrNull(SETTINGS), JSON.stringify({ primaryNotesLocation: 'root' }))
  await assert.rejects(vault.replaceVaultSettingsFile('not json'))
})

test("keeping this device's settings only drops the parked copy", async () => {
  const { fs, vault } = fixture()
  await resolveMobileCloudSettingsConflict(vault, 'local')
  assert.equal(await fs.readTextOrNull(SETTINGS), JSON.stringify({ primaryNotesLocation: 'root' }))
  assert.equal(await fs.readTextOrNull(CLOUD_SYNC_SETTINGS_CONFLICT_PATH), null)
})
