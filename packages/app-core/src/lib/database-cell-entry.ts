/**
 * What typing into a database cell means: the text an editor opens with, and
 * the value or the formula its text stands for. One reading for the cell's own
 * editor and the formula bar, so both always agree.
 */
import type { DatabaseDoc, DbField } from '@shared/databases'
import { cellFormat, cellNumber, numberCell, parseTypedNumber } from '@shared/database-format'
import { cellFormula, enterFormula, formulaProblem, showFormula, storeFormula, takesFormulas } from '@shared/database-formulas'

/** `=` with something after it. `'=` is a text that starts with one. */
function isTypedFormula(text: string): boolean {
  return /^\s*=\s*\S/.test(text)
}

/** The text a cell opens with: its formula, or its value as a person types it. */
export function cellEditText(doc: DatabaseDoc, field: DbField, rowId: string, value: string): string {
  const formula = cellFormula(field, rowId)
  if (formula !== null) return showFormula(formula, doc.fields)
  if (field.type === 'text' && /^'*=/.test(value)) return `'${value}`
  if (field.type === 'number' && cellFormat(field, rowId).number === 'percent') {
    const n = cellNumber(value)
    if (n !== null) return `${numberCell(n * 100)}%`
  }
  return value
}

export type CellEntry =
  | { kind: 'formula'; doc: DatabaseDoc }
  | { kind: 'value'; value: string }
  /** An `=` with nothing after it: a formula begun and left. The cell stays. */
  | { kind: 'none' }
  /** Nothing was stored: the text is no value of this column's type. */
  | { kind: 'refused'; reason: string }

const quote = (text: string): string => `“${text.trim().slice(0, 40)}”`

export function readCellEntry(doc: DatabaseDoc, field: DbField, rowId: string, typed: string): CellEntry {
  if (typed.trim() === '=' && takesFormulas(doc, field)) return { kind: 'none' }
  if (isTypedFormula(typed) && takesFormulas(doc, field)) {
    // Leaving the cell enters what is there, and a database has no undo: half a
    // formula must not cost the value it was typed over.
    const held = doc.rows.find((row) => row.id === rowId)?.cells[field.id] ?? ''
    if (held.trim() !== '' && cellFormula(field, rowId) === null) {
      const problem = formulaProblem(storeFormula(typed, doc.fields), doc.fields)
      if (problem) return { kind: 'refused', reason: `The cell keeps its value. ${problem}` }
    }
    return { kind: 'formula', doc: enterFormula(doc, rowId, field.id, typed.trim()) }
  }
  const text = typed.trim()
  switch (field.type) {
    case 'number': {
      const value = parseTypedNumber(text)
      if (value === null) return { kind: 'refused', reason: `${quote(typed)} is not a number.` }
      // 40 typed where cells read as percentages is 40%, not 4000%.
      if (value !== '' && !text.includes('%') && cellFormat(field, rowId).number === 'percent') {
        const n = Number(value)
        if (Math.abs(n) >= 1) return { kind: 'value', value: numberCell(n / 100) }
      }
      return { kind: 'value', value }
    }
    case 'date':
      return text === '' || (/^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)))
        ? { kind: 'value', value: text }
        : { kind: 'refused', reason: `${quote(typed)} is not a date. Write it as 2026-12-31.` }
    case 'checkbox':
      if (/^(true|yes|1|x)$/i.test(text)) return { kind: 'value', value: 'true' }
      if (/^(false|no|0|)$/i.test(text)) return { kind: 'value', value: 'false' }
      return { kind: 'refused', reason: 'A checkbox is TRUE or FALSE.' }
    default:
      return { kind: 'value', value: /^'+=/.test(typed) ? typed.slice(1) : typed }
  }
}
