/**
 * What to offer while a formula is typed: columns after `[` (or once a word
 * starts like one), and functions. Pure; DatabaseCellInput draws the list.
 */
import type { DbField } from '@shared/databases'
import { fieldReference, formulaListArgument, FORMULA_FUNCTIONS, straightenQuotes } from '@shared/database-formulas'

export interface FormulaSuggestion {
  key: string
  label: string
  detail: string
  insert: string
}

export interface FormulaCompletion {
  /** Where the text being completed starts; it ends at the caret. */
  from: number
  items: FormulaSuggestion[]
}

const LIMIT = 8

/** Walk to the caret keeping track of quotes, brackets and calls. */
function contextAt(text: string): { quoted: boolean; bracket: number; call: string | null; argument: number } {
  let quoted = false
  let bracket = -1
  const calls: Array<{ name: string; argument: number }> = []
  for (let i = 1; i < text.length; i++) {
    const ch = text[i]
    if (quoted) quoted = ch !== '"'
    else if (bracket >= 0) {
      if (ch === "'") i++
      else if (ch === ']') bracket = -1
    } else if (ch === '"') quoted = true
    else if (ch === '[') bracket = i
    else if (ch === '(') calls.push({ name: /([A-Za-z_]+)\s*$/.exec(text.slice(0, i))?.[1] ?? '', argument: 0 })
    else if (ch === ')') calls.pop()
    else if ((ch === ',' || ch === ';') && calls.length) calls[calls.length - 1].argument++
  }
  const call = calls[calls.length - 1]
  return { quoted, bracket, call: call?.name || null, argument: call?.argument ?? 0 }
}

/**
 * The completion at `caret`, or null when there is nothing to offer. A column is
 * offered as this row's cell, or as the whole column where the function being
 * filled in reads one: `=SUM(bud` gives `[Budget]` and `=bud` gives `[@Budget]`.
 */
export function formulaCompletionAt(text: string, caret: number, fields: DbField[]): FormulaCompletion | null {
  if (!text.startsWith('=') || caret < 2) return null
  const before = text.slice(0, caret)
  const { quoted, bracket, call, argument } = contextAt(straightenQuotes(before))
  if (quoted) return null
  const wholeColumn = call !== null && formulaListArgument(call, argument)
  // The row id every database carries is hidden, and first in the file.
  const ordered = [...fields.filter((f) => !f.hidden), ...fields.filter((f) => f.hidden)]
  const columns = (query: string, thisRow: boolean): FormulaSuggestion[] => {
    const q = query.trim().toLowerCase()
    const starts = ordered.filter((f) => f.name.toLowerCase().startsWith(q))
    const holds = ordered.filter((f) => !starts.includes(f) && f.name.toLowerCase().includes(q))
    return [...starts, ...holds].map((field) => ({
      key: `field:${field.id}`,
      label: field.name,
      detail: thisRow ? 'This row' : 'Whole column',
      insert: fieldReference(field, thisRow)
    }))
  }

  if (bracket >= 0) {
    const typed = before.slice(bracket + 1)
    const at = typed.startsWith('@')
    const items = columns(typed.replace(/^@/, '').replace(/^\[/, ''), at || !wholeColumn).slice(0, LIMIT)
    return items.length > 0 ? { from: bracket, items } : null
  }
  const word = /[A-Za-z_][A-Za-z0-9_]*$/.exec(before)?.[0]
  if (!word) return null
  // The shortest first: `su` means SUM far more often than SUBSTITUTE.
  const named = FORMULA_FUNCTIONS.filter((f) => f.name.startsWith(word.toUpperCase()))
  const functions = named.sort((a, b) => a.name.length - b.name.length).map((f) => ({
    key: `fn:${f.name}`,
    label: f.name,
    detail: f.hint,
    insert: f.args ? `${f.name}(` : `${f.name}()`
  }))
  const items = [...functions, ...columns(word, !wholeColumn)].slice(0, LIMIT)
  return items.length > 0 ? { from: caret - word.length, items } : null
}

/** The text and caret after picking a suggestion. The rest of a reference the
 *  caret is inside goes too, so picking another column never leaves half a name. */
export function applyFormulaSuggestion(
  text: string,
  caret: number,
  completion: FormulaCompletion,
  suggestion: FormulaSuggestion
): { text: string; caret: number } {
  let rest = text.slice(caret)
  if (text[completion.from] === '[') rest = rest.replace(/^[^[\]"(),;+*/&=<>^]*\]+/, '')
  const next = completion.from + suggestion.insert.length
  return { text: text.slice(0, completion.from) + suggestion.insert + rest, caret: next }
}
