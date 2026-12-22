/**
 * How database cells look: reading, changing and applying the formats a field
 * carries (`format` for the column, `cellFormats` for single cells). Pure, doc
 * in and doc out, like database-records.
 *
 * schema.json is a file people edit, so nothing read from it is trusted: a
 * value of the wrong kind reads as absent and is left in the file as it was.
 */
import type { DatabaseDoc, DbCellFormat, DbField, DbNumberFormat, DbRow, DbTotal } from './databases'

export const NUMBER_FORMATS: DbNumberFormat[] = ['number', 'currency', 'percent']
export const DB_TOTALS: DbTotal[] = ['sum', 'average', 'count', 'min', 'max']
export const MAX_DECIMALS = 10

const KEYS = ['number', 'currency', 'decimals', 'bold', 'italic', 'color', 'fill', 'align', 'wrap'] as const
type FormatKey = (typeof KEYS)[number]

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** `record[key]` for a record that came out of a JSON file: its own keys only. */
export function ownEntry<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  return isRecord(record) && Object.prototype.hasOwnProperty.call(record, key) ? (record[key] as T) : undefined
}

function validValue(key: FormatKey, value: unknown): boolean {
  switch (key) {
    case 'number':
      return NUMBER_FORMATS.includes(value as DbNumberFormat)
    case 'currency':
      return typeof value === 'string' && /^[A-Z]{3}$/.test(value)
    case 'decimals':
      return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_DECIMALS
    case 'align':
      return value === 'left' || value === 'center' || value === 'right'
    case 'color':
    case 'fill':
      return typeof value === 'string' && value.length > 0
    default:
      return typeof value === 'boolean'
  }
}

/** The usable part of a stored format, `null`s kept. */
function readFormat(raw: unknown): DbCellFormat {
  if (!isRecord(raw)) return {}
  const out: Record<string, unknown> = {}
  for (const key of KEYS) {
    if (raw[key] === null || validValue(key, raw[key])) out[key] = raw[key]
  }
  return out as DbCellFormat
}

/** A format with only the keys that say something: no `null`, no `false`. */
function settled(format: DbCellFormat): DbCellFormat {
  return Object.fromEntries(
    Object.entries(format).filter(([, v]) => v !== null && v !== undefined && v !== false)
  ) as DbCellFormat
}

export function columnFormat(field: DbField): DbCellFormat {
  return settled(readFormat(field.format))
}

/** How one cell looks: its column's format with its own on top. */
export function cellFormat(field: DbField, rowId: string): DbCellFormat {
  const own = ownEntry(field.cellFormats, rowId)
  if (!own) return columnFormat(field)
  return settled({ ...readFormat(field.format), ...readFormat(own) })
}

/** The cells a change is about: whole columns, or some rows of some columns. */
export interface FormatTarget {
  fieldIds: string[]
  /** `null` = the whole column, rows added later included. */
  rowIds: string[] | null
}

const same = (a: unknown, b: unknown): boolean => (a ?? false) === (b ?? false)

/** A stored format object with `patch` applied; keys this build does not know
 *  stay. A key that would say nothing over `under` is dropped. */
function patched(raw: unknown, patch: DbCellFormat, under: DbCellFormat): DbCellFormat | undefined {
  const next: Record<string, unknown> = isRecord(raw) ? { ...raw } : {}
  for (const [key, value] of Object.entries(patch)) {
    if (same(value, (under as Record<string, unknown>)[key])) delete next[key]
    else next[key] = value ?? null
  }
  return Object.keys(next).length > 0 ? (next as DbCellFormat) : undefined
}

function withEntries(
  field: DbField,
  key: 'format' | 'cellFormats' | 'formula' | 'cellFormulas',
  value: unknown
): DbField {
  const next: DbField = { ...field }
  const empty = value === undefined || (isRecord(value) && Object.keys(value).length === 0)
  if (empty) delete next[key]
  else (next as unknown as Record<string, unknown>)[key] = value
  return next
}

/**
 * Apply `patch` to the target. A whole column takes it as the column's own and
 * drops the cells' answers to the same keys, as setting a column in a
 * spreadsheet does. Single cells keep only what differs from their column, so a
 * schema.json does not fill with formats that say nothing. Entries of rows that
 * are gone are dropped on the way.
 */
export function applyFormat(doc: DatabaseDoc, target: FormatTarget, patch: DbCellFormat): DatabaseDoc {
  const ids = new Set(target.fieldIds)
  const live = new Set(doc.rows.map((row) => row.id))
  return {
    ...doc,
    fields: doc.fields.map((field) => {
      if (!ids.has(field.id)) return field
      const stored = isRecord(field.cellFormats) ? field.cellFormats : {}
      const cells: Record<string, DbCellFormat> = {}
      if (target.rowIds === null) {
        for (const [rowId, own] of Object.entries(stored)) {
          if (!live.has(rowId) || !isRecord(own)) continue
          const rest = Object.fromEntries(Object.entries(own).filter(([key]) => !(key in patch)))
          if (Object.keys(rest).length > 0) cells[rowId] = rest as DbCellFormat
        }
        return withEntries(withEntries(field, 'format', patched(field.format, patch, {})), 'cellFormats', cells)
      }
      for (const [rowId, own] of Object.entries(stored)) if (live.has(rowId)) cells[rowId] = own
      const under = columnFormat(field)
      for (const rowId of target.rowIds) {
        if (!live.has(rowId)) continue
        const next = patched(ownEntry(cells, rowId), patch, under)
        if (next) cells[rowId] = next
        else delete cells[rowId]
      }
      return withEntries(field, 'cellFormats', cells)
    })
  }
}

/** Back to the plain look: the column's format and all its cells', or the
 *  named cells made plain even where their column is formatted. */
export function clearFormat(doc: DatabaseDoc, target: FormatTarget): DatabaseDoc {
  const plain: DbCellFormat = {
    number: null, currency: null, decimals: null, bold: false, italic: false,
    color: null, fill: null, align: null, wrap: false
  }
  return applyFormat(doc, target, plain)
}

/** The look every targeted cell shares: a key they disagree on is left out, so
 *  the toolbar lights Bold only when the whole selection is bold. */
export function sharedFormat(doc: DatabaseDoc, target: FormatTarget): DbCellFormat {
  let shared: Record<string, unknown> | null = null
  for (const field of doc.fields) {
    if (!target.fieldIds.includes(field.id)) continue
    const looks = target.rowIds === null
      ? [columnFormat(field)]
      : target.rowIds.map((rowId) => cellFormat(field, rowId))
    for (const look of looks as Array<Record<string, unknown>>) {
      if (!shared) shared = { ...look }
      else for (const key of Object.keys(shared)) if (shared[key] !== look[key]) delete shared[key]
    }
  }
  return (shared ?? {}) as DbCellFormat
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

const PLAIN_NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i

/** The number a stored cell holds, or null when it holds none. */
export function cellNumber(cell: string): number | null {
  const text = cell.trim()
  if (!PLAIN_NUMBER.test(text)) return null
  const n = Number(text)
  return Number.isFinite(n) ? n : null
}

/** A calculated number as a cell stores it, without the tail binary fractions
 *  leave (0.1 + 0.2 is 0.3). */
export function numberCell(n: number): string {
  const rounded = Number(n.toPrecision(15))
  return String(Object.is(rounded, -0) ? 0 : rounded)
}

const formatters = new Map<string, Intl.NumberFormat>()
function formatter(locale: string | undefined, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale ?? ''}|${JSON.stringify(options)}`
  let found = formatters.get(key)
  if (!found) {
    found = new Intl.NumberFormat(locale, options)
    formatters.set(key, found)
  }
  return found
}

/** A number the way `format` shows it, in the reader's locale. */
export function formatNumber(n: number, format: DbCellFormat, locale?: string): string {
  const digits =
    typeof format.decimals === 'number'
      ? { minimumFractionDigits: format.decimals, maximumFractionDigits: format.decimals }
      : {}
  switch (format.number) {
    case 'number':
      return formatter(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2, ...digits }).format(n)
    case 'percent':
      return formatter(locale, { style: 'percent', maximumFractionDigits: 0, ...digits }).format(n)
    case 'currency':
      return formatter(locale, {
        style: 'currency',
        currency: format.currency ?? 'USD',
        currencyDisplay: 'narrowSymbol',
        ...digits
      }).format(n)
    default:
      return typeof format.decimals === 'number'
        ? formatter(locale, { useGrouping: false, ...digits }).format(n)
        : numberCell(n)
  }
}

/** What a cell shows: a number in its format, and anything else as it is. */
export function displayCell(cell: string, format: DbCellFormat, locale?: string): string {
  if (!format.number && typeof format.decimals !== 'number') return cell
  const n = cellNumber(cell)
  return n === null ? cell : formatNumber(n, format, locale)
}

/** How many digits a format shows after the point, where More / Fewer decimals
 *  count from. `sample` is a cell for a format that shows cells as stored. */
export function shownDecimals(format: DbCellFormat, sample = ''): number {
  if (typeof format.decimals === 'number') return format.decimals
  if (format.number === 'percent') return 0
  if (format.number === 'number') return 2
  if (format.number === 'currency') {
    return formatter('en-US', { style: 'currency', currency: format.currency ?? 'USD' }).resolvedOptions()
      .maximumFractionDigits ?? 2
  }
  return Math.min(MAX_DECIMALS, /\.(\d+)$/.exec(sample.trim())?.[1].length ?? 0)
}

/**
 * The number a person typed, as a cell stores it: `$1,234.50`, `40%` and a
 * comma decimal in a locale that writes one are all numbers to whoever types
 * them. A plain number keeps its own spelling. Null when it is no number: a
 * date or a phone number typed here must be refused, never read as its digits.
 */
export function parseTypedNumber(text: string, locale?: string): string | null {
  const raw = text.trim()
  if (raw === '') return ''
  if (cellNumber(raw) !== null) return raw
  const bracketed = /^\((.*)\)$/.exec(raw)
  let body = (bracketed ? bracketed[1] : raw).trim()
  // One sign, one currency sign and one percent sign, around the number only.
  const taken = { sign: '', currency: '', percent: '' }
  for (;;) {
    const mark = /^[-+−]/.exec(body) ?? /^[\p{Sc}%]/u.exec(body) ?? /[\p{Sc}%]$/u.exec(body)
    if (!mark) break
    const kind = mark[0] === '%' ? 'percent' : /[-+−]/.test(mark[0]) ? 'sign' : 'currency'
    if (taken[kind]) return null
    taken[kind] = mark[0]
    body = (mark.index === 0 ? body.slice(mark[0].length) : body.slice(0, mark.index)).trim()
  }
  if (bracketed && taken.sign) return null
  const n = plainOrLocalNumber(body, locale)
  if (n === null) return null
  const negative = !!bracketed || taken.sign === '-' || taken.sign === '−'
  return numberCell((negative ? -n : n) / (taken.percent ? 100 : 1))
}

/** Digits as cells store them, or else as the locale groups and points them. */
function plainOrLocalNumber(body: string, locale: string | undefined): number | null {
  if (!/^[\d.,]/.test(body)) return null
  const plain = cellNumber(body)
  if (plain !== null) return plain
  const parts = formatter(locale, { useGrouping: true }).formatToParts(12345.6)
  const decimal = parts.find((part) => part.type === 'decimal')?.value ?? '.'
  const group = parts.find((part) => part.type === 'group')?.value ?? ','
  const [whole, ...rest] = body.split(decimal)
  if (rest.length > 1) return null
  // Spaces and apostrophes group digits in any locale, by thousands only.
  const mark = group.trim() && whole.includes(group) ? `\\${group}` : "[\\s'’]"
  if (!/^\d*$/.test(whole) && !new RegExp(`^\\d{1,3}(${mark}\\d{2,3})*${mark}\\d{3}$`).test(whole)) return null
  if (rest.length > 0 && !/^\d*$/.test(rest[0])) return null
  return cellNumber([whole.replace(/\D/g, ''), ...rest].join('.'))
}

// ---------------------------------------------------------------------------
// Totals
// ---------------------------------------------------------------------------

export function isDbTotal(value: unknown): value is DbTotal {
  return DB_TOTALS.includes(value as DbTotal)
}

export interface CellSummary {
  /** Cells that are not empty. */
  count: number
  /** Cells that hold a number, and what they come to. */
  numbers: number
  sum: number
  min: number
  max: number
}

/** Sum up cells: the floating summary of a selection, and the total row. */
export function summarizeCells(cells: Iterable<string>): CellSummary {
  const out: CellSummary = { count: 0, numbers: 0, sum: 0, min: Infinity, max: -Infinity }
  for (const cell of cells) {
    if (cell.trim() === '') continue
    out.count++
    const n = cellNumber(cell)
    if (n === null) continue
    out.numbers++
    out.sum += n
    if (n < out.min) out.min = n
    if (n > out.max) out.max = n
  }
  return out
}

/** One total over the rows a view shows; null when there is no number for it. */
export function totalOf(total: DbTotal, summary: CellSummary): number | null {
  if (total === 'count') return summary.count
  if (summary.numbers === 0) return null
  if (total === 'average') return summary.sum / summary.numbers
  return summary[total]
}

/** Set (or with null, remove) the total a table view shows under a column. */
export function setViewTotal(
  doc: DatabaseDoc,
  viewId: string,
  fieldIds: string[],
  total: DbTotal | null
): DatabaseDoc {
  const known = new Set(doc.fields.map((field) => field.id))
  return {
    ...doc,
    views: doc.views.map((view) => {
      if (view.id !== viewId || view.type !== 'table') return view
      const totals = Object.fromEntries(
        Object.entries(isRecord(view.totals) ? view.totals : {}).filter(([id]) => known.has(id))
      ) as Record<string, DbTotal>
      for (const id of fieldIds) {
        if (total) totals[id] = total
        else delete totals[id]
      }
      const { totals: _old, ...rest } = view
      return Object.keys(totals).length > 0 ? { ...rest, totals } : rest
    })
  }
}

/** The cells of one column, in the order of `rows`. */
export function columnCells(rows: DbRow[], fieldId: string): string[] {
  return rows.map((row) => row.cells[fieldId] ?? '')
}
