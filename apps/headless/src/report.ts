import type {
  CloudSyncPendingConflict,
  CloudSyncRunSummary,
  CloudSyncSettingsConflict
} from '@zennotes/bridge-contract/cloud-sync'
import { cloudSyncRefusedPathRow } from '@zennotes/shared-domain/cloud-error-copy'

/**
 * A file that keeps two versions until someone decides. Sync never picks.
 * `kind` says what disagreed; `keep` lists what `zn-cloud resolve` accepts.
 */
export interface WaitingFile {
  path: string
  kind: 'content' | 'delete' | 'move' | 'path' | 'settings'
  /** The engine's id for it, when it has one. The path is enough to resolve it. */
  id: string | null
  what: string
  keep: Array<'local' | 'cloud' | 'both' | 'merged'>
}

/** Something a run did that is worth saying and needs no decision here. */
export interface SyncNote {
  path: string
  kind: 'refused' | 'rejected' | 'kept-both' | 'kept-local' | 'old-copy'
  what: string
}

/** The codes for "over the plan's limit": queued uploads that retry on their own. */
const CAPACITY_CODES = new Set<string>(['QUOTA_EXCEEDED', 'CAPACITY_EXCEEDED', 'FILE_SIZE_LIMIT_EXCEEDED'])

export function waitingFiles(
  pending: readonly CloudSyncPendingConflict[],
  settings: CloudSyncSettingsConflict | null
): WaitingFile[] {
  const files: WaitingFile[] = []
  for (const conflict of pending) {
    files.push({
      path: conflict.path,
      kind: conflict.kind,
      id: conflict.id,
      what:
        conflict.kind === 'delete'
          ? 'Edited on this machine and deleted on another device'
          : conflict.kind === 'move'
            ? 'Changed on this machine and moved on another device'
            : conflict.kind === 'path'
              ? 'Another file already uses this name'
              : conflict.has_base
                ? 'Changed on this machine and on another device'
                : // No common ancestor: the two met on this folder's first sync.
                  'This folder and the Cloud vault each have a different file with this name',
      keep: conflict.can_merge ? ['local', 'cloud', 'both', 'merged'] : ['local', 'cloud', 'both']
    })
  }
  if (settings) {
    files.push({
      path: settings.path,
      kind: 'settings',
      id: null,
      what: 'The vault’s settings differ between this machine and Cloud',
      keep: ['local', 'cloud']
    })
  }
  return files
}

export function syncNotes(summary: CloudSyncRunSummary): SyncNote[] {
  const notes: SyncNote[] = []
  for (const conflict of summary.local_conflicts) {
    // A settings conflict is a waiting file, listed from the parked copy.
    if (conflict.code === 'SETTINGS_CONFLICT') continue
    notes.push(
      conflict.conflict_copy_path
        ? {
            path: conflict.path,
            kind: 'kept-both',
            what: `Edited here and in Cloud. This machine’s version stays in place and Cloud’s is beside it as ${conflict.conflict_copy_path}.`
          }
        : {
            path: conflict.path,
            kind: 'kept-local',
            what: 'Cloud removed or moved this file while it was edited here. This machine’s version was kept and will upload again.'
          }
    )
  }
  for (const conflict of summary.conflicts) {
    if (CAPACITY_CODES.has(conflict.code)) continue
    notes.push({
      path: conflict.path ?? conflict.current_path ?? '(a file)',
      kind: 'rejected',
      what:
        conflict.code === 'PATH_CONFLICT'
          ? 'Another Cloud file already uses this name. Rename one of them and sync again.'
          : conflict.code === 'REVISION_CONFLICT' || conflict.code === 'ITEM_DELETED'
            ? 'Changed on another device since the last sync. Sync again to line the two versions up.'
            : `Cloud did not take this change (${conflict.code}). Sync again.`
    })
  }
  for (const copy of summary.legacy_conflict_copies ?? []) {
    notes.push({
      path: copy.path,
      kind: 'old-copy',
      what: `Looks like a conflict copy an older ZenNotes made of ${copy.original_path}. Compare the two, then keep or delete it.`
    })
  }
  for (const refused of summary.refused_paths ?? []) {
    notes.push({ path: refused.path, kind: 'refused', what: cloudSyncRefusedPathRow(refused.path) })
  }
  return notes
}

/** Capacity refusals: changes that stay queued until there is room. */
export function overCapacity(summary: CloudSyncRunSummary): number {
  return summary.conflicts.filter((conflict) => CAPACITY_CODES.has(conflict.code)).length
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

/** Where this machine's version goes when both are kept, as the app names it. */
export function thisMachineCopyPath(path: string): string {
  const slash = path.lastIndexOf('/')
  const directory = slash >= 0 ? path.slice(0, slash + 1) : ''
  const filename = slash >= 0 ? path.slice(slash + 1) : path
  const dot = filename.lastIndexOf('.')
  return dot > 0
    ? `${directory}${filename.slice(0, dot)} (this device)${filename.slice(dot)}`
    : `${directory}${filename} (this device)`
}
