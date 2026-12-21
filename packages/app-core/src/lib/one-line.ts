import type { NoteMeta, VaultSettings } from '@shared/ipc'
import { oneLineFolder, oneLineYearOfFile } from '@shared/one-line'
import { vaultRelativeFolderPath } from './vault-layout'

/** Fired by `openOneLineView`: come back to today, even when the tab was open. */
export const ONE_LINE_OPEN_EVENT = 'zen:one-line-open'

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
