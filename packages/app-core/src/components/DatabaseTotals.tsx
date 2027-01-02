import { useMemo } from 'react'
import type { DbCellFormat, DbField, DbRow, DbTotal, DbView } from '@shared/databases'
import {
  columnCells,
  columnFormat,
  formatNumber,
  isDbTotal,
  ownEntry,
  summarizeCells,
  totalOf
} from '@shared/database-format'
import { justifyClass } from '../lib/database-cell-look'
import { TOTAL_LABELS } from '../lib/database-format-menus'
import { countableLinks } from '../lib/database-grid-selection'

/** The total a view shows under a column, or null. */
export function viewTotal(view: DbView, fieldId: string): DbTotal | null {
  const total = ownEntry(view.totals, fieldId)
  return isDbTotal(total) ? total : null
}

/** A worked-out number: in the cells' own format, or plain without the long
 *  tail an average leaves (33.3333 rather than 33.3333333333333). */
function resultText(total: DbTotal, value: number | null, format: DbCellFormat): string {
  if (value === null) return ''
  if (total === 'count') return formatNumber(value, {})
  const plain = !format.number && typeof format.decimals !== 'number'
  if (total === 'average' && plain) {
    return formatNumber(Math.abs(value) >= 1 ? Math.round(value * 1e4) / 1e4 : Number(value.toPrecision(4)), {})
  }
  return formatNumber(value, format)
}

/** The row's top line, drawn by its cells: a collapsed table border stays
 *  behind when the row is pinned over scrolled rows. */
const TOP_LINE = 'relative before:absolute before:inset-x-0 before:top-0 before:border-t before:border-paper-300'

/**
 * The totals under a table view. They are worked out from the rows on screen,
 * so a filter changes them, and they are never a record: no program that reads
 * the CSV meets a row of sums.
 */
export function DatabaseTotalRow({
  view,
  rows,
  columns,
  onMenu
}: {
  view: DbView
  rows: DbRow[]
  columns: DbField[]
  onMenu: (field: DbField, anchor: DOMRect) => void
}): JSX.Element | null {
  const totals = useMemo(
    () =>
      columns.map((field) => {
        const total = viewTotal(view, field.id)
        if (!total) return null
        return { total, value: totalOf(total, summarizeCells(field.type === 'relation' ? countableLinks(columnCells(rows, field.id)) : columnCells(rows, field.id))) }
      }),
    [columns, rows, view]
  )
  if (!totals.some(Boolean)) return null
  return (
    <tfoot data-db-totals className="sticky bottom-0 z-10 bg-paper-100">
      <tr>
        <td className={`w-10 min-w-10 border-r border-paper-300/40 ${TOP_LINE}`} />
        {columns.map((field, i) => {
          const entry = totals[i]
          const format = columnFormat(field)
          const text = entry ? resultText(entry.total, entry.value, format) : ''
          return (
            <td key={field.id} className={`max-w-[420px] border-r border-paper-300/40 p-0 ${TOP_LINE}`}>
              <button
                type="button"
                aria-haspopup="menu"
                aria-label={
                  entry ? `${TOTAL_LABELS[entry.total]} of ${field.name}: ${text || 'no numbers'}` : `Add a total under ${field.name}`
                }
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => onMenu(field, e.currentTarget.getBoundingClientRect())}
                className={[
                  'flex min-h-8 w-full items-baseline gap-2 px-2 py-1.5 hover:bg-paper-200/60',
                  justifyClass(format)
                ].join(' ')}
              >
                {entry && (
                  <>
                    <span className="text-2xs text-ink-500">{TOTAL_LABELS[entry.total]}</span>
                    <span className="truncate font-semibold tabular-nums text-ink-900">{text}</span>
                  </>
                )}
              </button>
            </td>
          )
        })}
      </tr>
    </tfoot>
  )
}

/** Average, Count and Sum of a selected block, in the corner of the grid. */
export function DatabaseSelectionSummary({
  cells,
  format,
  raised
}: {
  cells: string[]
  format: DbCellFormat
  /** Clear of the total row. */
  raised: boolean
}): JSX.Element | null {
  const summary = summarizeCells(cells)
  if (summary.count === 0) return null
  const shown: DbTotal[] = summary.numbers > 0 ? ['average', 'count', 'sum'] : ['count']
  return (
    <div
      role="status"
      data-db-selection-summary
      className={[
        'pointer-events-none absolute right-4 z-10 flex max-w-full items-center gap-3 rounded-full border border-paper-300 bg-paper-100 px-3 py-1 text-xs text-ink-500 shadow-panel',
        raised ? 'bottom-12' : 'bottom-3'
      ].join(' ')}
    >
      {shown.map((total) => (
        <span key={total} className="whitespace-nowrap">
          {TOTAL_LABELS[total]}{' '}
          <span className="font-medium tabular-nums text-ink-900">
            {resultText(total, totalOf(total, summary), format)}
          </span>
        </span>
      ))}
    </div>
  )
}
