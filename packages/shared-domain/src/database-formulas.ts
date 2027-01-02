/**
 * Formulas in a database: `=[@Budget]-[@Actual]`, `=SUM([Actual])`.
 *
 * Cells are named the way Excel names them inside a table: `[@Budget]` is this
 * row's Budget and `[Budget]` the whole column. There are no A1 references on
 * purpose: rows are records that a view sorts and filters, so "B2" would mean a
 * different record in every view.
 *
 * What is stored is not what is typed. A stored formula names columns by field
 * id (`{@f-budget}`, `{f-budget}`), as filters and sorts do, so renaming a
 * column in any program never breaks it. Bracketed names are read too, which is
 * what a person editing schema.json by hand writes.
 *
 * The formula lives on the field and its RESULT in data.csv, so everything that
 * reads the CSV (older builds, `zn`, search, the Board) sees real values.
 * `recalcDatabase` is the one place results are worked out. It never throws: a
 * formula that cannot be worked out answers an error value such as `#DIV/0!`.
 */
import type { DatabaseDoc, DbField, DbRow, DbTotal, FieldType } from './databases'
import { cellNumber, numberCell, ownEntry } from './database-format'
import { linkedCsvPath, rollupOf, rowsById, splitRecordLinks, type LinkedDatabases } from './database-relations'
import { isCheckboxTrue } from './database-transforms'

const MAX_LENGTH = 8192
const MAX_DEPTH = 64
// Limits the Go copy in ZenNotes/tui shares, so a formula neither program can
// finish answers the same error in both. schema.json may come from anywhere,
// and running out of stack or memory would keep the database from opening.
/** How many steps may stand on each other in one formula. */
const MAX_STEPS = 200
/** The same across the columns that formulas read from each other. */
const MAX_NESTING = 1000
/** How deep a linked total may still start. Beyond it the chain is taken up
 *  again from there, so what rows say of each other has no limit of its own. */
const MAX_TOTAL_NESTING = 500
/** The longest text a formula makes, which is what a spreadsheet cell holds. */
const MAX_TEXT = 32_767

export type FormulaError =
  | '#DIV/0!' | '#NAME?' | '#VALUE!' | '#REF!' | '#NUM!' | '#N/A' | '#CIRC!' | '#ERROR!'

/** What an error value means, for the cell's tooltip. */
export const FORMULA_ERRORS: Record<FormulaError, string> = {
  '#DIV/0!': 'Divides by zero or an empty cell',
  '#NAME?': 'Names a column or function that does not exist',
  '#VALUE!': 'Uses text where it needs a number or a date',
  '#REF!': 'Uses a column that was deleted',
  '#NUM!': 'The result is not a number that can be shown',
  '#N/A': 'Found no match',
  '#CIRC!': 'Depends on its own result',
  '#ERROR!': 'The formula is not complete'
}

export function isFormulaError(cell: string): cell is FormulaError {
  return Object.prototype.hasOwnProperty.call(FORMULA_ERRORS, cell)
}

const FORMULA_TYPES = new Set<FieldType>(['text', 'number', 'date', 'checkbox'])

/** Which fields take formulas. Selects and note links hold picked values, and
 *  the id column is the row's identity. */
export function takesFormulas(doc: Pick<DatabaseDoc, 'idFieldId'>, field: DbField): boolean {
  return field.id !== doc.idFieldId && FORMULA_TYPES.has(field.type)
}

function asFormula(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('=') && value.trim().length > 1 ? value : null
}

/** The stored formula behind a cell, its own or its column's, or null. */
export function cellFormula(field: DbField, rowId: string): string | null {
  const own = ownEntry(field.cellFormulas, rowId)
  if (own === null) return null
  return asFormula(own) ?? asFormula(field.formula)
}

// ---------------------------------------------------------------------------
// Reading a formula
// ---------------------------------------------------------------------------

type Op = '+' | '-' | '*' | '/' | '^' | '&' | '=' | '<>' | '<' | '>' | '<=' | '>='

interface Ref {
  kind: 'ref'
  /** A field id, when the text names one with braces. */
  id?: string
  /** A column name, when it uses brackets. */
  name?: string
  thisRow: boolean
}

type Token =
  | { kind: 'number'; value: number; at: number }
  | { kind: 'text'; value: string; at: number }
  | { kind: 'word'; value: string; at: number }
  | { kind: 'op'; value: Op | '%'; at: number }
  | { kind: 'open' | 'close' | 'comma'; at: number }
  | (Ref & { at: number; end: number })

class FormulaSyntaxError extends Error {}

/** Read `[Name]`, `[@Name]` or `[@[Name]]` at `at`. A `'` escapes the
 *  character after it, as in Excel: a column called `Cost [EUR]` is
 *  `[Cost '[EUR']]`. */
function readBracket(text: string, at: number): (Ref & { end: number }) | null {
  let i = at + 1
  let thisRow = false
  if (text[i] === '@') {
    thisRow = true
    i++
  }
  const nested = text[i] === '['
  if (nested) i++
  let name = ''
  for (; i < text.length; i++) {
    if (text[i] === "'" && i + 1 < text.length) {
      name += text[++i]
    } else if (text[i] === ']') {
      if (nested && text[i + 1] !== ']') return null
      return { kind: 'ref', name: name.trim(), thisRow, end: i + (nested ? 2 : 1) }
    } else name += text[i]
  }
  return null
}

function readBrace(text: string, at: number): (Ref & { end: number }) | null {
  const close = text.indexOf('}', at)
  if (close < 0) return null
  const inside = text.slice(at + 1, close)
  const thisRow = inside.startsWith('@')
  const id = thisRow ? inside.slice(1) : inside
  return id ? { kind: 'ref', id, thisRow, end: close + 1 } : null
}

function tokenize(text: string): Token[] {
  const out: Token[] = []
  let i = text.startsWith('=') ? 1 : 0
  while (i < text.length) {
    const ch = text[i]
    const at = i
    if (/\s/.test(ch)) i++
    else if (ch === '"') {
      let value = ''
      for (i++; ; i++) {
        if (i >= text.length) throw new FormulaSyntaxError('A text is missing its closing quote')
        if (text[i] !== '"') value += text[i]
        else if (text[i + 1] === '"') {
          value += '"'
          i++
        } else break
      }
      i++
      out.push({ kind: 'text', value, at })
    } else if (ch === '[' || ch === '{') {
      const ref = ch === '[' ? readBracket(text, i) : readBrace(text, i)
      if (!ref) throw new FormulaSyntaxError('A column name is missing its closing bracket')
      out.push({ ...ref, at })
      i = ref.end
    } else if (/[\d.]/.test(ch)) {
      const match = /^(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?/i.exec(text.slice(i))
      if (!match) throw new FormulaSyntaxError(`"${ch}" does not belong here`)
      out.push({ kind: 'number', value: Number(match[0]), at })
      i += match[0].length
    } else if (/[A-Za-z_]/.test(ch)) {
      const word = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(text.slice(i))![0]
      out.push({ kind: 'word', value: word.toUpperCase(), at })
      i += word.length
    } else if (ch === '(' || ch === ')') {
      out.push({ kind: ch === '(' ? 'open' : 'close', at })
      i++
    } else if (ch === ',' || ch === ';') {
      // A spreadsheet in a locale with decimal commas separates with `;`.
      out.push({ kind: 'comma', at })
      i++
    } else {
      const pair = text.slice(i, i + 2)
      if (pair === '<>' || pair === '<=' || pair === '>=') {
        out.push({ kind: 'op', value: pair, at })
        i += 2
      } else if ('+-*/^&=<>%'.includes(ch)) {
        out.push({ kind: 'op', value: ch as Op | '%', at })
        i++
      } else throw new FormulaSyntaxError(`"${ch}" does not belong here`)
    }
  }
  return out
}

type Node =
  | { kind: 'value'; value: Scalar }
  | Ref
  | { kind: 'unary'; op: '-' | '+' | '%'; arg: Node }
  | { kind: 'binary'; op: Op; left: Node; right: Node }
  | { kind: 'call'; name: string; args: Node[] }

const LEVELS: Op[][] = [
  ['=', '<>', '<', '>', '<=', '>='],
  ['&'],
  ['+', '-'],
  ['*', '/'],
  ['^']
]

function parse(text: string): Node {
  if (text.length > MAX_LENGTH) throw new FormulaSyntaxError('The formula is too long')
  const tokens = tokenize(text)
  let pos = 0
  let depth = 0
  const peek = (): Token | undefined => tokens[pos]
  const isOp = (token: Token | undefined, ops: readonly string[]): boolean =>
    token?.kind === 'op' && ops.includes(token.value)
  // 1+1+1… puts each sum on top of the last one, however flat it looks.
  const heights = new Map<Node, number>()
  const onTop = (node: Node, ...parts: Node[]): Node => {
    const height = 1 + parts.reduce((most, part) => Math.max(most, heights.get(part) ?? 0), 0)
    if (height > MAX_STEPS) throw new FormulaSyntaxError('The formula has too many steps')
    heights.set(node, height)
    return node
  }

  function level(n: number): Node {
    if (n === LEVELS.length) return unary()
    let left = level(n + 1)
    while (isOp(peek(), LEVELS[n])) {
      const op = (tokens[pos++] as { value: Op }).value
      const right = level(n + 1)
      left = onTop({ kind: 'binary', op, left, right }, left, right)
    }
    return left
  }
  // A sign binds tighter than ^, as in every spreadsheet: -2^2 is 4.
  function unary(): Node {
    if (++depth > MAX_DEPTH) throw new FormulaSyntaxError('The formula is nested too deep')
    try {
      if (isOp(peek(), ['-', '+'])) {
        const op = (tokens[pos++] as { value: '-' | '+' }).value
        const arg = unary()
        return onTop({ kind: 'unary', op, arg }, arg)
      }
      let node = primary()
      while (isOp(peek(), ['%'])) {
        pos++
        node = onTop({ kind: 'unary', op: '%', arg: node }, node)
      }
      return node
    } finally {
      depth--
    }
  }
  function primary(): Node {
    const token = tokens[pos++]
    if (!token) throw new FormulaSyntaxError('The formula ends too soon')
    switch (token.kind) {
      case 'number':
      case 'text':
        return { kind: 'value', value: token.value }
      case 'ref': {
        const { id, name, thisRow } = token
        return { kind: 'ref', id, name, thisRow }
      }
      case 'open': {
        const node = level(0)
        // The last brackets close themselves, as Excel lets them.
        if (peek() && tokens[pos++].kind !== 'close') throw new FormulaSyntaxError('A ) is missing')
        return node
      }
      case 'word': {
        if (peek()?.kind !== 'open') {
          if (token.value === 'TRUE' || token.value === 'FALSE') {
            return { kind: 'value', value: token.value === 'TRUE' }
          }
          return { kind: 'value', value: fail('#NAME?') }
        }
        pos++
        const args: Node[] = []
        if (peek()?.kind === 'close') pos++
        else {
          while (peek()) {
            // An argument left empty (`IF(a,,b)`) is a blank.
            const next = peek()!.kind
            args.push(next === 'comma' || next === 'close' ? { kind: 'value', value: null } : level(0))
            const after = tokens[pos++]
            if (!after || after.kind === 'close') break
            if (after.kind !== 'comma') throw new FormulaSyntaxError(`${token.value} is missing a comma`)
            if (!peek()) args.push({ kind: 'value', value: null })
          }
        }
        return onTop({ kind: 'call', name: token.value, args }, ...args)
      }
      default:
        throw new FormulaSyntaxError('Something is missing before this point')
    }
  }

  const node = level(0)
  if (pos < tokens.length) throw new FormulaSyntaxError('Something is missing between two parts')
  return node
}

// ---------------------------------------------------------------------------
// Typed text and stored text
// ---------------------------------------------------------------------------

function escapeName(name: string): string {
  return name.replace(/['[\]#@]/g, "'$&")
}

/** How a formula names a field: `[@Budget]` for this row, `[Budget]` for all. */
export function fieldReference(field: Pick<DbField, 'name'>, thisRow: boolean): string {
  return `[${thisRow ? '@' : ''}${escapeName(field.name)}]`
}

function fieldByName(fields: DbField[], name: string): DbField | undefined {
  const lower = name.toLowerCase()
  return fields.find((f) => f.name === name) ?? fields.find((f) => f.name.trim().toLowerCase() === lower)
}

/** `text` with each column reference outside quotes replaced. */
function mapReferences(text: string, replace: (ref: Ref, source: string) => string): string {
  let out = ''
  for (let i = 0; i < text.length; ) {
    if (text[i] === '"') {
      const close = text.indexOf('"', i + 1)
      const end = close < 0 ? text.length : close + 1
      out += text.slice(i, end)
      i = end
      continue
    }
    const ref = text[i] === '[' ? readBracket(text, i) : text[i] === '{' ? readBrace(text, i) : null
    if (ref) {
      out += replace(ref, text.slice(i, ref.end))
      i = ref.end
    } else out += text[i++]
  }
  return out
}

/** Phone keyboards and copied text put curly quotes around a text; a formula
 *  reads straight ones. Same length, so a caret in `text` stays where it is.
 *  Inside straight quotes, and in a column's name, a curly quote is just text. */
export function straightenQuotes(text: string): string {
  let out = ''
  let open: 'straight' | 'curly' | null = null
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    const curly = /[\u201c-\u201f]/.test(ch)
    if (open === 'straight') {
      if (ch === '"') open = null
      out += ch
    } else if (open === 'curly') {
      if (curly || ch === '"') open = null
      out += curly ? '"' : ch
    } else if (ch === '[' || ch === '{') {
      const ref = ch === '[' ? readBracket(text, i) : readBrace(text, i)
      const end = ref ? ref.end : text.length
      out += text.slice(i, end)
      i = end - 1
    } else {
      if (curly || ch === '"') open = curly ? 'curly' : 'straight'
      out += curly ? '"' : ch
    }
  }
  return out
}

/** A typed formula as it is stored: columns by id. A name that is no column
 *  yet stays a name, and starts working when a column gets it. */
export function storeFormula(typed: string, fields: DbField[]): string {
  const stored = mapReferences(straightenQuotes(typed.trim()), (ref, source) => {
    const field = ref.name === undefined ? undefined : fieldByName(fields, ref.name)
    return field ? `{${ref.thisRow ? '@' : ''}${field.id}}` : source
  })
  let open = 0
  try {
    for (const token of tokenize(stored)) open += token.kind === 'open' ? 1 : token.kind === 'close' ? -1 : 0
  } catch {
    return stored
  }
  return stored + ')'.repeat(Math.max(0, open))
}

/** A stored formula as a person reads and edits it: columns by name. */
export function showFormula(stored: string, fields: DbField[]): string {
  return mapReferences(stored, (ref, source) => {
    if (ref.id === undefined) return source
    const field = fields.find((f) => f.id === ref.id)
    return field ? fieldReference(field, ref.thisRow) : '[#REF!]'
  })
}

/** What stops a formula from being worked out, in words, or null. */
export function formulaProblem(stored: string, fields: DbField[]): string | null {
  let node: Node
  try {
    node = parse(stored)
  } catch (err) {
    return err instanceof FormulaSyntaxError ? err.message : FORMULA_ERRORS['#ERROR!']
  }
  let problem: string | null = null
  const visit = (at: Node): void => {
    if (problem) return
    if (at.kind === 'ref') {
      const missing = at.id !== undefined ? !fields.some((f) => f.id === at.id) : !fieldByName(fields, at.name!)
      if (missing) {
        problem = at.id !== undefined || at.name === '#REF!' ? FORMULA_ERRORS['#REF!'] : `No column named "${at.name}"`
      }
    } else if (at.kind === 'unary') visit(at.arg)
    else if (at.kind === 'binary') {
      visit(at.left)
      visit(at.right)
    } else if (at.kind === 'call') {
      const fn = lookupFunction(at.name)
      if (!fn) problem = `No function named ${at.name}`
      else if (at.args.length < fn.min || at.args.length > fn.max) {
        problem = `${at.name} takes ${fn.args || 'nothing'}`
      } else at.args.forEach(visit)
    }
  }
  visit(node)
  return problem
}

/** The ids of the columns a stored formula names. */
export function formulaReferences(stored: string, fields: DbField[]): string[] {
  const out: string[] = []
  mapReferences(stored, (ref, source) => {
    const id = ref.id ?? fieldByName(fields, ref.name!)?.id
    if (id !== undefined) out.push(id)
    return source
  })
  return out
}

/** True when a formula reads its own row, so it fits every row of a column. */
export function usesThisRow(stored: string): boolean {
  let found = false
  mapReferences(stored, (ref, source) => {
    if (ref.thisRow) found = true
    return source
  })
  return found
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

/** A day, counted from 1970-01-01, so days subtract and add as numbers. */
interface Day {
  day: number
}
interface Failure {
  error: FormulaError
}
type Scalar = number | string | boolean | null | Day | Failure
type Value = Scalar | Scalar[]

const fail = (error: FormulaError): Failure => ({ error })
const isFailure = (v: Scalar): v is Failure => typeof v === 'object' && v !== null && 'error' in v
const isDay = (v: Scalar): v is Day => typeof v === 'object' && v !== null && 'day' in v

const DAY_MS = 86_400_000
function dayFromIso(text: string): Day | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null
  const ms = Date.parse(`${text}T00:00:00Z`)
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== text) return null
  return { day: Math.round(ms / DAY_MS) }
}
function dayFromParts(year: number, month: number, date: number): Scalar {
  const ms = new Date(0).setUTCFullYear(year, month - 1, date)
  return isoFromDay(ms / DAY_MS) ? { day: Math.round(ms / DAY_MS) } : fail('#NUM!')
}
/** A cell stores four-digit years only, so nothing outside them is a date. */
function isoFromDay(day: number): string | null {
  const date = new Date(Math.floor(day) * DAY_MS)
  if (Number.isNaN(date.getTime())) return null
  const iso = date.toISOString()
  return /^\d{4}-/.test(iso) ? iso.slice(0, 10) : null
}

/** Text that is plainly a number. A code such as `007`, and a number too long
 *  to hold exactly, stay text. */
function plainNumber(text: string): number | null {
  return /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(text) ? Number(text) : null
}

/** A stored cell as a value. A text column whose cell reads `42` holds a
 *  number to a formula, as a spreadsheet cell would: a new field is text. */
function readCell(field: DbField, cell: string): Scalar {
  if (field.type === 'checkbox') return isCheckboxTrue(cell)
  const text = cell.trim()
  if (text === '') return null
  if (field.type === 'number') return cellNumber(text) ?? cell
  if (field.type === 'date') return dayFromIso(text) ?? cell
  // A total's last result, where the linked database is out of reach.
  if (field.type === 'rollup') {
    return isFormulaError(text) ? fail(text) : (cellNumber(text) ?? dayFromIso(text) ?? cell)
  }
  return plainNumber(text) ?? cell
}

/** A result as the cell stores it. */
function writeCell(field: DbField, value: Scalar): string {
  if (value === null) return field.type === 'checkbox' ? 'false' : ''
  if (isFailure(value)) return value.error
  if (field.type === 'checkbox') {
    const truth = toBoolean(value)
    return isFailure(truth as Scalar) ? (truth as Failure).error : String(truth)
  }
  if (isDay(value)) return isoFromDay(value.day) ?? '#NUM!'
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '#NUM!'
    return field.type === 'date' ? (isoFromDay(value) ?? '#NUM!') : numberCell(value)
  }
  return String(value)
}

function toNumber(value: Scalar): number | Failure {
  if (value === null) return 0
  if (typeof value === 'number') return value
  if (typeof value === 'boolean') return value ? 1 : 0
  if (isFailure(value)) return value
  if (isDay(value)) return value.day
  const text = value.trim()
  return cellNumber(text) ?? dayFromIso(text)?.day ?? fail('#VALUE!')
}
function toText(value: Scalar): string {
  if (value === null) return ''
  if (typeof value === 'number') return numberCell(value)
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (isDay(value)) return isoFromDay(value.day) ?? ''
  if (isFailure(value)) return value.error
  return value
}
function toBoolean(value: Scalar): boolean | Failure {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    if (text === 'true') return true
    if (text === 'false') return false
    return fail('#VALUE!')
  }
  const n = toNumber(value)
  return typeof n === 'number' ? n !== 0 : n
}

/** Order two values as a spreadsheet does: numbers before text before
 *  TRUE/FALSE, text without case, a blank equal to 0, "" and FALSE. */
function compare(a: Scalar, b: Scalar): number {
  if (typeof a === 'number' && typeof b === 'number') return compareNumbers(a, b)
  const blankAs = (other: Scalar): Scalar => (typeof other === 'string' ? '' : typeof other === 'boolean' ? false : 0)
  const x = a === null ? blankAs(b) : a
  const y = b === null ? blankAs(a) : b
  const [l, r] = [dayBeside(x, y), dayBeside(y, x)]
  const rank = (v: Scalar): number => (typeof v === 'boolean' ? 2 : typeof v === 'string' ? 1 : 0)
  if (rank(l) !== rank(r)) return rank(l) - rank(r)
  if (typeof l === 'string' && typeof r === 'string') {
    const [p, q] = [l.toLowerCase(), r.toLowerCase()]
    return p === q ? 0 : p < q ? -1 : 1
  }
  return compareNumbers(toNumber(l) as number, toNumber(r) as number)
}

/** A date typed as text in a formula ("2026-12-04") still meets a date. */
function dayBeside(v: Scalar, other: Scalar): Scalar {
  return typeof v === 'string' && other !== null && isDay(other) ? (dayFromIso(v.trim()) ?? v) : v
}

/** The 15 digits a cell keeps of a number, and all a spreadsheet compares. */
const fifteenDigits = (n: number): number => Number(n.toPrecision(15))

/** Two numbers whose cells would read the same are equal: 0.1 + 0.2 is 0.3. */
function compareNumbers(x: number, y: number): number {
  const apart = x - y
  // Further apart than one step of the 15th digit, they need no rounding.
  if (apart === 0 || !(Math.abs(apart) <= 1e-14 * Math.max(Math.abs(x), Math.abs(y)))) return apart
  return fifteenDigits(x) - fifteenDigits(y)
}

/** x + y, and 0 where only the tail binary fractions leave is left of it. */
function addNumbers(x: number, y: number): number {
  const n = x + y
  return Math.abs(n) < 1e-15 * Math.max(Math.abs(x), Math.abs(y)) ? 0 : n
}

function binary(op: Op, a: Scalar, b: Scalar): Scalar {
  if (isFailure(a)) return a
  if (isFailure(b)) return b
  if (op === '&') return joined([toText(a), toText(b)], '')
  if (op === '=' || op === '<>' || op === '<' || op === '>' || op === '<=' || op === '>=') {
    const order = compare(a, b)
    return op === '=' ? order === 0 : op === '<>' ? order !== 0 : op === '<' ? order < 0
      : op === '>' ? order > 0 : op === '<=' ? order <= 0 : order >= 0
  }
  const moves = op === '+' || op === '-'
  const left = moves ? dayBeside(a, b) : a
  const right = moves ? dayBeside(b, a) : b
  const x = toNumber(left)
  const y = toNumber(right)
  if (typeof x !== 'number') return x
  if (typeof y !== 'number') return y
  switch (op) {
    case '+':
    case '-': {
      const n = addNumbers(x, op === '+' ? y : -y)
      // A date moved by days is a date; two dates apart are a number of days.
      return isDay(left) !== isDay(right) && !(op === '-' && isDay(right)) ? { day: n } : finite(n)
    }
    case '*':
      return finite(x * y)
    case '/':
      return y === 0 ? fail('#DIV/0!') : finite(x / y)
    default:
      return x === 0 && y < 0 ? fail('#DIV/0!') : finite(x ** y)
  }
}
/** Texts as one, measured before it is made. */
function joined(texts: string[], separator: string): Scalar {
  const length = texts.reduce((sum, text) => sum + text.length, separator.length * Math.max(0, texts.length - 1))
  return length > MAX_TEXT ? fail('#VALUE!') : texts.join(separator)
}
const finite = (n: number): Scalar => (Number.isFinite(n) ? n : fail('#NUM!'))

/** `*` and `?` in a criterion, `~` before one to mean it. Two pointers and one
 *  step back, never a RegExp: the pattern is the user's. */
function wildcardMatch(pattern: string, text: string): boolean {
  const parts: Array<{ any?: 'many' | 'one'; ch?: string }> = []
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]
    if (ch === '~' && i + 1 < pattern.length) parts.push({ ch: pattern[++i] })
    else parts.push(ch === '*' ? { any: 'many' } : ch === '?' ? { any: 'one' } : { ch })
  }
  let p = 0
  let t = 0
  let star = -1
  let mark = 0
  while (t < text.length) {
    const part = parts[p]
    if (part && (part.any === 'one' || part.ch === text[t])) {
      p++
      t++
    } else if (part?.any === 'many') {
      star = p++
      mark = t
    } else if (star >= 0) {
      p = star + 1
      t = ++mark
    } else return false
  }
  while (parts[p]?.any === 'many') p++
  return p === parts.length
}

/** A criterion of SUMIF and its kin: a value to equal, or text such as
 *  `">100"`, `"<>Done"` or `"Rent*"`. One without a `test` compares its `want`:
 *  equal to a value of any kind, or against a number. */
function criterion(raw: Scalar): { op: Op; want: Scalar; test?: (value: Scalar) => boolean } {
  let op: Op = '='
  let want: Scalar = raw === null ? 0 : raw
  if (raw !== null && isFailure(raw)) return { op, want, test: () => false }
  if (typeof raw === 'string') {
    const match = /^(<>|<=|>=|=|<|>)?([\s\S]*)$/.exec(raw)!
    op = (match[1] as Op | undefined) ?? '='
    const text = match[2]
    want = plainNumber(text.trim()) ?? dayFromIso(text.trim()) ?? text
    if (typeof want === 'string' && /^(true|false)$/i.test(want)) want = want.toLowerCase() === 'true'
    if (want === '') {
      // `"="` finds blanks and `"<>"` everything else.
      return { op, want, test: (v) => (toText(v) === '') === (op === '=') }
    }
  }
  if (typeof want === 'string' && (op === '=' || op === '<>')) {
    if (op === '=' && !/[*?~]/.test(want)) return { op, want }
    const pattern = want.toLowerCase()
    return { op, want, test: (v) => (typeof v === 'string' && wildcardMatch(pattern, v.toLowerCase())) === (op === '=') }
  }
  if (typeof want === 'string' || (typeof want === 'boolean' && op !== '=')) {
    return { op, want, test: (v) => (typeof v === typeof want ? binary(op, v, want) === true : op === '<>') }
  }
  return { op, want }
}

// ---------------------------------------------------------------------------
// Functions
// ---------------------------------------------------------------------------

interface FunctionSpec {
  /** Shown while typing: what goes between the brackets. */
  args: string
  hint: string
  min: number
  max: number
  /** Which arguments take a whole column (`true` = all). A column anywhere
   *  else means this row's cell, as Excel reads one where one value goes. */
  lists?: true | number[] | ((index: number) => boolean)
  /** Errors in the arguments reach the function instead of being its answer. */
  seesErrors?: boolean
  run: (args: Value[], context: RunContext) => Scalar
}
interface RunContext {
  today: number
}
/** Functions that go through whole columns for each row that asks. */
const BY_CRITERIA = new Set(['SUMIF', 'AVERAGEIF', 'COUNTIF', 'SUMIFS', 'COUNTIFS'])

const list = (v: Value): Scalar[] => (Array.isArray(v) ? v : [v])
const one = (v: Value | undefined): Scalar => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null))

/** The numbers in the arguments: text and TRUE/FALSE count when written in the
 *  formula, not when they sit in a column. */
function numbersIn(args: Value[]): number[] | Failure {
  const out: number[] = []
  for (const arg of args) {
    if (Array.isArray(arg)) {
      for (const v of arg) {
        if (typeof v === 'number') out.push(v)
        else if (v !== null && typeof v === 'object') {
          if (isFailure(v)) return v
          out.push(v.day)
        }
      }
    } else if (arg !== null) {
      const n = toNumber(arg)
      if (typeof n !== 'number') return n
      out.push(n)
    }
  }
  return out
}
/** Whether what went in was dates only, so a MIN of dates is a date. */
function onlyDays(args: Value[]): boolean {
  const seen = args.flatMap(list).filter((v) => typeof v === 'number' || (v !== null && isDay(v)))
  return seen.length > 0 && seen.every((v) => v !== null && isDay(v))
}
const overNumbers =
  (work: (numbers: number[]) => Scalar, keepDays = false) =>
  (args: Value[]): Scalar => {
    const numbers = numbersIn(args)
    if (!Array.isArray(numbers)) return numbers
    const result = work(numbers)
    return keepDays && typeof result === 'number' && numbers.length > 0 && onlyDays(args) ? { day: result } : result
  }
const sum = (numbers: number[]): number => numbers.reduce((a, b) => a + b, 0)
const largest = (numbers: number[], sign: 1 | -1): number =>
  numbers.length ? sign * numbers.reduce((a, b) => Math.max(a, sign * b), -Infinity) : 0

/** A function of numbers, one per argument. */
const numeric =
  (work: (...numbers: number[]) => Scalar) =>
  (args: Value[]): Scalar => {
    const numbers: number[] = []
    for (const arg of args) {
      const n = toNumber(one(arg))
      if (typeof n !== 'number') return n
      numbers.push(n)
    }
    return work(...numbers)
  }

function roundTo(n: number, digits: number, how: (x: number) => number): Scalar {
  const places = Math.trunc(digits)
  if (Math.abs(places) > 15) return finite(n)
  const factor = 10 ** Math.abs(places)
  const scaled = Number((places >= 0 ? Math.abs(n) * factor : Math.abs(n) / factor).toPrecision(15))
  const rounded = Math.sign(n) * how(scaled)
  return finite(places >= 0 ? rounded / factor : rounded * factor)
}

/** A column as criteria read it: its rows by value, and its numbers in a row.
 *  Kept with the column, so 5,000 rows that each look themselves up walk it
 *  once and not 5,000 times. */
interface ColumnIndex {
  byValue?: Map<string, number[]>
  numbers?: Float64Array
}
const columnIndexes = new WeakMap<Scalar[], ColumnIndex>()
function columnIndex(values: Scalar[]): ColumnIndex {
  let index = columnIndexes.get(values)
  if (!index) columnIndexes.set(values, (index = {}))
  return index
}

/** What two values share when a criterion finds them equal. */
function valueKey(v: Scalar): string | null {
  if (v === null || isFailure(v)) return null
  if (typeof v === 'string') return `s${v.toLowerCase()}`
  if (typeof v === 'boolean') return `b${v}`
  return `n${fifteenDigits(isDay(v) ? v.day : v)}`
}
function rowsByValue(values: Scalar[]): Map<string, number[]> {
  const index = columnIndex(values)
  if (!index.byValue) {
    index.byValue = new Map()
    values.forEach((v, row) => {
      const key = valueKey(v)
      if (key === null) return
      const rows = index.byValue!.get(key)
      if (rows) rows.push(row)
      else index.byValue!.set(key, [row])
    })
  }
  return index.byValue
}
/** The numbers of a column, and NaN where there is none, which is never
 *  greater or less than anything. */
function numbersByRow(values: Scalar[]): Float64Array {
  const index = columnIndex(values)
  index.numbers ??= Float64Array.from(values, (v) =>
    typeof v === 'number' ? fifteenDigits(v) : v !== null && typeof v === 'object' && isDay(v) ? v.day : NaN
  )
  return index.numbers
}

function rowsThatMatch(values: Scalar[], raw: Scalar): number[] {
  const { op, want, test } = criterion(raw)
  if (test) return values.flatMap((v, row) => (test(v) ? [row] : []))
  if (op === '=') return rowsByValue(values).get(valueKey(want) ?? '') ?? []
  const out: number[] = []
  const numbers = numbersByRow(values)
  const n = fifteenDigits(toNumber(want) as number)
  for (let row = 0; row < numbers.length; row++) {
    const v = numbers[row]
    if (op === '<' ? v < n : op === '>' ? v > n : op === '<=' ? v <= n : op === '>=' ? v >= n : v !== n) out.push(row)
  }
  return out
}

/** The rows every (column, criterion) pair of a *IFS function lets through. */
function matchingRows(pairs: Value[]): number[] {
  let out: number[] | null = null
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    const rows = rowsThatMatch(list(pairs[i]), one(pairs[i + 1]))
    const also: Set<number> = new Set(rows)
    out = out ? out.filter((row) => also.has(row)) : rows
  }
  return out ?? []
}
const pick = (values: Value, rows: number[]): Scalar[] => rows.map((i) => list(values)[i] ?? null)
const average = overNumbers((n) => (n.length ? sum(n) / n.length : fail('#DIV/0!')), true)
const total = overNumbers(sum)

const dayPart = (read: (date: Date) => number) => numeric((n) => {
  const date = new Date(Math.floor(n) * DAY_MS)
  return Number.isNaN(date.getTime()) ? fail('#NUM!') : read(date)
})
/** The same day some months on, or the last one a shorter month has. */
function addMonths(n: number, months: number, endOfMonth: boolean): Scalar {
  const from = new Date(Math.floor(n) * DAY_MS)
  if (Number.isNaN(from.getTime())) return fail('#NUM!')
  // Not Date.UTC, which reads the year 50 as 1950.
  const last = new Date(new Date(0).setUTCFullYear(from.getUTCFullYear(), from.getUTCMonth() + Math.trunc(months) + 1, 0))
  if (Number.isNaN(last.getTime())) return fail('#NUM!')
  return dayFromParts(last.getUTCFullYear(), last.getUTCMonth() + 1,
    endOfMonth ? last.getUTCDate() : Math.min(from.getUTCDate(), last.getUTCDate()))
}

const MANY = 255
const FUNCTIONS: Record<string, FunctionSpec> = {
  SUM: { args: '[Column]', hint: 'Adds numbers', min: 1, max: MANY, lists: true, run: total },
  AVERAGE: { args: '[Column]', hint: 'The mean', min: 1, max: MANY, lists: true, run: average },
  COUNT: { args: '[Column]', hint: 'How many numbers', min: 1, max: MANY, lists: true, seesErrors: true,
    run: (args) => args.flatMap(list).filter((v) => typeof v === 'number' || (v !== null && isDay(v))).length },
  COUNTA: { args: '[Column]', hint: 'How many cells are not empty', min: 1, max: MANY, lists: true, seesErrors: true,
    run: (args) => args.flatMap(list).filter((v) => v !== null).length },
  COUNTBLANK: { args: '[Column]', hint: 'How many cells are empty', min: 1, max: 1, lists: true, seesErrors: true,
    run: ([v]) => list(v).filter((x) => x === null || x === '').length },
  MIN: { args: '[Column]', hint: 'The smallest', min: 1, max: MANY, lists: true, run: overNumbers((n) => largest(n, -1), true) },
  MAX: { args: '[Column]', hint: 'The largest', min: 1, max: MANY, lists: true, run: overNumbers((n) => largest(n, 1), true) },
  MEDIAN: { args: '[Column]', hint: 'The middle value', min: 1, max: MANY, lists: true,
    run: overNumbers((n) => {
      if (n.length === 0) return fail('#NUM!')
      const sorted = [...n].sort((a, b) => a - b)
      const middle = sorted.length >> 1
      return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
    }) },
  PRODUCT: { args: '[Column]', hint: 'Multiplies numbers', min: 1, max: MANY, lists: true,
    run: overNumbers((n) => finite(n.reduce((a, b) => a * b, 1))) },
  SUMIF: { args: '[Column], criteria, [Sum column]', hint: 'Adds the rows that match', min: 2, max: 3, lists: [0, 2],
    run: ([where, want, values]) => total([pick(values ?? where, matchingRows([where, want]))]) },
  AVERAGEIF: { args: '[Column], criteria, [Average column]', hint: 'The mean of the rows that match', min: 2, max: 3, lists: [0, 2],
    run: ([where, want, values]) => average([pick(values ?? where, matchingRows([where, want]))]) },
  COUNTIF: { args: '[Column], criteria', hint: 'How many rows match', min: 2, max: 2, lists: [0], seesErrors: true,
    run: (args) => matchingRows(args).length },
  SUMIFS: { args: '[Sum column], [Column], criteria, …', hint: 'Adds the rows that match every one', min: 3, max: MANY,
    lists: (i) => i === 0 || i % 2 === 1, run: ([values, ...pairs]) => total([pick(values, matchingRows(pairs))]) },
  COUNTIFS: { args: '[Column], criteria, …', hint: 'How many rows match every one', min: 2, max: MANY,
    lists: (i) => i % 2 === 0, seesErrors: true, run: (args) => matchingRows(args).length },
  XLOOKUP: { args: 'value, [Look in], [Return], if missing', hint: 'Finds a row and reads a column', min: 3, max: 4, lists: [1, 2],
    run: ([want, where, values, missing]) => {
      const key = one(want)
      const at = list(where).findIndex((v) => v !== null && !isFailure(v) && compare(v, key) === 0)
      return at >= 0 ? (list(values)[at] ?? null) : missing === undefined ? fail('#N/A') : one(missing)
    } },
  ROUND: { args: 'number, digits', hint: 'Rounds', min: 1, max: 2, run: numeric((n, d = 0) => roundTo(n, d, Math.round)) },
  ROUNDUP: { args: 'number, digits', hint: 'Rounds away from zero', min: 1, max: 2, run: numeric((n, d = 0) => roundTo(n, d, Math.ceil)) },
  ROUNDDOWN: { args: 'number, digits', hint: 'Rounds toward zero', min: 1, max: 2, run: numeric((n, d = 0) => roundTo(n, d, Math.floor)) },
  INT: { args: 'number', hint: 'Rounds down to a whole number', min: 1, max: 1, run: numeric(Math.floor) },
  ABS: { args: 'number', hint: 'Without its sign', min: 1, max: 1, run: numeric(Math.abs) },
  MOD: { args: 'number, divisor', hint: 'What is left after dividing', min: 2, max: 2,
    run: numeric((n, d) => (d === 0 ? fail('#DIV/0!') : finite(n - d * Math.floor(n / d)))) },
  POWER: { args: 'number, power', hint: 'Raises to a power', min: 2, max: 2, run: ([a, b]) => binary('^', one(a), one(b)) },
  SQRT: { args: 'number', hint: 'Square root', min: 1, max: 1, run: numeric((n) => finite(Math.sqrt(n))) },
  IF: { args: 'test, then, else', hint: 'One value or another', min: 2, max: 3, seesErrors: true, run: () => null },
  IFS: { args: 'test, value, …', hint: 'The value of the first test that holds', min: 2, max: MANY, seesErrors: true, run: () => null },
  IFERROR: { args: 'value, if error', hint: 'A stand-in for an error', min: 2, max: 2, seesErrors: true, run: () => null },
  AND: { args: 'test, …', hint: 'Every test holds', min: 1, max: MANY, lists: true, run: (args) => logical(args, true) },
  OR: { args: 'test, …', hint: 'Any test holds', min: 1, max: MANY, lists: true, run: (args) => logical(args, false) },
  NOT: { args: 'test', hint: 'The opposite', min: 1, max: 1,
    run: ([v]) => {
      const truth = toBoolean(one(v))
      return typeof truth === 'boolean' ? !truth : truth
    } },
  ISBLANK: { args: 'value', hint: 'The cell is empty', min: 1, max: 1, seesErrors: true, run: ([v]) => one(v) === null },
  ISNUMBER: { args: 'value', hint: 'The cell holds a number', min: 1, max: 1, seesErrors: true, 
    run: ([v]) => {
      const value = one(v)
      return typeof value === 'number' || (value !== null && isDay(value))
    } },
  CONCAT: { args: 'text, …', hint: 'Joins text', min: 1, max: MANY, lists: true, run: (args) => joined(args.flatMap(list).map(toText), '') },
  TEXTJOIN: { args: 'separator, skip empty, [Column]', hint: 'Joins text with a separator', min: 3, max: MANY,
    lists: (i) => i >= 2,
    run: ([separator, skip, ...rest]) => {
      const texts = rest.flatMap(list).map(toText)
      return joined(toBoolean(one(skip)) === false ? texts : texts.filter((t) => t !== ''), toText(one(separator)))
    } },
  LEN: { args: 'text', hint: 'How many characters', min: 1, max: 1, run: ([v]) => [...toText(one(v))].length },
  LEFT: { args: 'text, count', hint: 'The first characters', min: 1, max: 2, run: ([v, n]) => slice(v, n, (c, k) => c.slice(0, k)) },
  RIGHT: { args: 'text, count', hint: 'The last characters', min: 1, max: 2, run: ([v, n]) => slice(v, n, (c, k) => (k ? c.slice(-k) : [])) },
  MID: { args: 'text, start, count', hint: 'Characters from the middle', min: 3, max: 3,
    run: ([v, start, n]) => {
      const from = toNumber(one(start))
      if (typeof from !== 'number') return from
      return from < 1 ? fail('#VALUE!') : slice(v, n, (c, k) => c.slice(Math.trunc(from) - 1, Math.trunc(from) - 1 + k))
    } },
  UPPER: { args: 'text', hint: 'In capitals', min: 1, max: 1, run: ([v]) => toText(one(v)).toUpperCase() },
  LOWER: { args: 'text', hint: 'In small letters', min: 1, max: 1, run: ([v]) => toText(one(v)).toLowerCase() },
  TRIM: { args: 'text', hint: 'Without extra spaces', min: 1, max: 1, run: ([v]) => toText(one(v)).trim().replace(/ +/g, ' ') },
  SUBSTITUTE: { args: 'text, old, new', hint: 'Swaps text for other text', min: 3, max: 3,
    run: ([v, old, next]) => {
      const from = toText(one(old))
      const text = toText(one(v))
      return from === '' ? text : joined(text.split(from), toText(one(next)))
    } },
  TODAY: { args: '', hint: "Today's date", min: 0, max: 0, run: (_args, { today }) => ({ day: today }) },
  DATE: { args: 'year, month, day', hint: 'A date', min: 3, max: 3,
    // As in a spreadsheet, DATE(26, …) is 1926: no cell holds the year 26.
    run: numeric((y, m, d) =>
      dayFromParts(Math.trunc(y) + (y >= 0 && y < 1900 ? 1900 : 0), Math.trunc(m), Math.trunc(d))) },
  YEAR: { args: 'date', hint: 'The year of a date', min: 1, max: 1, run: dayPart((d) => d.getUTCFullYear()) },
  MONTH: { args: 'date', hint: 'The month, 1 to 12', min: 1, max: 1, run: dayPart((d) => d.getUTCMonth() + 1) },
  DAY: { args: 'date', hint: 'The day of the month', min: 1, max: 1, run: dayPart((d) => d.getUTCDate()) },
  WEEKDAY: { args: 'date', hint: 'The day of the week, Sunday is 1', min: 1, max: 1, run: dayPart((d) => d.getUTCDay() + 1) },
  DAYS: { args: 'end, start', hint: 'Days between two dates', min: 2, max: 2, run: numeric((end, start) => finite(end - start)) },
  EDATE: { args: 'date, months', hint: 'The same day some months on', min: 2, max: 2, run: numeric((n, m) => addMonths(n, m, false)) },
  EOMONTH: { args: 'date, months', hint: 'The last day of a month', min: 2, max: 2, run: numeric((n, m) => addMonths(n, m, true)) }
}

function logical(args: Value[], every: boolean): Scalar {
  const truths: boolean[] = []
  for (const arg of args) {
    for (const v of list(arg)) {
      if (Array.isArray(arg) && (v === null || typeof v === 'string')) continue
      const truth = toBoolean(v)
      if (typeof truth !== 'boolean') return truth
      truths.push(truth)
    }
  }
  return every ? truths.every(Boolean) : truths.some(Boolean)
}
function slice(v: Value, n: Value | undefined, take: (chars: string[], count: number) => string[]): Scalar {
  const count = n === undefined ? 1 : toNumber(one(n))
  if (typeof count !== 'number') return count
  return count < 0 ? fail('#VALUE!') : take([...toText(one(v))], Math.trunc(count)).join('')
}

function lookupFunction(name: string): FunctionSpec | undefined {
  return Object.prototype.hasOwnProperty.call(FUNCTIONS, name) ? FUNCTIONS[name] : undefined
}

/** Every function, for the list that opens while a formula is typed. */
export const FORMULA_FUNCTIONS: Array<{ name: string; args: string; hint: string }> = Object.entries(FUNCTIONS)
  .map(([name, { args, hint }]) => ({ name, args, hint }))
  .sort((a, b) => a.name.localeCompare(b.name))

/** Whether argument `index` of a function reads a whole column. */
export function formulaListArgument(name: string, index: number): boolean {
  const fn = lookupFunction(name.toUpperCase())
  return !!fn && takesList(fn, index)
}

const takesList = (fn: FunctionSpec, index: number): boolean =>
  typeof fn.lists === 'function' ? fn.lists(index) : fn.lists === true || (fn.lists?.includes(index) ?? false)

// ---------------------------------------------------------------------------
// Working a database out
// ---------------------------------------------------------------------------

/**
 * What one working-out shares across the databases it reaches: one Calculation
 * per database, so a cell is worked out once however many totals read it, and
 * one nesting limit and one circle, which may run through several databases.
 */
class Session {
  nesting = 0
  circular = false
  private readonly calculations = new Map<string, Calculation>()

  constructor(readonly context: RunContext, private readonly links?: LinkedDatabases) {}

  start(doc: DatabaseDoc): Calculation {
    const calculation = new Calculation(doc, this)
    // Rows alone (the writers) come without a path, and reach nothing.
    if (doc.path) this.calculations.set(doc.path, calculation)
    return calculation
  }

  /** The linked database; 'missing' when the vault has none; undefined when it
   *  cannot be read here. */
  open(csvPath: string): Calculation | 'missing' | undefined {
    const known = this.calculations.get(csvPath)
    if (known) return known
    const doc = this.links?.(csvPath)
    return doc === undefined || doc === 'missing' ? doc : this.start(doc)
  }
}

/** A chain of linked totals too long to follow in one go: each row of a ledger that
 *  links to the row before it. The cell it stopped at is worked out first. */
class TooDeep extends Error {
  constructor(readonly at: Calculation, readonly field: DbField, readonly row: number) {
    super()
  }
}

class Calculation {
  private readonly linked = new Map<string, string[][]>()
  private readonly fields = new Map<string, DbField>()
  private readonly done = new Map<string, Scalar[]>()
  private readonly running = new Set<string>()
  private readonly collecting = new Set<string>()
  private readonly columns = new Map<string, Scalar[]>()
  private readonly parsed = new Map<string, Node | null>()
  private readonly constants = new Map<Node, Value>()
  private readonly fixed = new Map<Node, boolean>()
  private readonly answers = new Map<string, Scalar>()
  private readonly columnIds = new WeakMap<Scalar[], number>()
  private nextColumnId = 0

  constructor(private readonly doc: DatabaseDoc, private readonly session: Session) {
    for (const field of doc.fields) this.fields.set(field.id, field)
  }

  /** `cell`, however long the chain it ends. */
  result(field: DbField, row: number): Scalar {
    const waiting: TooDeep[] = [new TooDeep(this, field, row)]
    for (;;) {
      const next = waiting[waiting.length - 1]
      try {
        const value = next.at.cell(next.field, next.row)
        waiting.pop()
        if (waiting.length === 0) return value
      } catch (stop) {
        if (!(stop instanceof TooDeep)) throw stop
        if (waiting.some((w) => w.at === stop.at && w.field === stop.field && w.row === stop.row)) {
          stop.at.settle(stop.field, stop.row, this.circle())
        } else waiting.push(stop)
      }
    }
  }

  private settle(field: DbField, row: number, value: Scalar): Scalar {
    let column = this.done.get(field.id)
    if (!column) this.done.set(field.id, (column = []))
    return (column[row] = value)
  }

  cell(field: DbField, row: number): Scalar {
    const { id: rowId, cells } = this.doc.rows[row]
    const formula = takesFormulas(this.doc, field) ? cellFormula(field, rowId) : null
    if (formula === null && field.type !== 'rollup') return readCell(field, cells[field.id] ?? '')
    const column = this.done.get(field.id)
    if (column && row in column) return column[row]
    const key = `${row}|${field.id}`
    if (this.running.has(key)) return this.circle()
    if (formula === null && this.session.nesting >= MAX_TOTAL_NESTING) throw new TooDeep(this, field, row)
    this.running.add(key)
    try {
      if (formula === null) return this.settle(field, row, this.linkedTotal(field, row))
      const node = this.parse(formula)
      return this.settle(field, row, node ? one(this.evaluate(node, row, false)) : fail('#ERROR!'))
    } finally {
      this.running.delete(key)
    }
  }

  /** The rows a `relation` cell names, read once for all the totals over it. */
  private linksOf(relation: DbField, row: number): string[] {
    let rows = this.linked.get(relation.id)
    if (!rows) this.linked.set(relation.id, (rows = []))
    return (rows[row] ??= splitRecordLinks(this.doc.rows[row].cells[relation.id] ?? ''))
  }

  /** A `rollup` cell: one total over the rows this row links to. */
  private linkedTotal(field: DbField, row: number): Scalar {
    const { cells } = this.doc.rows[row]
    const rollup = rollupOf(field)
    const relation = rollup ? this.fields.get(rollup.relation) : undefined
    const csvPath = relation ? linkedCsvPath(relation) : null
    if (!rollup || !relation || !csvPath) return fail('#REF!')
    const target = this.session.open(csvPath)
    // Out of reach is not gone: the last result stands until it can be read.
    if (target === undefined) return readCell(field, cells[field.id] ?? '')
    if (target === 'missing') return fail('#REF!')
    this.session.nesting++
    try {
      return target.totalRows(rollup.total, rollup.field, this.linksOf(relation, row))
    } finally {
      this.session.nesting--
    }
  }

  /** A cell as its column holds it: a date column shows a formula's 20798 as a
   *  day, and its latest is a day too. */
  private held(field: DbField, row: number): Scalar {
    const value = this.cell(field, row)
    if (isFailure(value) || field.type === 'rollup' || cellFormula(field, this.doc.rows[row].id) === null) return value
    return readCell(field, writeCell(field, value))
  }

  private totalRows(total: DbTotal, fieldId: string | undefined, ids: string[]): Scalar {
    const index = rowsById(this.doc.rows)
    const rows = [...new Set(ids)].flatMap((id) => index.get(id) ?? [])
    if (total === 'count') return rows.length
    const field = fieldId === undefined ? undefined : this.fields.get(fieldId)
    if (!field) return fail('#REF!')
    const values = rows.map((row) => this.held(field, row))
    const numbers = numbersIn([values])
    if (!Array.isArray(numbers)) return numbers
    const added = total === 'sum' || total === 'average' ? numbers.reduce(addNumbers, 0) : 0
    if (total === 'sum') return finite(added)
    if (numbers.length === 0) return null
    if (total === 'average') return finite(added / numbers.length)
    const result = largest(numbers, total === 'max' ? 1 : -1)
    return onlyDays([values]) ? { day: result } : result
  }

  private parse(formula: string): Node | null {
    let node = this.parsed.get(formula)
    if (node === undefined) {
      try {
        node = parse(formula)
      } catch {
        node = null
      }
      this.parsed.set(formula, node)
    }
    return node
  }

  private column(field: DbField): Scalar[] {
    let values = this.columns.get(field.id)
    if (!values) {
      // Reading a column needs one of its own cells, which needs the column.
      // Stopping here also keeps a column of `=SUM([itself])` from going one
      // call deeper for every row.
      if (this.collecting.has(field.id)) return [this.circle()]
      this.collecting.add(field.id)
      try {
        values = this.doc.rows.map((_, row) => this.cell(field, row))
      } finally {
        this.collecting.delete(field.id)
      }
      this.columns.set(field.id, values)
    }
    return values
  }

  private circle(): Failure {
    this.session.circular = true
    return fail('#CIRC!')
  }

  /** Whether a part of a formula comes out the same on every row, so a
   *  column of `[@Cost]/SUM([Cost])` adds the column up once, not per row. */
  private isFixed(node: Node, asList: boolean): boolean {
    const known = this.fixed.get(node)
    if (known !== undefined) return known
    let result: boolean
    if (node.kind === 'value') result = true
    else if (node.kind === 'ref') result = asList && !node.thisRow
    else if (node.kind === 'unary') result = this.isFixed(node.arg, asList)
    else if (node.kind === 'binary') result = this.isFixed(node.left, asList) && this.isFixed(node.right, asList)
    else {
      const fn = lookupFunction(node.name)
      result = !!fn && node.args.every((arg, i) => this.isFixed(arg, takesList(fn, i)))
    }
    this.fixed.set(node, result)
    return result
  }

  private evaluate(node: Node, row: number, asList: boolean): Value {
    if (node.kind === 'value') return node.value
    if (this.session.nesting >= MAX_NESTING) return fail('#ERROR!')
    this.session.nesting++
    try {
      return this.answer(node, row, asList)
    } finally {
      this.session.nesting--
    }
  }

  private answer(node: Exclude<Node, { kind: 'value' }>, row: number, asList: boolean): Value {
    if (node.kind === 'ref') {
      const field = node.id !== undefined ? this.fields.get(node.id) : fieldByName(this.doc.fields, node.name!)
      if (!field) return fail(node.id !== undefined || node.name === '#REF!' ? '#REF!' : '#NAME?')
      return asList && !node.thisRow ? this.column(field) : this.cell(field, row)
    }
    if (!this.isFixed(node, asList)) return this.compute(node, row, asList)
    let value = this.constants.get(node)
    if (value === undefined) {
      value = this.compute(node, row, asList)
      // A result cut short by the circle being walked is this walk's alone.
      if (!list(value).some((v) => isFailure(v) && v.error === '#CIRC!')) this.constants.set(node, value)
    }
    return value
  }

  private compute(node: Exclude<Node, { kind: 'value' } | Ref>, row: number, asList: boolean): Value {
    if (node.kind === 'unary') {
      const work = (v: Scalar): Scalar => {
        const n = toNumber(v)
        return typeof n !== 'number' ? n : node.op === '-' ? -n : node.op === '%' ? n / 100 : v
      }
      const arg = this.evaluate(node.arg, row, asList)
      return Array.isArray(arg) ? arg.map(work) : work(arg)
    }
    if (node.kind === 'binary') {
      const left = this.evaluate(node.left, row, asList)
      const right = this.evaluate(node.right, row, asList)
      if (!Array.isArray(left) && !Array.isArray(right)) return binary(node.op, left, right)
      const length = Math.max(Array.isArray(left) ? left.length : 0, Array.isArray(right) ? right.length : 0)
      const out = new Array<Scalar>(length)
      for (let i = 0; i < length; i++) {
        // A column cut short by a circle is one error long.
        const l = Array.isArray(left) ? (left[i] ?? null) : left
        const r = Array.isArray(right) ? (right[i] ?? null) : right
        out[i] = node.op === '*' && typeof l === 'number' && typeof r === 'number' ? finite(l * r) : binary(node.op, l, r)
      }
      return out
    }
    return this.call(node.name, node.args, row)
  }

  private call(name: string, args: Node[], row: number): Scalar {
    const fn = lookupFunction(name)
    if (!fn) return fail('#NAME?')
    if (args.length < fn.min || args.length > fn.max) return fail('#ERROR!')
    const value = (i: number): Scalar => one(this.evaluate(args[i], row, false))
    // These work out only the branch they need: the other may be the very
    // division by zero the test guards against.
    if (name === 'IF' || name === 'IFS') {
      for (let i = 0; i + 1 < args.length; i += 2) {
        const truth = toBoolean(value(i))
        if (typeof truth !== 'boolean') return truth
        if (truth) return value(i + 1)
        if (name === 'IF') return args.length > 2 ? value(2) : false
      }
      return fail('#N/A')
    }
    if (name === 'IFERROR') {
      const first = value(0)
      return isFailure(first) ? value(1) : first
    }
    const values = args.map((arg, i) => this.evaluate(arg, row, takesList(fn, i)))
    if (!fn.seesErrors) {
      for (const v of values) if (!Array.isArray(v) && isFailure(v)) return v
    }
    // A COUNT sees past errors in a column, but not past its own circle.
    if (this.session.circular && values.some((v) => list(v).some((x) => isFailure(x) && x.error === '#CIRC!'))) {
      return fail('#CIRC!')
    }
    if (!BY_CRITERIA.has(name)) return fn.run(values, this.session.context)
    // Rows of one category ask the same thing: the answer is worked out once.
    const key = `${name}|${values.map((v) => this.answerKey(v)).join('|')}`
    let answer = this.answers.get(key)
    if (answer === undefined) this.answers.set(key, (answer = fn.run(values, this.session.context)))
    return answer
  }

  private answerKey(v: Value): string {
    if (!Array.isArray(v)) return JSON.stringify(v)
    let id = this.columnIds.get(v)
    if (id === undefined) this.columnIds.set(v, (id = this.nextColumnId++))
    return `#${id}`
  }
}

function localDay(now: Date): number {
  return Math.round(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY_MS)
}

/**
 * Work out every formula and put the results in the cells. The same doc comes
 * back when nothing changed, and always when the database has no formulas, so a
 * caller can tell by identity and a plain database costs nothing.
 *
 * Totals over linked records need those databases, which `links` hands over.
 * Without it (the writers, which see one file) they stay as given, and the
 * formulas that read them use that.
 */
export function recalcDatabase(
  doc: DatabaseDoc,
  now: Date = new Date(),
  links?: LinkedDatabases
): DatabaseDoc {
  const fields = doc.fields.filter(
    (field) =>
      (links !== undefined && field.type === 'rollup' && field.id !== doc.idFieldId) ||
      (takesFormulas(doc, field) &&
        (asFormula(field.formula) !== null || Object.keys(field.cellFormulas ?? {}).length > 0))
  )
  if (fields.length === 0) return doc
  const calculation = new Session({ today: localDay(now) }, links).start(doc)
  let changed = false
  const rows = doc.rows.map((row, index): DbRow => {
    let cells = row.cells
    for (const field of fields) {
      if (field.type !== 'rollup' && cellFormula(field, row.id) === null) continue
      const text = writeCell(field, calculation.result(field, index))
      if ((cells[field.id] ?? '') === text) continue
      if (cells === row.cells) cells = { ...cells }
      cells[field.id] = text
    }
    if (cells === row.cells) return row
    changed = true
    return { ...row, cells }
  })
  return changed ? { ...doc, rows } : doc
}

/** Whether a change leaves every formula with the answer it already had: the
 *  same rows, and columns that differ in looks at most. Bold must not make a
 *  long table work itself out again. */
export function sameFormulaInputs(before: DatabaseDoc | undefined, after: DatabaseDoc): boolean {
  if (!before || before.rows !== after.rows || before.idFieldId !== after.idFieldId) return false
  if (before.fields === after.fields) return true
  return (
    before.fields.length === after.fields.length &&
    before.fields.every((field, i) => {
      const next = after.fields[i]
      return (
        field === next ||
        (field.id === next.id && field.name === next.name && field.type === next.type &&
          field.formula === next.formula && field.cellFormulas === next.cellFormulas &&
          field.relation === next.relation && field.rollup === next.rollup)
      )
    })
  )
}

/** Rows with their formulas worked out against a schema, for the writers. */
export function recalcRows(
  sidecar: Pick<DatabaseDoc, 'fields' | 'idFieldId'>,
  rows: DbRow[],
  now?: Date
): DbRow[] {
  return recalcDatabase({ ...sidecar, rows } as DatabaseDoc, now).rows
}

// ---------------------------------------------------------------------------
// Changing formulas
// ---------------------------------------------------------------------------

function withField(doc: DatabaseDoc, fieldId: string, change: (field: DbField) => DbField): DatabaseDoc {
  return { ...doc, fields: doc.fields.map((field) => (field.id === fieldId ? change(field) : field)) }
}

function withCellFormulas(doc: DatabaseDoc, field: DbField, entries: Record<string, string | null>): DbField {
  const live = new Set(doc.rows.map((row) => row.id))
  const kept = Object.fromEntries(Object.entries(entries).filter(([rowId]) => live.has(rowId)))
  const { cellFormulas: _old, ...rest } = field
  return Object.keys(kept).length > 0 ? { ...rest, cellFormulas: kept } : rest
}

/** Give one cell a formula of its own, or with null make it a plain cell. A
 *  cell given its column's formula goes back to following the column. */
export function setCellFormula(
  doc: DatabaseDoc,
  rowId: string,
  fieldId: string,
  stored: string | null
): DatabaseDoc {
  return withField(doc, fieldId, (field) => {
    const { [rowId]: _own, ...entries } = field.cellFormulas ?? {}
    if ((stored ?? undefined) !== field.formula) entries[rowId] = stored
    return withCellFormulas(doc, field, entries)
  })
}

/** Give a whole column a formula, its cells' own included. With null the
 *  formula goes and its results stay behind as plain values. */
export function setColumnFormula(doc: DatabaseDoc, fieldId: string, stored: string | null): DatabaseDoc {
  return withField(doc, fieldId, (field) => {
    const { formula: _formula, cellFormulas: _cells, ...rest } = field
    return stored ? { ...rest, formula: stored } : rest
  })
}

/**
 * Enter a typed formula in a cell, the way an Excel table takes one. Where the
 * cell follows its column's formula, the column's is what gets edited. One that
 * reads its own row fills the column when every other cell there is empty: it
 * was written for each row, and nothing is typed over. Any other formula is
 * that cell's alone.
 */
export function enterFormula(
  doc: DatabaseDoc,
  rowId: string,
  fieldId: string,
  typed: string
): DatabaseDoc {
  const field = doc.fields.find((f) => f.id === fieldId)
  if (!field || !takesFormulas(doc, field)) return doc
  const stored = storeFormula(typed, doc.fields)
  if (asFormula(field.formula) && ownEntry(field.cellFormulas, rowId) === undefined) {
    return withField(doc, fieldId, (f) => ({ ...f, formula: stored }))
  }
  const othersEmpty = doc.rows.every(
    (row) => row.id === rowId || ((row.cells[fieldId] ?? '').trim() === '' && cellFormula(field, row.id) === null)
  )
  return usesThisRow(stored) && othersEmpty && !asFormula(field.formula)
    ? setColumnFormula(doc, fieldId, stored)
    : setCellFormula(doc, rowId, fieldId, stored)
}
