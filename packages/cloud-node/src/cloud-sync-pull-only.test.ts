import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  CloudSyncChange,
  CloudSyncContent,
  CloudSyncManifestResponse,
  CloudSyncMutationRequest,
  CloudSyncMutationResponse,
  CloudSyncRevisionResponse
} from '@zennotes/bridge-contract/cloud-sync'
import type { CloudSyncRemote } from '@zennotes/shared-domain/cloud-sync-coordinator'
import { createDesktopCloudSyncCoordinator } from './cloud-sync-filesystem'
import { DesktopCloudSyncService, rootFingerprint } from './cloud-sync-service'

const scratch: string[] = []
afterEach(async () => {
  await Promise.all(scratch.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

function content(text: string): CloudSyncContent {
  return {
    encoding: 'utf8',
    data: text,
    sha256: createHash('sha256').update(text).digest('hex'),
    byte_length: Buffer.byteLength(text),
    media_type: 'text/markdown'
  }
}

/** A vault in Cloud that other devices change, and that counts every attempt to write to it. */
function cloud() {
  let sequence = 0
  const items = new Map<string, { item_id: string; path: string; revision: number; content: CloudSyncContent; deleted: boolean }>()
  const changes: CloudSyncChange[] = []
  const history = new Map<string, Array<{ revision: number; path: string; deleted: boolean; content?: CloudSyncContent }>>()
  const writes: CloudSyncMutationRequest[] = []

  const put = (itemPath: string, text: string): void => {
    const existing = [...items.values()].find((item) => !item.deleted && item.path === itemPath)
    const next = {
      item_id: existing?.item_id ?? `item-${randomUUID()}`,
      path: itemPath,
      revision: (existing?.revision ?? 0) + 1,
      content: content(text),
      deleted: false
    }
    sequence += 1
    items.set(next.item_id, next)
    history.set(next.item_id, [...(history.get(next.item_id) ?? []), { revision: next.revision, path: itemPath, deleted: false, content: next.content }])
    changes.push({ sequence, item_id: next.item_id, type: 'upsert', path: itemPath, previous_path: null, revision: next.revision, content: next.content })
  }
  const remove = (itemPath: string): void => {
    const existing = [...items.values()].find((item) => !item.deleted && item.path === itemPath)!
    sequence += 1
    const next = { ...existing, revision: existing.revision + 1, deleted: true }
    items.set(next.item_id, next)
    history.get(next.item_id)!.push({ revision: next.revision, path: itemPath, deleted: true })
    changes.push({ sequence, item_id: next.item_id, type: 'delete', path: itemPath, previous_path: null, revision: next.revision })
  }

  const remote: CloudSyncRemote = {
    manifest: async (_vaultId, options): Promise<CloudSyncManifestResponse> => ({
      data: [...items.values()]
        .filter((item) => !item.deleted)
        .map((item) => ({
          item_id: item.item_id,
          path: item.path,
          kind: 'text' as const,
          revision: item.revision,
          sha256: item.content.sha256,
          byte_length: item.content.byte_length,
          media_type: item.content.media_type,
          ...(options.includeContent ? { content: item.content } : {})
        })),
      cursor: sequence,
      next_page: null
    }),
    changes: async (_vaultId, after) => ({
      data: changes.filter((change) => change.sequence > after),
      cursor: sequence,
      has_more: false
    }),
    revision: async (_vaultId, itemId, revision): Promise<CloudSyncRevisionResponse> => {
      const entries = history.get(itemId) ?? []
      const entry = entries.find((candidate) => candidate.revision === revision)!
      const latest = [...entries].reverse().find((candidate) => candidate.revision <= revision && candidate.content)
      return {
        data: { item_id: itemId, revision, path: entry.path, kind: 'text', deleted: entry.deleted, content: latest?.content ?? null }
      }
    },
    // A device that may only read is refused here by the real service. Any
    // call at all is a failure of the thing under test.
    mutate: async (_vaultId, body): Promise<CloudSyncMutationResponse> => {
      writes.push(body)
      throw new Error('This device is read only.')
    }
  }
  return { remote, put, remove, writes, text: (itemPath: string) => {
    const item = [...items.values()].find((candidate) => !candidate.deleted && candidate.path === itemPath)
    return item && 'data' in item.content ? item.content.data : null
  } }
}

async function host(remote: CloudSyncRemote, pullOnly = true) {
  const vault = await mkdtemp(path.join(os.tmpdir(), 'zen-pull-only-vault-'))
  const stateDirectory = await mkdtemp(path.join(os.tmpdir(), 'zen-pull-only-state-'))
  scratch.push(vault, stateDirectory)
  const coordinator = (): ReturnType<typeof createDesktopCloudSyncCoordinator> =>
    createDesktopCloudSyncCoordinator({
      root: vault,
      stateDirectory,
      vaultId: 'vault',
      remote,
      ...(pullOnly ? { coordinator: { pullOnly: true } } : {})
    })
  return {
    vault,
    sync: () => coordinator().sync(),
    coordinator,
    write: async (file: string, text: string): Promise<void> => {
      await mkdir(path.dirname(path.join(vault, file)), { recursive: true })
      await writeFile(path.join(vault, file), text)
    },
    read: (file: string): Promise<string | null> => readFile(path.join(vault, file), 'utf8').catch(() => null),
    files: async (): Promise<string[]> =>
      (await readdir(vault, { recursive: true, withFileTypes: true }))
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(vault, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
        .sort()
  }
}

describe('a host that may only read', () => {
  it('pulls what changed in Cloud and sends nothing of its own', async () => {
    const service = cloud()
    service.put('Hello.md', '# Hello\n')
    service.put('Plans/Trip.md', '# Trip\n')
    service.put('Old.md', '# Old\n')
    service.put('Moves.md', '# Moves\n')
    const reader = await host(service.remote)
    await reader.sync()
    expect(await reader.files()).toEqual(['Hello.md', 'Moves.md', 'Old.md', 'Plans/Trip.md'])

    // Everything a person can do to a folder, done on the reading host.
    await reader.write('Hello.md', '# Hello\n\nEdited on the reader.\n')
    await reader.write('Mine.md', '# Mine\n')
    await rm(path.join(reader.vault, 'Old.md'))
    await rename(path.join(reader.vault, 'Moves.md'), path.join(reader.vault, 'Moved.md'))
    // And meanwhile another device adds a note.
    service.put('FromPhone.md', '# From a phone\n')

    const run = await reader.sync()

    expect(service.writes).toEqual([])
    expect(run.pushed).toBe(0)
    expect(run.pulled).toBe(1)
    expect(await reader.read('FromPhone.md')).toBe('# From a phone\n')
    expect(run.localOnly).toEqual([
      { path: 'Hello.md', change: 'changed' },
      { path: 'Mine.md', change: 'added' },
      { path: 'Moved.md', change: 'moved' },
      { path: 'Old.md', change: 'deleted' }
    ])
    // Its own changes are still its own: nothing was put back or taken away.
    expect(await reader.read('Hello.md')).toBe('# Hello\n\nEdited on the reader.\n')
    expect(await reader.read('Mine.md')).toBe('# Mine\n')
    expect(await reader.read('Old.md')).toBeNull()
    expect(await reader.read('Moved.md')).toBe('# Moves\n')
    // And Cloud is as the other devices left it.
    expect(service.text('Hello.md')).toBe('# Hello\n')
    expect(service.text('Old.md')).toBe('# Old\n')
  })

  it('reports the same changes on every run, because nothing was acknowledged', async () => {
    const service = cloud()
    service.put('Hello.md', '# Hello\n')
    const reader = await host(service.remote)
    await reader.sync()
    await reader.write('Hello.md', '# Hello, edited\n')

    const first = await reader.sync()
    const second = await reader.sync()

    expect(first.localOnly).toEqual([{ path: 'Hello.md', change: 'changed' }])
    expect(second.localOnly).toEqual(first.localOnly)
    expect(service.writes).toEqual([])
  })

  it('has nothing to report when the folder is as Cloud has it', async () => {
    const service = cloud()
    service.put('Hello.md', '# Hello\n')
    const reader = await host(service.remote)

    const first = await reader.sync()
    const second = await reader.sync()

    expect(first).toMatchObject({ pulled: 1, pushed: 0, localOnly: [] })
    expect(second).toMatchObject({ pulled: 0, pushed: 0, localOnly: [] })
  })

  it('takes a deletion made in Cloud', async () => {
    const service = cloud()
    service.put('Hello.md', '# Hello\n')
    const reader = await host(service.remote)
    await reader.sync()
    service.remove('Hello.md')

    const run = await reader.sync()

    expect(run.pulled).toBe(1)
    expect(await reader.read('Hello.md')).toBeNull()
    expect(run.localOnly).toEqual([])
  })

  it('keeps both versions waiting when Cloud changes a file that was changed here', async () => {
    const service = cloud()
    service.put('Trip.md', '# Trip\n\nLeave at 8.\n')
    const reader = await host(service.remote)
    await reader.sync()
    await reader.write('Trip.md', '# Trip\n\nLeave at 7.\n')
    service.put('Trip.md', '# Trip\n\nLeave at 9.\n')

    const run = await reader.sync()

    expect(run.pendingConflicts).toMatchObject([{ path: 'Trip.md', kind: 'content' }])
    expect(await reader.read('Trip.md')).toBe('# Trip\n\nLeave at 7.\n')
    // A file that is waiting is not also counted as a change of this host's.
    expect(run.localOnly).toEqual([])
    expect(service.writes).toEqual([])
  })

  /** A reader with one file waiting: 7 here, 9 in Cloud, 8 before. */
  async function waiting() {
    const service = cloud()
    service.put('Trip.md', '# Trip\n\nLeave at 8.\n')
    const reader = await host(service.remote)
    await reader.sync()
    await reader.write('Trip.md', '# Trip\n\nLeave at 7.\n')
    service.put('Trip.md', '# Trip\n\nLeave at 9.\n')
    const run = await reader.sync()
    const conflict = run.pendingConflicts[0]!
    const details = await reader.coordinator().getConflict(conflict.id)
    const settle = (resolution: Record<string, unknown>): Promise<void> =>
      reader.coordinator().resolveConflict({
        conflict_id: conflict.id,
        expected_local_sha256: details.local.sha256,
        expected_cloud_revision: details.cloud.revision,
        ...resolution
      } as never)
    return { service, reader, settle }
  }

  it('settles for Cloud’s version by taking it', async () => {
    const { service, reader, settle } = await waiting()

    await settle({ choice: 'cloud' })
    const run = await reader.sync()

    expect(await reader.read('Trip.md')).toBe('# Trip\n\nLeave at 9.\n')
    expect(run).toMatchObject({ pendingConflicts: [], localOnly: [] })
    expect(service.writes).toEqual([])
  })

  it('settles for its own version by keeping it here, and Cloud keeps its own', async () => {
    const { service, reader, settle } = await waiting()

    await settle({ choice: 'local' })
    const run = await reader.sync()

    expect(service.writes).toEqual([])
    expect(await reader.read('Trip.md')).toBe('# Trip\n\nLeave at 7.\n')
    expect(service.text('Trip.md')).toBe('# Trip\n\nLeave at 9.\n')
    // No longer a question: from now on it is one of this host's changes.
    expect(run.pendingConflicts).toEqual([])
    expect(run.localOnly).toEqual([{ path: 'Trip.md', change: 'changed' }])
  })

  it('asks again when Cloud changes a file whose own version was kept here', async () => {
    const { service, reader, settle } = await waiting()
    await settle({ choice: 'local' })
    await reader.sync()
    service.put('Trip.md', '# Trip\n\nLeave at 10.\n')

    const run = await reader.sync()

    // Cloud's new version does not quietly replace what was kept.
    expect(run.pendingConflicts).toMatchObject([{ path: 'Trip.md' }])
    expect(await reader.read('Trip.md')).toBe('# Trip\n\nLeave at 7.\n')
  })

  it('settles for both by keeping its own as a second file, here only', async () => {
    const { service, reader, settle } = await waiting()

    await settle({ choice: 'both', keep_both_path: 'Trip (this device).md' })
    const run = await reader.sync()

    expect(service.writes).toEqual([])
    expect(await reader.read('Trip.md')).toBe('# Trip\n\nLeave at 9.\n')
    expect(await reader.read('Trip (this device).md')).toBe('# Trip\n\nLeave at 7.\n')
    expect(run.localOnly).toEqual([{ path: 'Trip (this device).md', change: 'added' }])
  })

  it('settles for a combined text by writing it here', async () => {
    const { service, reader, settle } = await waiting()

    await settle({ choice: 'merged', merged_text: '# Trip\n\nLeave at 8:30.\n' })
    const run = await reader.sync()

    expect(service.writes).toEqual([])
    expect(await reader.read('Trip.md')).toBe('# Trip\n\nLeave at 8:30.\n')
    expect(service.text('Trip.md')).toBe('# Trip\n\nLeave at 9.\n')
    expect(run.pendingConflicts).toEqual([])
    expect(run.localOnly).toEqual([{ path: 'Trip.md', change: 'changed' }])
  })

  it('fills a folder that has its own files, keeps them, and sends none', async () => {
    const service = cloud()
    service.put('Same.md', '# Same\n')
    service.put('Differs.md', '# From Cloud\n')
    service.put('OnlyCloud.md', '# Only in Cloud\n')
    const reader = await host(service.remote)
    await reader.write('Same.md', '# Same\n')
    await reader.write('Differs.md', '# From here\n')
    await reader.write('OnlyHere.md', '# Only here\n')

    const run = await reader.sync()

    expect(service.writes).toEqual([])
    expect(await reader.read('OnlyCloud.md')).toBe('# Only in Cloud\n')
    expect(await reader.read('Differs.md')).toBe('# From here\n')
    expect(run.pendingConflicts).toMatchObject([{ path: 'Differs.md' }])
    expect(run.localOnly).toEqual([{ path: 'OnlyHere.md', change: 'added' }])
  })

  it('will not send its own version of a file that differed at the first sync', async () => {
    const service = cloud()
    service.put('Differs.md', '# From Cloud\n')
    const reader = await host(service.remote)
    await reader.write('Differs.md', '# From here\n')
    const conflict = {
      code: 'BOOTSTRAP_CONTENT_CONFLICT' as const,
      item_id: 'item',
      path: 'Differs.md',
      local_sha256: content('# From here\n').sha256,
      remote_sha256: content('# From Cloud\n').sha256
    }

    // Both of these are settled by uploading, on a host that may write.
    await expect(reader.coordinator().resolveBootstrapConflict({ conflict, choice: 'local' })).rejects.toThrow(
      'may only read'
    )
    await expect(
      reader.coordinator().resolveBootstrapConflict({ conflict, choice: 'merged', merged_text: '# Both\n' })
    ).rejects.toThrow('may only read')

    expect(service.writes).toEqual([])
    expect(await reader.read('Differs.md')).toBe('# From here\n')
  })
})

describe('a vault that replaces another', () => {
  // After a clean sync into a replacement vault, a host retires the vault it
  // replaces: that says everything in the old one is in the new one.
  async function replacing(pullOnly: boolean) {
    const service = cloud()
    service.put('Note.md', '# Note\n')
    const vault = await mkdtemp(path.join(os.tmpdir(), 'zen-pull-only-replace-'))
    const storageDirectory = await mkdtemp(path.join(os.tmpdir(), 'zen-pull-only-store-'))
    scratch.push(vault, storageDirectory)
    const retired: string[] = []
    const client = {
      ...service.remote,
      listVaults: async () => ({
        data: [{ id: 'new-vault', name: 'Notes', cursor: 0, created_at: 'x', updated_at: 'x' }]
      }),
      supersedeVault: async (oldVaultId: string) => {
        retired.push(oldVaultId)
      }
    }
    const sync = new DesktopCloudSyncService({
      storageDirectory,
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
      setVaultSettings: async () => undefined,
      pullOnly: () => pullOnly
    })
    await sync.link(vault, 'new-vault')
    const linkFile = path.join(storageDirectory, 'links', `${rootFingerprint(vault)}.json`)
    const link = JSON.parse(await readFile(linkFile, 'utf8')) as Record<string, unknown>
    await writeFile(linkFile, JSON.stringify({ ...link, replaces_vault_id: 'old-vault' }))
    await sync.sync(vault)
    return { retired, link: JSON.parse(await readFile(linkFile, 'utf8')) as Record<string, unknown> }
  }

  it('is retired by a host that may write, once everything is in step', async () => {
    const { retired, link } = await replacing(false)

    expect(retired).toEqual(['old-vault'])
    expect(link['replaces_vault_id']).toBeUndefined()
  })

  it('is left alone by a host that may only read, which has sent nothing', async () => {
    const { retired, link } = await replacing(true)

    expect(retired).toEqual([])
    expect(link['replaces_vault_id']).toBe('old-vault')
  })
})
