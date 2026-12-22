import { describe, expect, it } from 'vitest'
import type { DbField } from '@shared/databases'
import { applyFormulaSuggestion, formulaCompletionAt } from './database-formula-complete'

const fields: DbField[] = [
  { id: 'b', name: 'Budget', type: 'number' },
  { id: 'a', name: 'Actual', type: 'number' },
  { id: 'c', name: 'Cost [EUR]', type: 'number' }
]

/** Complete at `|` with the first suggestion, and mark the caret again. */
function complete(marked: string, index = 0): string | null {
  const caret = marked.indexOf('|')
  const text = marked.replace('|', '')
  const found = formulaCompletionAt(text, caret, fields)
  if (!found) return null
  const next = applyFormulaSuggestion(text, caret, found, found.items[index])
  return `${next.text.slice(0, next.caret)}|${next.text.slice(next.caret)}`
}

describe('formulaCompletionAt', () => {
  it("offers this row's cell outside a function that reads a column", () => {
    expect(complete('=bud|')).toBe('=[@Budget]|')
    expect(complete('=[@Budget]-act|')).toBe('=[@Budget]-[@Actual]|')
  })
  it('offers the whole column inside one that does', () => {
    expect(complete('=SUM(bud|')).toBe('=SUM([Budget]|')
    expect(complete('=SUM([|')).toBe('=SUM([Budget]|')
  })
  it('keeps to this row once @ is typed', () => {
    expect(complete('=SUM([@act|')).toBe('=SUM([@Actual]|')
  })
  it('offers nothing inside curly quotes, and columns again after them', () => {
    expect(complete('=”bud|')).toBe(null)
    expect(complete('=”x”&bud|')).toBe('=”x”&[@Budget]|')
  })
  it('completes a function and opens its bracket', () => {
    expect(complete('=su|')).toBe('=SUM(|')
  })
  it('replaces a whole reference when the caret is inside it', () => {
    expect(complete('=[@act|xyz]*2')).toBe('=[@Actual]|*2')
  })
  it('escapes a name that holds brackets', () => {
    expect(complete('=cost|')).toBe("=[@Cost '[EUR']]|")
  })
  it('offers hidden columns, such as the row id, last', () => {
    const id: DbField = { id: 'id', name: 'id', type: 'text', hidden: true }
    expect(formulaCompletionAt('=[', 2, [id, ...fields])?.items.map((i) => i.label)).toEqual(['Budget', 'Actual', 'Cost [EUR]', 'id'])
  })
  it('offers nothing in quotes, in plain text or past a finished reference', () => {
    expect(complete('="bud|')).toBeNull()
    expect(complete('bud|')).toBeNull()
    expect(complete('=[@Budget]|')).toBeNull()
    expect(complete('=|')).toBeNull()
    expect(complete('=zzz|')).toBeNull()
  })
})
