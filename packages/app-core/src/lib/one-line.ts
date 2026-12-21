import { getZenBridge } from '@zennotes/bridge-contract/bridge'
import type { NoteMeta, ServerCapabilities, VaultSettings, WorkspaceMode } from '@shared/ipc'
import { oneLineFolder, oneLineYearOfFile } from '@shared/one-line'
import { vaultRelativeFolderPath } from './vault-layout'

/** Fired by `openOneLineView`: come back to today, even when the tab was open. */
export const ONE_LINE_OPEN_EVENT = 'zen:one-line-open'

let openAsked = false

/** Someone asked for the journal, rather than Back or a restored launch landing
 *  on it. Kept until the page takes it: it may not be on screen yet. */
export function askForOneLine(): void {
  openAsked = true
}

export function takeOneLineAsk(): boolean {
  const asked = openAsked
  openAsked = false
  return asked
}

/** A line typed and not written yet, with the vault it is for. */
export interface OneLineDraft {
  iso: string
  root: string | null
  text: string
  /** The line as it was when the typing began, which this one replaces. */
  base: string
  time: string | null
  /** Undefined leaves the place the line has. */
  place: string | undefined
  /** The last try at writing it did not work. */
  failed: boolean
}

export function oneLineDraftKey(root: string | null, iso: string): string {
  return `${iso} ${root ?? ''}`
}

/** Whether whoever keeps this vault's settings keeps the journal's folder. */
export function canRenameOneLine(state: {
  workspaceMode: WorkspaceMode
  remoteWorkspaceInfo: { capabilities?: ServerCapabilities | null } | null
}): boolean {
  return state.workspaceMode === 'remote'
    ? state.remoteWorkspaceInfo?.capabilities?.supportsOneLineFolder === true
    : getZenBridge().getCapabilities().supportsOneLineFolder !== false
}

/** Where a year's lines are kept, honoring a remapped or root-level notes area. */
export function oneLineNotePath(
  year: number,
  settings: VaultSettings | null | undefined
): string {
  const dir = vaultRelativeFolderPath('inbox', oneLineFolder(settings), settings)
  return `${dir}/${String(year).padStart(4, '0')}.md`
}

/** The year notes in the vault. Paths compare without case, as folders do. */
export function oneLineNotes<T extends Pick<NoteMeta, 'path'>>(
  notes: readonly T[],
  settings: VaultSettings | null | undefined
): Array<{ year: number; note: T }> {
  const dir = `${vaultRelativeFolderPath('inbox', oneLineFolder(settings), settings)}/`.toLowerCase()
  const out: Array<{ year: number; note: T }> = []
  for (const note of notes) {
    if (!note.path.toLowerCase().startsWith(dir)) continue
    const year = oneLineYearOfFile(note.path.slice(dir.length))
    if (year !== null) out.push({ year, note })
  }
  return out
}
