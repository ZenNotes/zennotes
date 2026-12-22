/** A cell's stored format as the grid draws it: theme colors and classes. */
import type { CSSProperties } from 'react'
import type { DbCellFormat } from '@shared/databases'
import { kanbanColumnColorVar, parseKanbanColumnColor } from './kanban-column-colors'

/** The CSS color a palette name stands for; undefined for one it lacks. */
export function cellColor(name: string | null | undefined): string | undefined {
  const color = parseKanbanColumnColor(name)
  return color ? `rgb(${kanbanColumnColorVar(color)})` : undefined
}

/** A fill as the tint behind the text, so any text color stays readable on it
 *  in light and dark themes, and as the solid color its button shows. */
export function cellFill(name: string | null | undefined): { tint: string; solid: string } | undefined {
  const color = parseKanbanColumnColor(name)
  if (!color) return undefined
  const hue = kanbanColumnColorVar(color)
  return { tint: `rgb(${hue} / 0.2)`, solid: `rgb(${hue})` }
}

export function cellStyle(format: DbCellFormat): CSSProperties | undefined {
  const color = cellColor(format.color)
  const fill = cellFill(format.fill)?.tint
  return color || fill ? { color, backgroundColor: fill } : undefined
}

/** Classes for the text of a cell. */
export function cellTextClass(format: DbCellFormat): string {
  return [
    format.wrap ? 'whitespace-pre-wrap break-words' : 'truncate',
    cellColor(format.color) ? '' : 'text-ink-900',
    format.bold ? 'font-semibold' : '',
    format.italic ? 'italic' : '',
    alignClass(format)
  ].filter(Boolean).join(' ')
}

export function alignClass(format: DbCellFormat): string {
  return format.align === 'right' ? 'text-right' : format.align === 'center' ? 'text-center' : 'text-left'
}

/** The same for chips and checkboxes, which are laid out by flex. */
export function justifyClass(format: DbCellFormat, fallback: 'justify-start' | 'justify-center' = 'justify-start'): string {
  return format.align === 'right'
    ? 'justify-end'
    : format.align === 'center' ? 'justify-center' : format.align === 'left' ? 'justify-start' : fallback
}
