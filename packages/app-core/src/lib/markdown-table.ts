/**
 * Pure model for GFM pipe tables: parse a table block into a structured
 * form, run structural edits (insert/move/duplicate/delete rows & columns,
 * alignment, sort, clear), and serialize back to nicely-padded markdown.
 *
 * The on-disk markdown stays the single source of truth — the live-preview
 * table widget (`cm-table.ts`) parses the block under the cursor, applies an
 * op here, and writes the serialized result back as one CodeMirror change.
 * Keeping all of this side-effect-free makes it trivially unit-testable and
 * keeps undo/redo, autosave, and multi-pane sync working for free.
 */

import { matchUnlessAfter } from './match-unless-after'

export type ColumnAlign = 'none' | 'left' | 'center' | 'right'

export interface MarkdownTable {
  /** Header cell text, one per column. */
  headers: string[]
  /** Body rows, padded to `headers.length` cells. A row written with more
   *  keeps the rest at its end: the table has no column to show them in, as in
   *  the reading view, but an edit must not delete them from the note. */
  rows: string[][]
  /** Per-column alignment, length === headers.length. */
  aligns: ColumnAlign[]
  /** Optional explicit per-column pixel widths (`null` = auto). GFM has no
   *  width syntax, so these persist in a trailing `<!-- zen:cols=… -->` comment
   *  (see serializeColWidthsComment / parseColWidthsComment). Absent for tables
   *  that have never been resized — serialization stays byte-identical then. */
  colWidths?: Array<number | null>
}

/** A cell address. `row === -1` denotes the header row; body rows are 0-based. */
export interface CellRef {
  row: number
  col: number
}

// ---------------------------------------------------------------------------
// Width helpers — pad source columns so the raw markdown lines up in a
// monospace view (and reads tidily when Live Preview is off). CJK and other
// fullwidth glyphs count as two columns.
// ---------------------------------------------------------------------------

function isWide(codePoint: number): boolean {
  return (
    codePoint >= 0x1100 &&
    (codePoint <= 0x115f || // Hangul Jamo
      codePoint === 0x2329 ||
      codePoint === 0x232a ||
      (codePoint >= 0x2e80 && codePoint <= 0xa4cf && codePoint !== 0x303f) || // CJK..Yi
      (codePoint >= 0xac00 && codePoint <= 0xd7a3) || // Hangul Syllables
      (codePoint >= 0xf900 && codePoint <= 0xfaff) || // CJK Compatibility Ideographs
      (codePoint >= 0xfe30 && codePoint <= 0xfe4f) || // CJK Compatibility Forms
      (codePoint >= 0xff00 && codePoint <= 0xff60) || // Fullwidth Forms
      (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
      (codePoint >= 0x1f300 && codePoint <= 0x1faff) || // emoji & symbols
      (codePoint >= 0x20000 && codePoint <= 0x3fffd)) // CJK Ext B+
  )
}

export function cellWidth(text: string): number {
  let width = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0
    width += isWide(cp) ? 2 : 1
  }
  return width
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

// Math in a table row: opening `$` not followed by space, closing `$` not
// preceded by one, as remark-math reads it. A digit after the closing `$` makes
// it the start of an amount instead: `|$5|$10|` is two cells.
const ROW_MATH_RE = /\$(?!\s)((?:\\.|[^$\\])*(?:\\\S|[^\s$\\]))\$(?!\d)/g

/**
 * Escape the raw pipes inside a table row's math, `$...$` or `$$...$$`. GFM
 * splits a row on every `|` and knows nothing of math, so `| $P(A|B)$ |` came
 * apart in the middle of the formula (#319). The reading view runs a table's
 * rows through this before it parses them, and `splitRow` does the same, so
 * the table editor sees the cells the reader sees.
 *
 * `standIn` is what each pipe becomes. The note grammar passes a single
 * character, so offsets in the result are offsets in the row.
 */
export function escapeRowMathPipes(line: string, standIn = '\\|'): string {
  if (!line.includes('$') || !line.includes('|')) return line
  let escaped = ''
  let from = 0
  for (const span of matchUnlessAfter(line, ROW_MATH_RE, /\\/)) {
    if (!span[1].includes('|')) continue
    // A backslash takes the character after it along: `\|` is escaped already,
    // and in `\\|` the pipe follows a LaTeX line break.
    const inner = span[1].replace(/\\.|\|/g, (m) => (m === '|' ? standIn : m))
    escaped += `${line.slice(from, span.index)}$${inner}$`
    from = span.index + span[0].length
  }
  return escaped + line.slice(from)
}

/** Split one `| a | b |` row into trimmed, unescaped cell strings. Honors
 *  `\|` (escaped pipe) and `\\` so cells can contain literal pipes, and keeps
 *  math whole. */
function splitRow(line: string): string[] {
  return splitCells(escapeRowMathPipes(line))
}

function splitCells(line: string): string[] {
  let trimmed = line.trim()
  // Drop a single leading / trailing unescaped pipe (the common form).
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (endsWithUnescapedPipe(trimmed)) trimmed = trimmed.slice(0, -1)

  const cells: string[] = []
  let current = ''
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]
    if (ch === '\\' && i + 1 < trimmed.length) {
      // Preserve the escape sequence verbatim for an exact round-trip;
      // unescaping happens in `unescapeCell` for display.
      current += ch + trimmed[i + 1]
      i++
      continue
    }
    if (ch === '|') {
      cells.push(current)
      current = ''
      continue
    }
    current += ch
  }
  cells.push(current)
  return cells.map((c) => unescapeCell(c.trim()))
}

function endsWithUnescapedPipe(text: string): boolean {
  if (!text.endsWith('|')) return false
  // Count trailing backslashes before the final pipe; even count → unescaped.
  let backslashes = 0
  for (let i = text.length - 2; i >= 0 && text[i] === '\\'; i--) backslashes++
  return backslashes % 2 === 0
}

/** The text a source cell stands for. Exported so math in a cell reads an
 *  escaped pipe the same way everywhere it is typeset. */
export function unescapeCell(text: string): string {
  // Symmetric with escapeCell: only `\|` is an escaped pipe. Backslashes are
  // otherwise literal, so LaTeX like `\sum` and `\\` line breaks survive a
  // parse/serialize round-trip instead of losing a backslash. (#319)
  return text.replace(/\\\|/g, '|')
}

/** Escape a cell's text for the source row. Exported so the live-preview widget
 *  can render a cell through the real GFM parser using the same escaping the
 *  serializer will write to disk. */
export function escapeCell(text: string): string {
  return text.replace(/\|/g, '\\|')
}

function parseAlign(spec: string): ColumnAlign {
  const s = spec.trim()
  const left = s.startsWith(':')
  const right = s.endsWith(':')
  if (left && right) return 'center'
  if (right) return 'right'
  if (left) return 'left'
  return 'none'
}

/** Returns true when `line` looks like a GFM delimiter row (`|---|:--:|`). */
export function isDelimiterRow(line: string): boolean {
  const cells = splitRow(line)
  if (cells.length === 0) return false
  return cells.every((c) => /^:?-+:?$/.test(c.trim()))
}

/**
 * Parse a markdown table block. Returns null when the text is not a
 * well-formed table (header + delimiter + zero or more body rows).
 */
export function parseTable(block: string): MarkdownTable | null {
  const lines = block.replace(/\n+$/, '').split('\n')
  if (lines.length < 2) return null
  if (!isDelimiterRow(lines[1])) return null

  const alignCells = splitRow(lines[1])
  let headers = splitRow(lines[0])
  if (headers.length !== alignCells.length) {
    // The delimiter row says how many columns there are. When only a plain
    // split agrees with it, the columns were drawn through the formula.
    const plain = splitCells(lines[0])
    if (plain.length === alignCells.length) headers = plain
  }
  const colCount = headers.length
  if (colCount === 0) return null

  const aligns: ColumnAlign[] = []
  for (let c = 0; c < colCount; c++) aligns.push(parseAlign(alignCells[c] ?? ''))

  const rows: string[][] = []
  for (let i = 2; i < lines.length; i++) {
    if (lines[i].trim() === '') continue
    rows.push(normalizeRow(splitRow(lines[i]), colCount))
  }

  return { headers, rows, aligns }
}

function normalizeRow(cells: string[], colCount: number): string[] {
  const out = [...cells]
  while (out.length < colCount) out.push('')
  while (out.length > colCount && out[out.length - 1] === '') out.pop()
  return out
}

/**
 * Parse a table block the way the editor delimits one: the pipe rows plus the
 * optional trailing `<!-- zen:cols=… -->` width marker (`tableBlockAt` and
 * `tableRangeAt` in cm-table.ts extend their range over it). The marker
 * becomes `colWidths` here; handed to `parseTable` it would read as a body row
 * whose first cell is an HTML comment.
 */
export function parseTableBlock(block: string): MarkdownTable | null {
  const lines = block.replace(/\n+$/, '').split('\n')
  const widths = lines.length > 2 ? parseColWidthsComment(lines[lines.length - 1]) : null
  const table = parseTable(widths ? lines.slice(0, -1).join('\n') : block)
  if (table && widths) table.colWidths = widths
  return table
}

// ---------------------------------------------------------------------------
// Serialization (padded, Obsidian/prettier-ish)
// ---------------------------------------------------------------------------

function padCell(text: string, width: number, align: ColumnAlign): string {
  const pad = Math.max(0, width - cellWidth(text))
  if (align === 'right') return ' '.repeat(pad) + text
  if (align === 'center') {
    const leftPad = Math.floor(pad / 2)
    return ' '.repeat(leftPad) + text + ' '.repeat(pad - leftPad)
  }
  return text + ' '.repeat(pad)
}

function delimiterCell(width: number, align: ColumnAlign): string {
  // Width here is the inner content width; dashes fill it (min 3 visually
  // with the colons). Keep at least one dash.
  const dashes = Math.max(1, width - (align === 'center' ? 2 : align === 'none' ? 0 : 1))
  const bar = '-'.repeat(dashes)
  if (align === 'center') return `:${bar}:`
  if (align === 'left') return `:${bar}`
  if (align === 'right') return `${bar}:`
  return bar
}

export function serializeTable(table: MarkdownTable): string {
  const colCount = table.headers.length
  const widths: number[] = []
  for (let c = 0; c < colCount; c++) {
    let w = cellWidth(escapeCell(table.headers[c] ?? ''))
    for (const row of table.rows) w = Math.max(w, cellWidth(escapeCell(row[c] ?? '')))
    // Delimiter needs room for `:` markers and at least one dash.
    const align = table.aligns[c] ?? 'none'
    const minDelim = align === 'center' ? 3 : align === 'none' ? 1 : 2
    widths.push(Math.max(3, w, minDelim))
  }

  const renderRow = (cells: string[]): string => {
    const padded = cells.map((cell, c) =>
      padCell(escapeCell(cell ?? ''), widths[c] ?? 0, table.aligns[c] ?? 'none')
    )
    return `| ${padded.join(' | ')} |`
  }

  const header = renderRow(table.headers)
  const delim = `| ${table.aligns
    .map((a, c) => delimiterCell(widths[c], a))
    .join(' | ')} |`
  const body = table.rows.map(renderRow)
  const tableMd = [header, delim, ...body].join('\n')
  const cols = serializeColWidthsComment(table.colWidths)
  return cols ? `${tableMd}\n${cols}` : tableMd
}

// A trailing `<!-- zen:cols=120,auto,90 -->` line persists explicit per-column
// pixel widths (#294). A plain HTML comment is invisible in every other
// markdown renderer, travels with the note, and survives `:format`.
const COLS_COMMENT_RE = /^[ \t]*<!--[ \t]*zen:cols=([0-9,\sauto]*?)[ \t]*-->[ \t]*$/i

/** Parse a `<!-- zen:cols=… -->` width-hint line into per-column pixel widths
 *  (`null` = auto). Returns null if the line isn't a zen:cols comment. */
export function parseColWidthsComment(line: string): Array<number | null> | null {
  const m = COLS_COMMENT_RE.exec(line)
  if (!m) return null
  return (m[1] ?? '').split(',').map((part) => {
    const t = part.trim().toLowerCase()
    if (t === '' || t === 'auto') return null
    const n = Number.parseInt(t, 10)
    return Number.isFinite(n) && n > 0 ? n : null
  })
}

/** Serialize per-column widths to a `<!-- zen:cols=… -->` line, or null when no
 *  column has an explicit width (so an un-resized table emits no comment). */
export function serializeColWidthsComment(
  widths: ReadonlyArray<number | null> | undefined
): string | null {
  if (!widths || !widths.some((w) => typeof w === 'number' && w > 0)) return null
  const parts = widths.map((w) => (typeof w === 'number' && w > 0 ? String(Math.round(w)) : 'auto'))
  return `<!-- zen:cols=${parts.join(',')} -->`
}

// ---------------------------------------------------------------------------
// Structural operations — all return a new table, never mutate the input.
// ---------------------------------------------------------------------------

function clone(table: MarkdownTable): MarkdownTable {
  return {
    headers: [...table.headers],
    rows: table.rows.map((r) => [...r]),
    aligns: [...table.aligns],
    // Persisted column widths ride along. Dropping them here didn't merely
    // forget the widths: the editor extends the replaced range over the
    // trailing `<!-- zen:cols=… -->` marker, so a model without widths deletes
    // that line from the note. Any menu action — even one as unrelated as an
    // alignment change — undid a column resize. (#294 follow-up)
    ...(table.colWidths ? { colWidths: [...table.colWidths] } : {})
  }
}

export function columnCount(table: MarkdownTable): number {
  return table.headers.length
}

export function setCell(
  table: MarkdownTable,
  ref: CellRef,
  value: string
): MarkdownTable {
  const next = clone(table)
  if (ref.row < 0) {
    if (ref.col >= 0 && ref.col < next.headers.length) next.headers[ref.col] = value
  } else if (ref.row < next.rows.length) {
    const row = next.rows[ref.row]
    if (ref.col >= 0 && ref.col < row.length) row[ref.col] = value
  }
  return next
}

function emptyRow(colCount: number): string[] {
  return Array.from({ length: colCount }, () => '')
}

/** Insert an empty body row at `index` (clamped). */
export function insertRow(table: MarkdownTable, index: number): MarkdownTable {
  const next = clone(table)
  const at = Math.max(0, Math.min(index, next.rows.length))
  next.rows.splice(at, 0, emptyRow(columnCount(next)))
  return next
}

export function deleteRow(table: MarkdownTable, index: number): MarkdownTable {
  if (index < 0 || index >= table.rows.length) return table
  const next = clone(table)
  next.rows.splice(index, 1)
  return next
}

export function duplicateRow(table: MarkdownTable, index: number): MarkdownTable {
  if (index < 0 || index >= table.rows.length) return table
  const next = clone(table)
  next.rows.splice(index + 1, 0, [...next.rows[index]])
  return next
}

export function moveRow(
  table: MarkdownTable,
  from: number,
  to: number
): MarkdownTable {
  if (from < 0 || from >= table.rows.length) return table
  const next = clone(table)
  const [row] = next.rows.splice(from, 1)
  const at = Math.max(0, Math.min(to, next.rows.length))
  next.rows.splice(at, 0, row)
  return next
}

/** Insert an empty column at `index` (clamped) with the given alignment. */
export function insertColumn(
  table: MarkdownTable,
  index: number,
  align: ColumnAlign = 'none'
): MarkdownTable {
  const next = clone(table)
  const at = Math.max(0, Math.min(index, columnCount(next)))
  next.headers.splice(at, 0, '')
  next.aligns.splice(at, 0, align)
  // A width belongs to its column, so it follows the column through every
  // structural edit; a new column starts auto-width (null).
  next.colWidths?.splice(at, 0, null)
  for (const row of next.rows) row.splice(at, 0, '')
  return next
}

export function deleteColumn(table: MarkdownTable, index: number): MarkdownTable {
  if (index < 0 || index >= columnCount(table)) return table
  if (columnCount(table) <= 1) return table // never leave a 0-column table
  const next = clone(table)
  next.headers.splice(index, 1)
  next.aligns.splice(index, 1)
  next.colWidths?.splice(index, 1)
  for (const row of next.rows) row.splice(index, 1)
  return next
}

export function duplicateColumn(
  table: MarkdownTable,
  index: number
): MarkdownTable {
  if (index < 0 || index >= columnCount(table)) return table
  const next = clone(table)
  next.headers.splice(index + 1, 0, next.headers[index])
  next.aligns.splice(index + 1, 0, next.aligns[index])
  next.colWidths?.splice(index + 1, 0, next.colWidths[index] ?? null)
  for (const row of next.rows) row.splice(index + 1, 0, row[index])
  return next
}

export function moveColumn(
  table: MarkdownTable,
  from: number,
  to: number
): MarkdownTable {
  if (from < 0 || from >= columnCount(table)) return table
  const next = clone(table)
  const moveItem = <T>(arr: T[]): void => {
    const [item] = arr.splice(from, 1)
    // Not `arr.length`: a row can hold cells past the last column.
    const at = Math.max(0, Math.min(to, columnCount(table) - 1))
    arr.splice(at, 0, item)
  }
  moveItem(next.headers)
  moveItem(next.aligns)
  if (next.colWidths) moveItem(next.colWidths)
  for (const row of next.rows) moveItem(row)
  return next
}

export function setColumnAlign(
  table: MarkdownTable,
  index: number,
  align: ColumnAlign
): MarkdownTable {
  if (index < 0 || index >= columnCount(table)) return table
  const next = clone(table)
  next.aligns[index] = align
  return next
}

/** Sort body rows by a column. Numeric when every value parses as a number;
 *  otherwise a locale-aware string compare. */
export function sortByColumn(
  table: MarkdownTable,
  index: number,
  direction: 'asc' | 'desc'
): MarkdownTable {
  if (index < 0 || index >= columnCount(table)) return table
  const next = clone(table)
  const dir = direction === 'asc' ? 1 : -1
  const values = next.rows.map((r) => (r[index] ?? '').trim())
  const allNumeric =
    values.length > 0 &&
    values.every((v) => v !== '' && !Number.isNaN(Number(v)))
  next.rows.sort((a, b) => {
    const av = (a[index] ?? '').trim()
    const bv = (b[index] ?? '').trim()
    if (allNumeric) return (Number(av) - Number(bv)) * dir
    return av.localeCompare(bv) * dir
  })
  return next
}

/** Set a list of cells to empty strings (header cells use row === -1). */
export function clearCells(table: MarkdownTable, cells: CellRef[]): MarkdownTable {
  let next = table
  for (const ref of cells) next = setCell(next, ref, '')
  return next
}
