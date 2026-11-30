import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import type {
  CloudPublishUploadRequest,
  CloudAccountStatus,
  CloudBackupSchedule,
  CloudBackupScheduleResponse,
  CloudBackupSnapshotItemCollection,
  CloudSyncManifestResponse,
  CloudSyncMutationRequest,
  CloudSyncVault
} from '@zennotes/bridge-contract/cloud-sync'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CLOUD_VAULT_SUPERSEDED_MESSAGE } from '@zennotes/shared-domain/cloud-vault-availability'
import { CloudServiceRequestError, createCloudSyncClient } from './cloud-sync-client'
import { DesktopCloudSyncService, type DesktopCloudSyncServiceDependencies } from './cloud-sync-service'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

async function setup(
  vaults: CloudSyncVault[] = [],
  fetchImplementation?: typeof fetch,
  accountStatus?: () => Promise<CloudAccountStatus>,
  withWindowSync?: DesktopCloudSyncServiceDependencies['withWindowSync']
) {
  const localRoot = await mkdtemp(path.join(os.tmpdir(), 'zennotes-local-vault-'))
  const storageDirectory = await mkdtemp(path.join(os.tmpdir(), 'zennotes-cloud-state-'))
  temporaryDirectories.push(localRoot, storageDirectory)
  const client = {
    account: vi.fn(async () => ({
      data: {
        user: { name: 'Ada', email: 'ada@example.com' },
        device: {
          id: 'device-1',
          name: 'Test Mac',
          platform: 'desktop' as const,
          app_version: '2.26.0'
        },
        features: {
          sync: { active: true, limits: null },
          backup: { active: false, limits: null },
          publish: { active: false, limits: null }
        }
      }
    })),
    listPublishedNotes: vi.fn(async () => ({ data: [] })),
    publishNote: vi.fn(async () => ({
      id: 42,
      slug: 'published-note',
      url: 'https://zennotes.org/s/published-note'
    })),
    updatePublishedNote: vi.fn(async () => ({
      id: 42,
      slug: 'published-note',
      url: 'https://zennotes.org/s/published-note'
    })),
    unpublishNote: vi.fn(async () => {}),
    listVaults: vi.fn(async () => ({ data: vaults })),
    createVault: vi.fn(async (name: string) => ({
      data: {
        id: 'vault-created',
        name,
        cursor: 0,
        created_at: '2026-08-10T12:00:00.000Z',
        updated_at: '2026-08-10T12:00:00.000Z'
      }
    })),
    createEncryptedVault: vi.fn(async () => {
      throw new Error('Encrypted vaults are not part of these tests.')
    }),
    supersedeVault: vi.fn(async () => {}),
    keysetApi: vi.fn(() => ({
      getKeyset: async () => null,
      createKeyset: async () => {
        throw new Error('Keysets are not part of these tests.')
      },
      updateKeyset: async () => {
        throw new Error('Keysets are not part of these tests.')
      }
    })),
    deleteVault: vi.fn(async () => {}),
    manifest: vi.fn(
      async (): Promise<CloudSyncManifestResponse> => ({
        data: [],
        cursor: 0,
        next_page: null
      })
    ),
    changes: vi.fn(async () => ({ data: [], cursor: 0, has_more: false })),
    revision: vi.fn(async (_vaultId: string, itemId: string, revision: number) => {
      const data = 'Last synced copy'
      return {
        data: {
          item_id: itemId,
          revision,
          path: 'note.md',
          kind: 'text' as const,
          deleted: false,
          content: {
            encoding: 'utf8' as const,
            data,
            sha256: createHash('sha256').update(data).digest('hex'),
            byte_length: Buffer.byteLength(data),
            media_type: 'text/markdown'
          }
        }
      }
    }),
    mutate: vi.fn(async (_vaultId: string, body: CloudSyncMutationRequest) => ({
      acknowledged: body.mutations.map((mutation, index) => ({
        operation_id: mutation.operation_id,
        item_id: mutation.item_id,
        revision: 1,
        sequence: index + 1
      })),
      conflicts: [],
      cursor: body.mutations.length
    })),
    listBackups: vi.fn(async () => ({ data: [] })),
    backupSchedule: vi.fn(async (): Promise<CloudBackupScheduleResponse> => ({
      data: {
        enabled: false,
        frequency: 'daily' as const,
        next_backup_at: null,
        last_backup_at: null
      }
    })),
    updateBackupSchedule: vi.fn(async (_vaultId: string, enabled: boolean) => ({
      data: {
        enabled,
        frequency: 'daily' as const,
        next_backup_at: enabled ? '2026-08-11T12:00:00.000Z' : null,
        last_backup_at: null
      }
    })),
    listBackupItems: vi.fn(async (): Promise<CloudBackupSnapshotItemCollection> => ({ data: [] })),
    createBackup: vi.fn(async (_vaultId: string, label?: string) => ({
      data: {
        id: 'backup-1',
        label: label ?? null,
        status: 'pending' as const,
        cursor: 0,
        item_count: 0,
        total_bytes: 0,
        archive_bytes: null,
        expires_at: null,
        created_at: '2026-08-10T12:00:00.000Z'
      }
    })),
    deleteBackup: vi.fn(async () => {}),
    createBackupRestore: vi.fn(async () => ({
      data: {
        id: 'restore-1',
        backup_id: 'backup-1',
        mode: 'replace' as const,
        status: 'completed' as const,
        expected_cursor: 0,
        start_cursor: 0,
        end_cursor: 1,
        restored_items: 1,
        deleted_items: 0,
        error: null,
        created_at: '2026-08-10T12:00:00.000Z',
        updated_at: '2026-08-10T12:00:00.000Z'
      }
    })),
    backupRestore: vi.fn(),
    restoreBackupNote: vi.fn(async () => ({
      data: {
        id: 'note-restore-1',
        status: 'completed' as const,
        item_id: 'item-1',
        path: 'note.md',
        revision: 2,
        cursor: 1,
        error_code: null,
        created_at: '2026-08-10T12:00:00.000Z'
      }
    })),
    backupDownloadPath: vi.fn(
      (vaultId: string, backupId: string) =>
        `/api/v1/vaults/${vaultId}/backups/${backupId}/download`
    ),
    createPublishUpload: vi.fn(async (body: CloudPublishUploadRequest) => ({
      data: {
        id: '01upload',
        expires_at: '2026-08-10T12:30:00.000Z',
        uploads: body.assets.map((asset) => ({
          ref: asset.ref,
          method: 'PUT' as const,
          url: `https://storage.test/${asset.ref}`,
          headers: {}
        }))
      }
    })),
    abortPublishUpload: vi.fn(async () => {}),
    uploadPublishAsset: vi.fn(async () => {})
  }
  // The host writes vault settings through its own normalizer; here it only
  // has to be handed the right ones.
  const setVaultSettings = vi.fn<DesktopCloudSyncServiceDependencies['setVaultSettings']>(
    async () => {}
  )
  const service = new DesktopCloudSyncService({
    storageDirectory,
    accountStatus:
      accountStatus ??
      (async () => ({
        state: 'connected',
        account: {
          base_url: 'https://zennotes.org',
          user: { name: 'Ada', email: 'ada@example.com' },
          device: { id: 'device-1', name: 'Test Mac', platform: 'desktop' },
          connected_at: '2026-08-10T12:00:00.000Z'
        }
      })),
    getSecret: async () => 'secret-token',
    createClient: () => client,
    setVaultSettings,
    fetchImplementation,
    withWindowSync,
    now: () => new Date('2026-08-10T12:00:00.000Z')
  })
  return { service, client, localRoot, storageDirectory, setVaultSettings }
}

describe('DesktopCloudSyncService', () => {
  it('probes incoming changes without locking windows or advancing the saved cursor', async () => {
    const prepare = vi.fn(async (_root, run) => run())
    const vault = { id: 'vault-1', name: 'Notes', cursor: 0, created_at: '2026-09-14T12:00:00Z', updated_at: '2026-09-14T12:00:00Z' }
    const { service, client, localRoot } = await setup([vault], undefined, undefined, prepare)
    await service.link(localRoot, vault.id)
    expect(await service.hasRemoteChanges(localRoot)).toBe(true)
    await service.sync(localRoot)
    prepare.mockClear()
    expect(await service.hasRemoteChanges(localRoot)).toBe(false)
    client.manifest.mockResolvedValue({ data: [], cursor: 1, next_page: null })
    expect(await service.hasRemoteChanges(localRoot)).toBe(true)
    expect(await service.hasRemoteChanges(localRoot)).toBe(true)
    expect(client.manifest).toHaveBeenLastCalledWith(vault.id, { includeContent: false, perPage: 1 })
    expect(prepare).not.toHaveBeenCalled()
    await service.unlink(localRoot)
    expect(await service.hasRemoteChanges(localRoot)).toBe(false)
  })

  it('prepares windows before taking the vault lock and coalesces preparation', async () => {
    let prepared!: () => void
    const gate = new Promise<void>((resolve) => { prepared = resolve })
    let prepareWork = async (): Promise<void> => {}
    const prepare = vi.fn<NonNullable<DesktopCloudSyncServiceDependencies['withWindowSync']>>(async (_root, run) => {
      await gate
      await prepareWork()
      return await run()
    })
    const vault: CloudSyncVault = {
      id: 'vault-1', name: 'Notes', cursor: 0,
      created_at: '2026-08-10T12:00:00.000Z', updated_at: '2026-08-10T12:00:00.000Z'
    }
    const { service, client, localRoot } = await setup([vault], undefined, undefined, prepare)
    await service.link(localRoot, vault.id)
    // getConflict uses the same exclusive queue as saveConflictDraft. If the
    // sync takes that lock first, this awaited read would deadlock.
    prepareWork = async () => {
      await expect(service.getConflict(localRoot, 'not-pending')).rejects.toThrow()
    }
    const first = service.sync(localRoot)
    const second = service.sync(localRoot)
    expect(first).toBe(second)
    expect(prepare).toHaveBeenCalledOnce()
    expect(client.manifest).not.toHaveBeenCalled()
    prepared()
    await Promise.all([first, second])
    expect(client.manifest).toHaveBeenCalledOnce()
  })

  // Settings differ between devices, so sync asks instead of picking. Doing
  // nothing keeps this device's settings, which are already in use.
  it('answers the settings question either way', async () => {
    const { service, localRoot, setVaultSettings } = await setup([])
    const settingsPath = path.join(localRoot, '.zennotes', 'vault.json')
    const parkedPath = path.join(localRoot, '.zennotes', 'vault.cloud-conflict.json')
    await mkdir(path.join(localRoot, '.zennotes'), { recursive: true })
    await writeFile(settingsPath, JSON.stringify({ favorites: ['local.md'] }))

    expect(await service.settingsConflict(localRoot)).toBeNull()

    await writeFile(parkedPath, JSON.stringify({ favorites: ['cloud.md'] }))
    // The cloud's copy travels with the question, so the app can show what
    // differs and let the user answer one section at a time.
    expect(await service.settingsConflict(localRoot)).toEqual({
      path: '.zennotes/vault.json',
      cloud_path: '.zennotes/vault.cloud-conflict.json',
      cloud_settings: { favorites: ['cloud.md'] }
    })

    // Keeping this device's settings drops the pending copy and changes nothing.
    await service.resolveSettingsConflict(localRoot, 'local')
    expect(await service.settingsConflict(localRoot)).toBeNull()
    expect(JSON.parse(await readFile(settingsPath, 'utf8')).favorites).toEqual(['local.md'])
    expect(setVaultSettings).not.toHaveBeenCalled()

    // Taking the cloud's hands them to the host, which writes them through the
    // vault's own normalizer. The desktop app's side of that is checked in
    // apps/desktop/src/main/cloud-settings-conflict.test.ts.
    await writeFile(parkedPath, JSON.stringify({ favorites: ['cloud.md'] }))
    await service.resolveSettingsConflict(localRoot, 'cloud')
    expect(await service.settingsConflict(localRoot)).toBeNull()
    expect(setVaultSettings).toHaveBeenCalledExactlyOnceWith(localRoot, { favorites: ['cloud.md'] })
  })

  it('refuses to apply cloud settings that are not readable', async () => {
    const { service, localRoot } = await setup([])
    await mkdir(path.join(localRoot, '.zennotes'), { recursive: true })
    await writeFile(path.join(localRoot, '.zennotes', 'vault.json'), JSON.stringify({}))
    await writeFile(path.join(localRoot, '.zennotes', 'vault.cloud-conflict.json'), 'not json')

    await expect(service.resolveSettingsConflict(localRoot, 'cloud')).rejects.toThrow(
      'could not be read'
    )
    // The question stays open rather than resolving itself badly, and is
    // asked whole-file: there are no contents to compare.
    expect(await service.settingsConflict(localRoot)).toEqual({
      path: '.zennotes/vault.json',
      cloud_path: '.zennotes/vault.cloud-conflict.json'
    })
  })

  it('links only a vault owned by the connected account', async () => {
    const remoteVault: CloudSyncVault = {
      id: 'vault-1',
      name: 'Notes',
      cursor: 0,
      created_at: '2026-08-10T12:00:00.000Z',
      updated_at: '2026-08-10T12:00:00.000Z'
    }
    const { service, localRoot } = await setup([remoteVault])

    await expect(service.link(localRoot, 'other-vault')).rejects.toThrow('not available')
    await expect(service.link(localRoot, remoteVault.id)).resolves.toMatchObject({
      vault_id: remoteVault.id,
      vault_name: remoteVault.name
    })
    await expect(service.linkedVault(localRoot)).resolves.toMatchObject({
      vault_id: remoteVault.id
    })
  })

  it('returns the server-authoritative feature set', async () => {
    const { service } = await setup()

    await expect(service.serviceAccount()).resolves.toMatchObject({
      features: {
        sync: { active: true, limits: null },
        backup: { active: false, limits: null },
        publish: { active: false, limits: null }
      }
    })
  })

  it('publishes, updates, and unpublishes through the connected account', async () => {
    const { service, client } = await setup()
    const input = {
      note_path: 'Notes/Launch.md',
      title: 'Launch',
      markdown: '# Launch'
    }

    const files = { localPath: () => null, readRemote: async () => new Uint8Array() }

    await expect(service.listPublishedNotes()).resolves.toEqual([])
    await expect(service.publishNote(input, files)).resolves.toMatchObject({ id: 42 })
    await expect(service.updatePublishedNote(42, input, files)).resolves.toMatchObject({ id: 42 })
    await expect(service.unpublishNote(42)).resolves.toBeUndefined()

    expect(client.publishNote).toHaveBeenCalledWith({ ...input, assets: [] })
    expect(client.updatePublishedNote).toHaveBeenCalledWith(42, { ...input, assets: [] })
    expect(client.unpublishNote).toHaveBeenCalledWith(42)
  })

  it('stages a note\'s attachments from disk and publishes naming the upload', async () => {
    const { service, client, localRoot } = await setup()
    const photo = path.join(localRoot, 'attachements', 'photo.png')
    await mkdir(path.dirname(photo), { recursive: true })
    await writeFile(photo, Buffer.from([1, 2, 3]))
    const input = {
      note_path: 'Notes/Launch.md',
      title: 'Launch',
      markdown: '![Photo](photo.png)',
      assets: [{ ref: 'photo.png', name: 'photo.png', mime: 'image/png', path: 'attachements/photo.png' }]
    }
    const files = { localPath: (rel: string) => path.join(localRoot, rel), readRemote: vi.fn() }

    await expect(service.publishNote(input, files)).resolves.toMatchObject({ id: 42 })

    expect(client.createPublishUpload).toHaveBeenCalledWith({
      assets: [{
        ref: 'photo.png',
        name: 'photo.png',
        mime: 'image/png',
        byte_length: 3,
        sha256: createHash('sha256').update(Buffer.from([1, 2, 3])).digest('hex')
      }]
    })
    expect(client.uploadPublishAsset).toHaveBeenCalledWith(
      { ref: 'photo.png', method: 'PUT', url: 'https://storage.test/photo.png', headers: {} },
      { mime: 'image/png', byteLength: 3, file: photo }
    )
    expect(client.publishNote).toHaveBeenCalledWith({
      note_path: 'Notes/Launch.md',
      title: 'Launch',
      markdown: '![Photo](photo.png)',
      upload_id: '01upload',
      asset_refs: ['photo.png']
    })
    expect(files.readRemote).not.toHaveBeenCalled()
  })

  it('treats the optional published-note list as empty when publishing is unavailable', async () => {
    const disconnected = await setup([], undefined, async () => ({
      state: 'disconnected',
      account: null
    }))

    await expect(disconnected.service.listPublishedNotes()).resolves.toEqual([])
    expect(disconnected.client.listPublishedNotes).not.toHaveBeenCalled()

    const connected = await setup()
    connected.client.listPublishedNotes.mockRejectedValueOnce(
      new CloudServiceRequestError('Publishing is not included.', 403, 'FEATURE_NOT_ENTITLED')
    )

    await expect(connected.service.listPublishedNotes()).resolves.toEqual([])
  })

  it('still surfaces unexpected failures while listing published notes', async () => {
    const { service, client } = await setup()
    client.listPublishedNotes.mockRejectedValueOnce(new Error('Network unavailable'))

    await expect(service.listPublishedNotes()).rejects.toThrow('Network unavailable')
  })

  it('creates, links, and uploads an untracked local vault', async () => {
    const { service, client, localRoot } = await setup()
    await writeFile(path.join(localRoot, 'Note.md'), '# Local note')

    await service.createAndLink(localRoot, 'My Notes')
    const result = await service.sync(localRoot)

    expect(client.createVault).toHaveBeenCalledWith('My Notes')
    expect(client.mutate).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ pulled: 0, pushed: 1, conflicts: [] })
  })

  it('inspects and resolves a same-path first-sync conflict through the host service', async () => {
    const remoteVault: CloudSyncVault = {
      id: 'vault-1',
      name: 'Notes',
      cursor: 1,
      created_at: '2026-08-10T12:00:00.000Z',
      updated_at: '2026-08-10T12:00:00.000Z'
    }
    let signedIn = true
    const { service, client, localRoot } = await setup([remoteVault], undefined, async () =>
      signedIn
        ? {
            state: 'connected',
            account: {
              base_url: 'https://zennotes.org',
              user: { name: 'Ada', email: 'ada@example.com' },
              device: { id: 'device-1', name: 'Test Mac', platform: 'desktop' },
              connected_at: '2026-08-10T12:00:00.000Z'
            }
          }
        : { state: 'disconnected', account: null }
    )
    await service.link(localRoot, remoteVault.id)
    await writeFile(path.join(localRoot, 'Note.md'), 'latest local edit')
    const cloudText = 'older cloud edit'
    const cloudHash = createHash('sha256').update(cloudText).digest('hex')
    client.manifest.mockResolvedValue({
      data: [
        {
          item_id: 'item-remote',
          path: 'Note.md',
          kind: 'text',
          revision: 3,
          sha256: cloudHash,
          byte_length: Buffer.byteLength(cloudText),
          media_type: 'text/markdown',
          content: {
            encoding: 'utf8',
            data: cloudText,
            sha256: cloudHash,
            byte_length: Buffer.byteLength(cloudText),
            media_type: 'text/markdown'
          }
        }
      ],
      cursor: 1,
      next_page: null
    })

    const summary = await service.sync(localRoot)
    const conflict = summary.pending_conflicts![0]!
    await expect(service.getConflict(localRoot, conflict.id)).resolves.toMatchObject({
      local: { text: 'latest local edit' },
      cloud: { text: cloudText }
    })

    // What is waiting can be listed from stored state alone: the same list
    // the run reported, with no request and nobody signed in.
    const requests = client.manifest.mock.calls.length + client.changes.mock.calls.length
    signedIn = false
    await expect(service.pendingConflicts(localRoot)).resolves.toEqual(summary.pending_conflicts)
    signedIn = true
    expect(client.manifest.mock.calls.length + client.changes.mock.calls.length).toBe(requests)

    await service.resolveConflict(localRoot, {
      conflict_id: conflict.id,
      choice: 'cloud',
      expected_local_sha256: createHash('sha256').update('latest local edit').digest('hex'),
      expected_cloud_revision: 3
    })
    expect(await readFile(path.join(localRoot, 'Note.md'), 'utf8')).toBe(cloudText)
    await expect(service.pendingConflicts(localRoot)).resolves.toEqual([])
    await expect(service.sync(localRoot)).resolves.toMatchObject({
      bootstrap_conflicts: [],
      pending_conflicts: [],
      pushed: 0
    })
  })

  it('has nothing waiting for a folder that is not linked', async () => {
    const { service, localRoot } = await setup()

    await expect(service.pendingConflicts(localRoot)).resolves.toEqual([])
  })

  it('deletes the remote vault before removing the local device link', async () => {
    const remoteVault: CloudSyncVault = {
      id: 'vault-1',
      name: 'Notes',
      cursor: 0,
      created_at: '2026-08-10T12:00:00.000Z',
      updated_at: '2026-08-10T12:00:00.000Z'
    }
    const { service, client, localRoot } = await setup([remoteVault])
    await service.link(localRoot, remoteVault.id)

    await expect(service.deleteLinkedVault(localRoot)).resolves.toBeUndefined()

    expect(client.deleteVault).toHaveBeenCalledWith(remoteVault.id)
    await expect(service.linkedVault(localRoot)).resolves.toBeNull()
  })

  it('coalesces overlapping sync runs for the same local vault', async () => {
    const remoteVault: CloudSyncVault = {
      id: 'vault-1',
      name: 'Notes',
      cursor: 0,
      created_at: '2026-08-10T12:00:00.000Z',
      updated_at: '2026-08-10T12:00:00.000Z'
    }
    const { service, client, localRoot } = await setup([remoteVault])
    await service.link(localRoot, remoteVault.id)

    await Promise.all([service.sync(localRoot), service.sync(localRoot)])

    expect(client.manifest).toHaveBeenCalledTimes(1)
  })

  it('waits for an active sync before saving a conflict draft', async () => {
    const remoteVault: CloudSyncVault = {
      id: 'vault-1',
      name: 'Notes',
      cursor: 1,
      created_at: '2026-08-10T12:00:00.000Z',
      updated_at: '2026-08-10T12:00:00.000Z'
    }
    const { service, client, localRoot } = await setup([remoteVault])
    await service.link(localRoot, remoteVault.id)
    await writeFile(path.join(localRoot, 'Note.md'), 'latest local edit')
    const cloudText = 'older cloud edit'
    const cloudHash = createHash('sha256').update(cloudText).digest('hex')
    client.manifest.mockResolvedValue({
      data: [
        {
          item_id: 'item-remote',
          path: 'Note.md',
          kind: 'text',
          revision: 3,
          sha256: cloudHash,
          byte_length: Buffer.byteLength(cloudText),
          media_type: 'text/markdown',
          content: {
            encoding: 'utf8',
            data: cloudText,
            sha256: cloudHash,
            byte_length: Buffer.byteLength(cloudText),
            media_type: 'text/markdown'
          }
        }
      ],
      cursor: 1,
      next_page: null
    })
    const conflict = (await service.sync(localRoot)).pending_conflicts![0]!

    let releaseChanges!: (value: { data: []; cursor: number; has_more: false }) => void
    client.changes.mockReset().mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseChanges = resolve
        })
    )
    const syncing = service.sync(localRoot)
    await vi.waitFor(() => expect(client.changes).toHaveBeenCalledOnce())
    let draftSaved = false
    const saving = service.saveConflictDraft(localRoot, conflict.id, 'careful draft').then(() => {
      draftSaved = true
    })

    await Promise.resolve()
    expect(draftSaved).toBe(false)
    releaseChanges({ data: [], cursor: 1, has_more: false })
    await syncing
    await saving

    await expect(service.getConflict(localRoot, conflict.id)).resolves.toMatchObject({
      draft_text: 'careful draft'
    })
  })

  it('does not start a sync while a conflict decision is being saved', async () => {
    const remoteVault: CloudSyncVault = {
      id: 'vault-1',
      name: 'Notes',
      cursor: 1,
      created_at: '2026-08-10T12:00:00.000Z',
      updated_at: '2026-08-10T12:00:00.000Z'
    }
    const { service, client, localRoot } = await setup([remoteVault])
    await service.link(localRoot, remoteVault.id)
    await writeFile(path.join(localRoot, 'Note.md'), 'latest local edit')
    const cloudText = 'older cloud edit'
    const cloudHash = createHash('sha256').update(cloudText).digest('hex')
    client.manifest.mockResolvedValue({
      data: [
        {
          item_id: 'item-remote',
          path: 'Note.md',
          kind: 'text',
          revision: 3,
          sha256: cloudHash,
          byte_length: Buffer.byteLength(cloudText),
          media_type: 'text/markdown',
          content: {
            encoding: 'utf8',
            data: cloudText,
            sha256: cloudHash,
            byte_length: Buffer.byteLength(cloudText),
            media_type: 'text/markdown'
          }
        }
      ],
      cursor: 1,
      next_page: null
    })
    const conflict = (await service.sync(localRoot)).pending_conflicts![0]!

    let releaseMutation!: () => void
    client.mutate.mockImplementationOnce(async (_vaultId, body) => {
      await new Promise<void>((resolve) => {
        releaseMutation = resolve
      })
      return {
        acknowledged: body.mutations.map((mutation) => ({
          operation_id: mutation.operation_id,
          item_id: mutation.item_id,
          revision: 4,
          sequence: 2
        })),
        conflicts: [],
        cursor: 2
      }
    })
    const resolving = service.resolveConflict(localRoot, {
      conflict_id: conflict.id,
      choice: 'local',
      expected_local_sha256: createHash('sha256').update('latest local edit').digest('hex'),
      expected_cloud_revision: 3
    })
    await vi.waitFor(() => expect(client.mutate).toHaveBeenCalledOnce())

    client.changes.mockClear()
    const syncing = service.sync(localRoot)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(client.changes).not.toHaveBeenCalled()

    releaseMutation()
    await resolving
    await syncing
  })

  it('hands the window why the last automatic backup did not happen, as the service sent it', async () => {
    const remoteVault: CloudSyncVault = {
      id: 'vault-1',
      name: 'Notes',
      cursor: 0,
      created_at: '2026-08-10T12:00:00.000Z',
      updated_at: '2026-08-10T12:00:00.000Z'
    }
    const { service, client, localRoot } = await setup([remoteVault])
    await service.link(localRoot, remoteVault.id)
    const schedule: CloudBackupSchedule = {
      enabled: true,
      frequency: 'daily',
      next_backup_at: '2026-10-05T03:00:00.000Z',
      last_backup_at: '2026-10-02T03:00:00.000Z',
      last_failure: {
        code: 'AUTOMATIC_BACKUP_FAILED',
        message: 'The latest automatic backup failed after several attempts.',
        details: { message: 'The automatic backup could not be created after several attempts.' },
        occurred_at: '2026-10-04T03:00:00.000Z'
      }
    }
    client.backupSchedule.mockResolvedValueOnce({ data: schedule })

    await expect(service.backupSchedule(localRoot)).resolves.toEqual(schedule)
  })

  it('manages backups only through the linked cloud vault', async () => {
    const remoteVault: CloudSyncVault = {
      id: 'vault-1',
      name: 'Notes',
      cursor: 0,
      created_at: '2026-08-10T12:00:00.000Z',
      updated_at: '2026-08-10T12:00:00.000Z'
    }
    const { service, client, localRoot } = await setup([remoteVault])
    await service.link(localRoot, remoteVault.id)

    await expect(service.listBackups(localRoot)).resolves.toEqual([])
    await expect(service.backupSchedule(localRoot)).resolves.toMatchObject({
      enabled: false
    })
    await expect(service.updateBackupSchedule(localRoot, true)).resolves.toMatchObject({
      enabled: true
    })
    await expect(service.listBackupItems(localRoot, 'backup-1')).resolves.toEqual([])
    client.listBackupItems.mockResolvedValueOnce({
      data: [],
      meta: { current_page: 3, last_page: 4, per_page: 50, total: 180 }
    })
    await expect(
      service.listBackupItemsPage(localRoot, 'backup-1', { page: 3, search: 'plan' })
    ).resolves.toEqual({ items: [], page: 3, lastPage: 4, total: 180, search: 'plan' })
    expect(client.listBackupItems).toHaveBeenLastCalledWith('vault-1', 'backup-1', {
      page: 3,
      search: 'plan'
    })
    await expect(service.listBackupItemsPage(localRoot, 'backup-1', {})).resolves.toEqual({
      items: [],
      page: 1,
      lastPage: 1,
      total: 0,
      search: ''
    })
    await expect(service.createBackup(localRoot, 'Release day')).resolves.toMatchObject({
      id: 'backup-1',
      label: 'Release day'
    })
    await expect(service.deleteBackup(localRoot, 'backup-1')).resolves.toBeUndefined()
    await expect(service.restoreBackup(localRoot, 'backup-1')).resolves.toMatchObject({
      restore: { status: 'completed' },
      sync: { cursor: 0 }
    })
    await expect(service.restoreBackupNote(localRoot, 'backup-1', 42)).resolves.toMatchObject({
      restore: { status: 'completed' },
      sync: { cursor: 0 }
    })

    expect(client.createBackup).toHaveBeenCalledWith('vault-1', 'Release day')
    expect(client.deleteBackup).toHaveBeenCalledWith('vault-1', 'backup-1')
    expect(client.updateBackupSchedule).toHaveBeenCalledWith('vault-1', true)
    expect(client.listBackupItems).toHaveBeenCalledWith('vault-1', 'backup-1')
    expect(client.restoreBackupNote).toHaveBeenCalledWith(
      'vault-1',
      'backup-1',
      42,
      expect.objectContaining({ expected_cursor: 0 })
    )
  })

  it('streams an authenticated backup archive to the selected file', async () => {
    const remoteVault: CloudSyncVault = {
      id: 'vault-1',
      name: 'Notes',
      cursor: 0,
      created_at: '2026-08-10T12:00:00.000Z',
      updated_at: '2026-08-10T12:00:00.000Z'
    }
    const fetchImplementation = vi.fn<typeof fetch>(
      async () =>
        new Response(new Uint8Array([31, 139, 8, 0]), {
          status: 200,
          headers: { 'Content-Type': 'application/gzip' }
        })
    )
    const { service, localRoot } = await setup([remoteVault], fetchImplementation)
    const destination = path.join(localRoot, 'backup.json.gz')
    await service.link(localRoot, remoteVault.id)

    await service.downloadBackup(localRoot, 'backup-1', destination)

    expect([...(await readFile(destination))]).toEqual([31, 139, 8, 0])
    expect(fetchImplementation).toHaveBeenCalledWith(
      'https://zennotes.org/api/v1/vaults/vault-1/backups/backup-1/download',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer secret-token'
        })
      })
    )
  })

  it('does not create a backup after a conflicting sync', async () => {
    const remoteVault: CloudSyncVault = {
      id: 'vault-1',
      name: 'Notes',
      cursor: 1,
      created_at: '2026-08-10T12:00:00.000Z',
      updated_at: '2026-08-10T12:00:00.000Z'
    }
    const { service, client, localRoot } = await setup([remoteVault])
    await service.link(localRoot, remoteVault.id)
    vi.spyOn(service, 'sync').mockResolvedValue({
      cursor: 1,
      pulled: 0,
      pushed: 0,
      conflicts: [],
      bootstrap_conflicts: [
        {
          code: 'BOOTSTRAP_CONTENT_CONFLICT',
          item_id: 'item-1',
          path: 'Note.md',
          local_sha256: 'a'.repeat(64),
          remote_sha256: 'b'.repeat(64)
        }
      ],
      local_conflicts: []
    })

    await expect(service.createBackup(localRoot)).rejects.toThrow('Some files are waiting for review')
    expect(client.createBackup).not.toHaveBeenCalled()
  })

  it('says which plan limit a refused backup ran into before the error crosses IPC', async () => {
    const remoteVault: CloudSyncVault = {
      id: 'vault-1',
      name: 'Notes',
      cursor: 0,
      created_at: '2026-08-10T12:00:00.000Z',
      updated_at: '2026-08-10T12:00:00.000Z'
    }
    const { service, client, localRoot } = await setup([remoteVault])
    await service.link(localRoot, remoteVault.id)
    const cloud = createCloudSyncClient(
      'https://zennotes.org',
      'secret-token',
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: {
              code: 'BACKUP_QUOTA_EXCEEDED',
              message: 'This backup would exceed your plan limits.',
              details: { limit: 'max_snapshot_items', current: 12_345, allowed: 10_000 }
            }
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } }
        )
      )
    )
    const refusal = await cloud.createBackup('vault-1').catch((error: unknown) => error)
    client.createBackup.mockRejectedValueOnce(refusal)

    const thrown = await service.createBackup(localRoot, 'Release day').catch((error: unknown) => error)

    // ipcMain.handle sends a rejection to the window as String(error), so the
    // details must already be in the sentence.
    expect(String(thrown)).toBe(
      'Error: This vault has 12,345 files, and backups on your plan hold up to 10,000. Remove files you no longer need, or contact support to raise the limit.'
    )
    expect((thrown as Error).cause).toBeInstanceOf(CloudServiceRequestError)
  })
})


describe('deleted Cloud vault recovery (#791)', () => {
  const cloudVault = (id = 'vault-1'): CloudSyncVault => ({
    id, name: id, cursor: 0,
    created_at: '2026-09-16T12:00:00.000Z', updated_at: '2026-09-16T12:00:00.000Z'
  })
  const missing = () => new CloudServiceRequestError(
    'The requested resource was not found.', 404, 'NOT_FOUND'
  )
  const fingerprint = (value: string) => createHash('sha256').update(value).digest('hex')
  const savedStatePath = (storage: string, root: string, id = 'vault-1') => path.join(
    storage, 'states', fingerprint(path.resolve(root)), fingerprint('https://zennotes.org'),
    `${fingerprint(id)}.json`
  )

  it('unlinks only the confirmed missing association and removes its sync state without touching local notes', async () => {
    const { service, client, localRoot, storageDirectory } = await setup([cloudVault(), cloudVault('vault-2')])
    await service.link(localRoot, 'vault-1')
    await service.sync(localRoot)
    const otherRoot = await mkdtemp(path.join(os.tmpdir(), 'zennotes-other-vault-'))
    temporaryDirectories.push(otherRoot)
    const otherLink = await service.link(otherRoot, 'vault-2')
    await service.sync(otherRoot)
    const otherState = await readFile(savedStatePath(storageDirectory, otherRoot, 'vault-2'))
    const note = Buffer.from('---\ntitle: Keep me\n---\r\nUnsent local edit 📝\r\n')
    await writeFile(path.join(localRoot, 'note.md'), note)
    client.changes.mockRejectedValue(missing())
    client.manifest.mockRejectedValue(missing())

    await expect(service.sync(localRoot)).rejects.toThrow()

    expect(await service.linkedVault(localRoot)).toBeNull()
    await expect(readFile(savedStatePath(storageDirectory, localRoot))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(path.join(localRoot, 'note.md'))).toEqual(note)
    expect(await service.linkedVault(otherRoot)).toEqual(otherLink)
    expect(await readFile(savedStatePath(storageDirectory, otherRoot, 'vault-2'))).toEqual(otherState)
    expect((await service.serviceAccount()).user.email).toBe('ada@example.com')
    expect(client.deleteVault).not.toHaveBeenCalled()
  })

  it('archives every byte of unresolved conflict drafts outside active sync state without overwriting earlier recoveries', async () => {
    const { service, client, localRoot, storageDirectory } = await setup([cloudVault()])
    const snapshots: Buffer[] = []
    const draft = 'Unsent merge draft\r\nKeep every byte 📝\r\n'
    await writeFile(path.join(localRoot, 'Note.md'), 'local version')
    for (let attempt = 1; attempt <= 2; attempt++) {
      const cloudText = 'cloud version'
      const content = {
        encoding: 'utf8' as const, data: cloudText,
        sha256: createHash('sha256').update(cloudText).digest('hex'),
        byte_length: Buffer.byteLength(cloudText), media_type: 'text/markdown'
      }
      client.changes.mockResolvedValue({ data: [], cursor: 1, has_more: false })
      client.manifest.mockResolvedValue({
        data: [{ item_id: 'item-1', path: 'Note.md', kind: 'text', revision: 2,
          sha256: content.sha256, byte_length: content.byte_length, media_type: content.media_type, content }],
        cursor: 1, next_page: null
      })
      await service.link(localRoot, 'vault-1')
      const conflict = (await service.sync(localRoot)).pending_conflicts![0]!
      await service.saveConflictDraft(localRoot, conflict.id, `${draft}${attempt}`)
      snapshots.push(await readFile(savedStatePath(storageDirectory, localRoot)))
      client.changes.mockRejectedValue(missing())
      client.manifest.mockRejectedValue(missing())
      await expect(service.sync(localRoot)).rejects.toThrow()
      await expect(readFile(savedStatePath(storageDirectory, localRoot))).rejects.toMatchObject({ code: 'ENOENT' })
    }
    const recoveryFiles: string[] = []
    const collect = async (directory: string): Promise<void> => {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name)
        if (file === path.join(storageDirectory, 'states')) continue
        if (entry.isDirectory()) await collect(file)
        else if (entry.isFile()) recoveryFiles.push(file)
      }
    }
    await collect(storageDirectory)
    const archivedBytes = await Promise.all(recoveryFiles.map((file) => readFile(file)))
    for (const snapshot of snapshots) {
      expect(archivedBytes.filter((bytes) => bytes.equals(snapshot))).toHaveLength(1)
    }
    expect(await readFile(path.join(localRoot, 'Note.md'), 'utf8')).toBe('local version')
    expect(await service.linkedVault(localRoot)).toBeNull()
  })

  it('clears a deleted association discovered by the background metadata probe', async () => {
    const { service, client, localRoot } = await setup([cloudVault()])
    await service.link(localRoot, 'vault-1')
    await service.sync(localRoot)
    client.manifest.mockRejectedValue(missing())

    await service.hasRemoteChanges(localRoot).catch(() => undefined)

    expect(await service.linkedVault(localRoot)).toBeNull()
    client.manifest.mockClear()
    expect(await service.hasRemoteChanges(localRoot)).toBe(false)
    expect(client.manifest).not.toHaveBeenCalled()
  })

  it.each([
    ['offline', new Error('Network unavailable')],
    ['unauthenticated', new CloudServiceRequestError('Sign in again', 401, 'UNAUTHENTICATED')],
    ['forbidden', new CloudServiceRequestError('Access denied', 403, 'FORBIDDEN')],
    ['server failure', new CloudServiceRequestError('Try later', 503, null)],
    ['unstructured proxy 404', new CloudServiceRequestError('Not found', 404, null)],
    ['410 without Cloud\'s code', new CloudServiceRequestError('Gone', 410, null)]
  ])('keeps the association and cursor after %s', async (_label, failure) => {
    const { service, client, localRoot, storageDirectory } = await setup([cloudVault()])
    const link = await service.link(localRoot, 'vault-1')
    await service.sync(localRoot)
    const statePath = savedStatePath(storageDirectory, localRoot)
    const state = await readFile(statePath)
    client.changes.mockRejectedValue(failure)
    client.manifest.mockRejectedValue(failure)

    await expect(service.sync(localRoot)).rejects.toThrow()
    await service.hasRemoteChanges(localRoot).catch(() => undefined)

    expect(await service.linkedVault(localRoot)).toEqual(link)
    expect(await readFile(statePath)).toEqual(state)
  })

  it('keeps a link when an individual resource is missing but its vault still exists', async () => {
    const { service, client, localRoot } = await setup([cloudVault()])
    const link = await service.link(localRoot, 'vault-1')
    await service.sync(localRoot)
    await writeFile(path.join(localRoot, 'note.md'), 'Local note still exists')
    client.mutate.mockRejectedValue(missing())
    // The authenticated vault-level confirmation still succeeds. A missing
    // item, revision or upload must not be mistaken for a deleted vault.
    client.manifest.mockResolvedValue({ data: [], cursor: 0, next_page: null })

    await expect(service.sync(localRoot)).rejects.toThrow()

    expect(await service.linkedVault(localRoot)).toEqual(link)
    expect(await readFile(path.join(localRoot, 'note.md'), 'utf8')).toBe('Local note still exists')
  })

  it('keeps the association if confirming a resource 404 fails due to authentication or network', async () => {
    const { service, client, localRoot } = await setup([cloudVault()])
    const link = await service.link(localRoot, 'vault-1')
    await service.sync(localRoot)
    client.changes.mockRejectedValue(missing())
    client.manifest.mockRejectedValue(new CloudServiceRequestError('Sign in again', 401, 'UNAUTHENTICATED'))

    await expect(service.sync(localRoot)).rejects.toThrow()

    expect(await service.linkedVault(localRoot)).toEqual(link)
  })

  it('does not unlink a replacement association when an older sync finally reports deletion', async () => {
    const { service, client, localRoot } = await setup([cloudVault(), cloudVault('vault-2')])
    await service.link(localRoot, 'vault-1')
    await service.sync(localRoot)
    let begin!: () => void
    let fail!: (error: Error) => void
    const started = new Promise<void>((resolve) => { begin = resolve })
    client.changes.mockImplementationOnce(async () => {
      begin()
      return await new Promise<never>((_resolve, reject) => { fail = reject })
    })
    client.manifest.mockRejectedValue(missing())
    const pending = service.sync(localRoot)
    const rejected = expect(pending).rejects.toThrow()
    await started
    const replacement = await service.link(localRoot, 'vault-2')
    fail(missing())
    await rejected

    expect(await service.linkedVault(localRoot)).toEqual(replacement)
  })
})

describe('Cloud vault replaced by an encrypted one', () => {
  const cloudVault = (): CloudSyncVault => ({
    id: 'vault-1', name: 'Notes', cursor: 0,
    created_at: '2026-10-13T12:00:00.000Z', updated_at: '2026-10-13T12:00:00.000Z'
  })
  const superseded = () => new CloudServiceRequestError(
    'This vault was replaced by an end-to-end encrypted vault. Update ZenNotes on this device to keep syncing it.',
    410, 'VAULT_SUPERSEDED', { successor_vault_id: 'vault-2' }
  )
  const fingerprint = (value: string) => createHash('sha256').update(value).digest('hex')
  const savedStatePath = (storage: string, root: string) => path.join(
    storage, 'states', fingerprint(path.resolve(root)), fingerprint('https://zennotes.org'),
    `${fingerprint('vault-1')}.json`
  )

  it('unlinks on the first 410 and says the vault is now encrypted, leaving local notes alone', async () => {
    const { service, client, localRoot, storageDirectory } = await setup([cloudVault()])
    await service.link(localRoot, 'vault-1')
    await service.sync(localRoot)
    const note = Buffer.from('Unsent local edit 📝\r\n')
    await writeFile(path.join(localRoot, 'note.md'), note)
    client.changes.mockRejectedValue(superseded())
    client.manifest.mockRejectedValue(superseded())

    await expect(service.sync(localRoot)).rejects.toThrow(CLOUD_VAULT_SUPERSEDED_MESSAGE)

    expect(await service.linkedVault(localRoot)).toBeNull()
    await expect(readFile(savedStatePath(storageDirectory, localRoot))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(path.join(localRoot, 'note.md'))).toEqual(note)
    expect(client.deleteVault).not.toHaveBeenCalled()
  })

  it('unlinks the same way when the background probe meets the 410 first', async () => {
    const { service, client, localRoot } = await setup([cloudVault()])
    await service.link(localRoot, 'vault-1')
    await service.sync(localRoot)
    client.manifest.mockRejectedValue(superseded())

    await expect(service.hasRemoteChanges(localRoot)).rejects.toThrow(CLOUD_VAULT_SUPERSEDED_MESSAGE)

    expect(await service.linkedVault(localRoot)).toBeNull()
    client.manifest.mockClear()
    expect(await service.hasRemoteChanges(localRoot)).toBe(false)
    expect(client.manifest).not.toHaveBeenCalled()
  })
})
