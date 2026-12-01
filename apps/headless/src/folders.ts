import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { CloudSyncRefusedPath } from '@zennotes/bridge-contract/cloud-sync'
import { rootFingerprint } from '@zennotes/cloud-node/cloud-sync-service'

/** How a folder's last run went, kept so `status` answers with no request. */
export interface LastSync {
  at: string
  cursor: number
  pulled: number
  pushed: number
  /** Files Cloud would not take for their path. They stay on this machine. */
  refused_paths: CloudSyncRefusedPath[]
}

/**
 * What this client knows about one linked folder beyond the link itself.
 * The link and the sync state are the engine's and are keyed by a hash of
 * the path, so on their own they cannot say which folders are linked. This
 * record can.
 */
export interface FolderRecord {
  version: 1
  root: string
  last_sync: LastSync | null
  /**
   * How the last run ended when it did not work, cleared by the next run that
   * does. `exit` tells a refusal from a failure; a record from before it was
   * kept has none.
   */
  last_error: { at: string; code: string; message: string; exit?: number } | null
  /**
   * Files deleted in this folder while the device could only read. They are
   * not sent to Cloud by the first run that could send them: see
   * `refuseHeldDeletions`.
   */
  held_deletions?: string[]
}

export class FolderRecords {
  constructor(private readonly directory: string) {}

  async list(): Promise<FolderRecord[]> {
    let names: string[]
    try {
      names = await fs.readdir(this.directory)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    const records = await Promise.all(
      names.filter((name) => name.endsWith('.json')).map((name) => this.read(path.join(this.directory, name)))
    )
    return records
      .filter((record): record is FolderRecord => record !== null)
      .sort((left, right) => left.root.localeCompare(right.root))
  }

  async get(root: string): Promise<FolderRecord> {
    return (await this.read(this.file(root))) ?? { version: 1, root, last_sync: null, last_error: null }
  }

  async save(record: FolderRecord): Promise<void> {
    const target = this.file(record.root)
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 })
    const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`
    try {
      await fs.writeFile(temporary, JSON.stringify(record, null, 2), { encoding: 'utf8', mode: 0o600 })
      await fs.rename(temporary, target)
    } catch (error) {
      await fs.rm(temporary, { force: true })
      throw error
    }
  }

  async remove(root: string): Promise<void> {
    await fs.rm(this.file(root), { force: true })
  }

  private file(root: string): string {
    return path.join(this.directory, `${rootFingerprint(root)}.json`)
  }

  private async read(file: string): Promise<FolderRecord | null> {
    try {
      const parsed = JSON.parse(await fs.readFile(file, 'utf8')) as Partial<FolderRecord> | null
      if (!parsed || typeof parsed.root !== 'string' || !parsed.root) return null
      return {
        version: 1,
        root: parsed.root,
        last_sync: isLastSync(parsed.last_sync) ? parsed.last_sync : null,
        last_error:
          parsed.last_error && typeof parsed.last_error.message === 'string' ? parsed.last_error : null,
        held_deletions: Array.isArray(parsed.held_deletions)
          ? parsed.held_deletions.filter((file): file is string => typeof file === 'string')
          : []
      }
    } catch {
      return null
    }
  }
}

function isLastSync(value: unknown): value is LastSync {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<LastSync>
  return (
    typeof candidate.at === 'string' &&
    typeof candidate.pulled === 'number' &&
    typeof candidate.pushed === 'number' &&
    Array.isArray(candidate.refused_paths)
  )
}
