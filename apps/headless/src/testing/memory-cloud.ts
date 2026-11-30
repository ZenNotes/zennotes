import { createHash, randomUUID } from 'node:crypto'
import type {
  CloudSyncChange,
  CloudSyncContent,
  CloudSyncItemKind,
  CloudSyncManifestResponse,
  CloudSyncMutationRequest,
  CloudSyncMutationResponse,
  CloudSyncRevisionResponse,
  CloudSyncVault
} from '@zennotes/bridge-contract/cloud-sync'
import { CloudServiceRequestError } from '@zennotes/cloud-node/cloud-sync-client'

interface StoredItem {
  item_id: string
  path: string
  kind: CloudSyncItemKind
  revision: number
  content: CloudSyncContent
  deleted: boolean
}

interface StoredRevision {
  revision: number
  type: 'upsert' | 'move' | 'delete'
  path: string
  kind: CloudSyncItemKind
  content?: CloudSyncContent
}

interface StoredVault {
  vault: CloudSyncVault
  sequence: number
  items: Map<string, StoredItem>
  changes: CloudSyncChange[]
  revisions: Map<string, StoredRevision[]>
}

/**
 * ZenNotes Cloud's sync rules, in memory, for tests.
 *
 * It answers the way the service does where the engine can tell: a mutation
 * against a stale revision is refused, two live files cannot share a name,
 * every accepted change takes the next sequence number, and old revisions can
 * be read back. Content travels inline, which the engine supports for a remote
 * that offers no downloads. Signing in, uploads over the size limit and
 * encryption are the real service's business and are not imitated here.
 */
export class MemoryCloud {
  private readonly vaults = new Map<string, StoredVault>()
  private readonly superseded = new Set<string>()
  private readonly tokens = new Set<string>()
  /** Every sync request, for tests that count them. */
  readonly requests: string[] = []

  issueToken(): string {
    const token = `token-${randomUUID()}`
    this.tokens.add(token)
    return token
  }

  /** What removing a device on the website does. */
  revoke(token: string): void {
    this.tokens.delete(token)
  }

  addVault(name: string, options: { encrypted?: boolean } = {}): CloudSyncVault {
    const vault: CloudSyncVault = {
      id: `vault-${this.vaults.size + 1}`,
      name: options.encrypted ? 'Encrypted vault' : name,
      cursor: 0,
      created_at: '2026-11-30T12:00:00.000Z',
      updated_at: '2026-11-30T12:00:00.000Z',
      ...(options.encrypted
        ? {
            encryption: {
              scheme: 'zne1' as const,
              key_id: '0'.repeat(32),
              key_version: 1,
              vault_key_envelope: 'sealed',
              name: 'sealed'
            }
          }
        : {})
    }
    this.vaults.set(vault.id, { vault, sequence: 0, items: new Map(), changes: [], revisions: new Map() })
    return vault
  }

  removeVault(vaultId: string): void {
    this.vaults.delete(vaultId)
  }

  /** Another device replaced this vault with an end-to-end encrypted one. */
  supersedeVault(vaultId: string): void {
    this.vaults.delete(vaultId)
    this.superseded.add(vaultId)
    this.addVault('', { encrypted: true })
  }

  /** The live files of a vault, as path → text. */
  files(vaultId: string): Record<string, string> {
    const stored = this.vaults.get(vaultId)
    if (!stored) return {}
    return Object.fromEntries(
      [...stored.items.values()]
        .filter((item) => !item.deleted)
        .sort((left, right) => left.path.localeCompare(right.path))
        .map((item) => [item.path, text(item.content)])
    )
  }

  /** A change made by some other device: write or replace one file. */
  writeFromElsewhere(vaultId: string, path: string, data: string): void {
    const stored = this.vault(vaultId)
    const existing = [...stored.items.values()].find((item) => !item.deleted && item.path === path)
    const next: StoredItem = {
      item_id: existing?.item_id ?? `item-${randomUUID()}`,
      path,
      kind: 'text',
      revision: (existing?.revision ?? 0) + 1,
      content: textContent(data, path),
      deleted: false
    }
    this.record(stored, next, 'upsert', null)
  }

  /** The client the sync service asks for, bound to one device's token. */
  client(token: string): unknown {
    const guard = (request: string): void => {
      this.requests.push(request)
      if (!this.tokens.has(token)) {
        throw new CloudServiceRequestError('Unauthenticated.', 401, null)
      }
    }
    return {
      account: async () => {
        guard('account')
        return {
          data: {
            user: { name: 'Ada', email: 'ada@example.com' },
            device: { id: 'device-1', name: 'zn-cloud on test', platform: 'desktop', app_version: '0.0.0' },
            features: {
              sync: { active: true, limits: null },
              backup: { active: false, limits: null },
              publish: { active: false, limits: null }
            }
          }
        }
      },
      listVaults: async () => {
        guard('vaults')
        return { data: [...this.vaults.values()].map((stored) => ({ ...stored.vault, cursor: stored.sequence })) }
      },
      createVault: async (name: string) => {
        guard('create-vault')
        return { data: this.addVault(name) }
      },
      deleteVault: async (vaultId: string) => {
        guard('delete-vault')
        this.removeVault(vaultId)
      },
      manifest: async (
        vaultId: string,
        options: { includeContent?: boolean } = {}
      ): Promise<CloudSyncManifestResponse> => {
        guard('manifest')
        const stored = this.vault(vaultId)
        return {
          data: [...stored.items.values()]
            .filter((item) => !item.deleted)
            .map((item) => ({
              item_id: item.item_id,
              path: item.path,
              kind: item.kind,
              revision: item.revision,
              sha256: item.content.sha256,
              byte_length: item.content.byte_length,
              media_type: item.content.media_type,
              ...(options.includeContent ? { content: item.content } : {})
            })),
          cursor: stored.sequence,
          next_page: null
        }
      },
      changes: async (vaultId: string, after: number) => {
        guard('changes')
        const stored = this.vault(vaultId)
        return {
          data: stored.changes.filter((change) => change.sequence > after),
          cursor: stored.sequence,
          has_more: false
        }
      },
      revision: async (vaultId: string, itemId: string, revision: number): Promise<CloudSyncRevisionResponse> => {
        guard('revision')
        const history = this.vault(vaultId).revisions.get(itemId) ?? []
        const state = history.find((entry) => entry.revision === revision)
        if (!state) throw new CloudServiceRequestError('Revision not found.', 404, null)
        const content = [...history]
          .reverse()
          .find((entry) => entry.revision <= revision && entry.type === 'upsert')?.content
        return {
          data: {
            item_id: itemId,
            revision,
            path: state.path,
            kind: state.kind,
            deleted: state.type === 'delete',
            content: content ?? null
          }
        }
      },
      mutate: async (vaultId: string, body: CloudSyncMutationRequest): Promise<CloudSyncMutationResponse> => {
        guard('mutate')
        const stored = this.vault(vaultId)
        const response: CloudSyncMutationResponse = { acknowledged: [], conflicts: [], cursor: 0 }
        for (const mutation of body.mutations) {
          const current = stored.items.get(mutation.item_id)
          if (mutation.base_revision !== (current?.revision ?? null)) {
            response.conflicts.push({
              operation_id: mutation.operation_id,
              item_id: mutation.item_id,
              code: current?.deleted ? 'ITEM_DELETED' : 'REVISION_CONFLICT',
              current_revision: current?.revision ?? null,
              current_path: current?.deleted ? null : (current?.path ?? null)
            })
            continue
          }
          if (mutation.type !== 'delete') {
            const taken = [...stored.items.values()].find(
              (item) =>
                !item.deleted &&
                item.item_id !== mutation.item_id &&
                item.path.toLowerCase() === mutation.path.toLowerCase()
            )
            if (taken) {
              response.conflicts.push({
                operation_id: mutation.operation_id,
                item_id: mutation.item_id,
                code: 'PATH_CONFLICT',
                current_revision: current?.revision ?? null,
                current_path: taken.path
              })
              continue
            }
          }
          const revision = (current?.revision ?? 0) + 1
          const previousPath = current?.path ?? null
          const next: StoredItem =
            mutation.type === 'delete'
              ? { ...current!, revision, deleted: true }
              : mutation.type === 'move'
                ? { ...current!, path: mutation.path, revision, deleted: false }
                : {
                    item_id: mutation.item_id,
                    path: mutation.path,
                    kind: mutation.kind,
                    revision,
                    content: mutation.content,
                    deleted: false
                  }
          const sequence = this.record(stored, next, mutation.type, previousPath)
          response.acknowledged.push({
            operation_id: mutation.operation_id,
            item_id: mutation.item_id,
            revision,
            sequence
          })
        }
        response.cursor = stored.sequence
        return response
      }
    }
  }

  private vault(vaultId: string): StoredVault {
    if (this.superseded.has(vaultId)) {
      throw new CloudServiceRequestError('This vault was replaced.', 410, 'VAULT_SUPERSEDED')
    }
    const stored = this.vaults.get(vaultId)
    if (!stored) throw new CloudServiceRequestError('Not found.', 404, 'NOT_FOUND')
    return stored
  }

  private record(
    stored: StoredVault,
    item: StoredItem,
    type: 'upsert' | 'move' | 'delete',
    previousPath: string | null
  ): number {
    stored.sequence += 1
    stored.items.set(item.item_id, item)
    const history = stored.revisions.get(item.item_id) ?? []
    history.push({
      revision: item.revision,
      type,
      path: item.path,
      kind: item.kind,
      ...(type === 'upsert' ? { content: item.content } : {})
    })
    stored.revisions.set(item.item_id, history)
    stored.changes.push({
      sequence: stored.sequence,
      item_id: item.item_id,
      type,
      path: type === 'delete' ? (previousPath ?? item.path) : item.path,
      previous_path: type === 'move' ? previousPath : null,
      revision: item.revision,
      ...(type === 'upsert' ? { content: item.content } : {})
    })
    return stored.sequence
  }
}

function textContent(data: string, path: string): CloudSyncContent {
  return {
    encoding: 'utf8',
    data,
    sha256: createHash('sha256').update(data).digest('hex'),
    byte_length: Buffer.byteLength(data),
    media_type: path.endsWith('.json') ? 'application/json' : 'text/markdown'
  }
}

function text(content: CloudSyncContent): string {
  if (!('data' in content) || typeof content.data !== 'string') return ''
  return content.encoding === 'utf8' ? content.data : Buffer.from(content.data, 'base64').toString('utf8')
}
