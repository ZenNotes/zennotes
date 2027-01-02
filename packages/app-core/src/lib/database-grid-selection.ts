/**
 * What is selected in the database grid, and which cells a format, a total or a
 * summary is therefore about. Pure, so the rules can be tested apart from the
 * component.
 *
 * The grid has a cursor (`active`, whose row is -1 on the column headers) and
 * may have a block stretched from an anchor to it. Rows checked in the number
 * column are a third thing, kept by id because it outlives sorting.
 */
import type { DbField, DbRow } from '@shared/databases'
import type { FormatTarget } from '@shared/database-format'

export interface GridPoint {
  row: number
  col: number
}

export interface GridBlock {
  anchor: GridPoint
  /** `rows` covers whole rows and `columns` whole columns, whatever the cursor's
   *  other coordinate is. */
  mode: 'cells' | 'rows' | 'columns'
  /** Vim's visual mode: plain motions stretch the block instead of ending it. */
  sticky?: boolean
}

export interface GridRect {
  top: number
  bottom: number
  left: number
  right: number
}

/** The cells a block covers, clipped to the grid; null without one. */
export function blockRect(
  active: GridPoint,
  block: GridBlock | null,
  rowCount: number,
  columnCount: number
): GridRect | null {
  if (!block || columnCount === 0) return null
  const clip = (n: number, count: number): number => Math.max(0, Math.min(n, count - 1))
  const rows = [clip(block.anchor.row, rowCount), clip(active.row, rowCount)]
  const cols = [clip(block.anchor.col, columnCount), clip(active.col, columnCount)]
  const rect: GridRect = {
    top: Math.min(...rows), bottom: Math.max(...rows), left: Math.min(...cols), right: Math.max(...cols)
  }
  if (block.mode === 'columns') return { ...rect, top: 0, bottom: rowCount - 1 }
  if (rowCount === 0) return null
  return block.mode === 'rows' ? { ...rect, left: 0, right: columnCount - 1 } : rect
}

export function inRect(rect: GridRect | null, row: number, col: number): boolean {
  return !!rect && row >= rect.top && row <= rect.bottom && col >= rect.left && col <= rect.right
}

export interface GridSelectionState {
  active: GridPoint
  block: GridBlock | null
  checkedRows: ReadonlySet<string>
  rows: DbRow[]
  columns: DbField[]
}

/**
 * The cells the toolbar acts on: the block if there is one, else the checked
 * rows, else the column whose header the cursor is on, else the cursor's cell.
 * Whole columns answer `rowIds: null`, so a format reaches rows added later.
 */
export function selectionTarget({ active, block, checkedRows, rows, columns }: GridSelectionState): FormatTarget {
  const rect = blockRect(active, block, rows.length, columns.length)
  if (rect) {
    return {
      fieldIds: columns.slice(rect.left, rect.right + 1).map((f) => f.id),
      rowIds: block?.mode === 'columns' ? null : rows.slice(rect.top, rect.bottom + 1).map((r) => r.id)
    }
  }
  if (checkedRows.size > 0) {
    return { fieldIds: columns.map((f) => f.id), rowIds: rows.filter((r) => checkedRows.has(r.id)).map((r) => r.id) }
  }
  const field = columns[active.col]
  if (!field) return { fieldIds: [], rowIds: [] }
  if (active.row < 0) return { fieldIds: [field.id], rowIds: null }
  const row = rows[active.row]
  return { fieldIds: [field.id], rowIds: row ? [row.id] : [] }
}

/** Cells of row ids as something to count. An id may be a number, and ids add
 *  up to nothing. */
export function countableLinks(cells: string[]): string[] {
  return cells.map((cell) => (cell.trim() ? 'linked' : ''))
}

/** The cells of a target that are on screen, for the summary. */
export function targetCells(target: FormatTarget, rows: DbRow[], linkFieldIds?: ReadonlySet<string>): string[] {
  const ids = target.rowIds && new Set(target.rowIds)
  const shown = ids ? rows.filter((row) => ids.has(row.id)) : rows
  return target.fieldIds.flatMap((id) => {
    const cells = shown.map((row) => row.cells[id] ?? '')
    return linkFieldIds?.has(id) ? countableLinks(cells) : cells
  })
}
