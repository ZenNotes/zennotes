/** The menus the formatting bar, its keys and the command palette all open. */
import type { DatabaseDoc, DbCellFormat, DbNumberFormat, DbTotal } from '@shared/databases'
import { DB_TOTALS, formatNumber } from '@shared/database-format'
import type { ContextMenuItem } from '../components/ContextMenu'
import { NUMBER_FORMAT_LABELS } from '../components/DatabaseFormatBar'
import { AlignCenterIcon, AlignLeftIcon, AlignRightIcon } from '../components/icons'
import { currencyChoices, defaultCurrency } from './database-currency'
import { KANBAN_COLUMN_COLORS, kanbanColumnColorCss, parseKanbanColumnColor } from './kanban-column-colors'

export const TOTAL_LABELS: Record<DbTotal, string> = {
  sum: 'Sum',
  average: 'Average',
  count: 'Count',
  min: 'Min',
  max: 'Max'
}

type Patch = (patch: DbCellFormat) => void

export function numberFormatItems(
  doc: DatabaseDoc,
  look: DbCellFormat,
  onPatch: Patch,
  onOtherCurrency: () => void
): ContextMenuItem[] {
  const currency = look.currency ?? defaultCurrency(doc)
  const item = (number: DbNumberFormat | null, sample: number): ContextMenuItem => {
    const format: DbCellFormat = { number, currency: number === 'currency' ? currency : null }
    return {
      label: NUMBER_FORMAT_LABELS[number ?? 'automatic'],
      mark: formatNumber(sample, format),
      checked: (look.number ?? null) === number,
      // Each format starts from its own decimals, not the last one's.
      onSelect: () => onPatch({ ...format, decimals: null })
    }
  }
  return [
    item(null, 1234.5),
    item('number', 1234.5),
    item('currency', 1234.5),
    item('percent', 0.12),
    { kind: 'separator' },
    { label: 'Other currency…', keywords: ['euro', 'pound', 'yen', 'money'], onSelect: onOtherCurrency }
  ]
}

export function currencyItems(look: DbCellFormat, onPatch: Patch): ContextMenuItem[] {
  return currencyChoices().map(({ code, name }) => ({
    label: name,
    mark: code,
    keywords: [code],
    checked: look.number === 'currency' && look.currency === code,
    onSelect: () => onPatch({ number: 'currency', currency: code, decimals: null })
  }))
}

/** The palette, each row with its dot, "none" included. */
export function swatchItems(current: string | null | undefined, none: string, onPick: (color: string | null) => void): ContextMenuItem[] {
  const checked = parseKanbanColumnColor(current)
  return [
    {
      label: none,
      icon: <span className="block h-2.5 w-2.5 rounded-full border border-ink-400" aria-hidden="true" />,
      checked: !checked,
      keywords: ['none', 'clear', 'default'],
      onSelect: () => onPick(null)
    },
    ...KANBAN_COLUMN_COLORS.map((color) => ({
      label: color.label,
      icon: (
        <span
          className="block h-2.5 w-2.5 rounded-full"
          style={{ backgroundColor: kanbanColumnColorCss(color.id) }}
          aria-hidden="true"
        />
      ),
      checked: checked === color.id,
      onSelect: () => onPick(color.id)
    }))
  ]
}

export function alignItems(look: DbCellFormat, onPatch: Patch): ContextMenuItem[] {
  const current = look.align ?? 'left'
  return ([
    ['left', 'Left', AlignLeftIcon],
    ['center', 'Center', AlignCenterIcon],
    ['right', 'Right', AlignRightIcon]
  ] as const).map(([align, label, Icon]) => ({
    label,
    icon: <Icon className="h-3.5 w-3.5" />,
    checked: current === align,
    onSelect: () => onPatch({ align })
  }))
}

export function totalItems(current: DbTotal | null, onPick: (total: DbTotal | null) => void): ContextMenuItem[] {
  return [
    { label: 'None', checked: !current, onSelect: () => onPick(null) },
    ...DB_TOTALS.map((total) => ({
      label: TOTAL_LABELS[total],
      checked: current === total,
      onSelect: () => onPick(total)
    }))
  ]
}
