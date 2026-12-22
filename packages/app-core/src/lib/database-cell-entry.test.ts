import { describe, expect, it } from 'vitest'
import type { DatabaseDoc, DbField } from '@shared/databases'
import { cellEditText, readCellEntry } from './database-cell-entry'

const field = (id: string, type: DbField['type'], extra: Partial<DbField> = {}): DbField => ({ id, name: id, type, ...extra })
const doc: DatabaseDoc = {
  version: 1,
  path: 'B.base/data.csv',
  title: 'B',
  idFieldId: 'id',
  activeViewId: 'v',
  fields: [
    field('id', 'text', { hidden: true }),
    field('note', 'text'),
    field('n', 'number'),
    field('pct', 'number', { format: { number: 'percent' } }),
    field('day', 'date'),
    field('done', 'checkbox'),
    field('sel', 'select'),
    field('calc', 'number', { formula: '={@n}*2' })
  ],
  views: [{ id: 'v', name: 'Table', type: 'table', filters: [], sorts: [] }],
  rows: [
    { id: 'r1', cells: { id: 'r1', n: '2', calc: '4' } },
    { id: 'r2', cells: { id: 'r2', n: '3', calc: '6' } }
  ]
}
const byId = (id: string): DbField => doc.fields.find((f) => f.id === id)!
const enter = (id: string, typed: string) => readCellEntry(doc, byId(id), 'r1', typed)
const stored = (id: string, typed: string) => {
  const entry = enter(id, typed)
  return entry.kind === 'value' ? entry.value : entry.kind
}

describe('readCellEntry', () => {
  it('takes a formula in the columns that have them and leaves = alone elsewhere', () => {
    const entry = enter('n', ' =[@pct]+1 ')
    expect(entry.kind).toBe('formula')
    if (entry.kind !== 'formula') return
    expect(entry.doc.fields.find((f) => f.id === 'n')?.cellFormulas).toEqual({ r1: '={@pct}+1' })
    expect(stored('sel', '=[@n]')).toBe('=[@n]')
  })
  it("keeps text that starts with = when a ' says so", () => {
    expect(stored('note', "'=not a formula")).toBe('=not a formula')
    expect(stored('note', "'=")).toBe('=')
    expect(cellEditText(doc, byId('note'), 'r1', '=not a formula')).toBe("'=not a formula")
  })
  it('leaves the cell alone when a formula is begun and not finished', () => {
    expect(stored('note', '=')).toBe('none')
    expect(stored('n', ' = ')).toBe('none')
    expect(stored('n', '=SUM(')).toBe('refused')
    expect(stored('n', '=[@nowhere]')).toBe('refused')
    // Nothing typed is lost in an empty cell, or in one with a formula already.
    expect(stored('pct', '=[@nowhere]')).toBe('formula')
    expect(stored('calc', '=[@nowhere]')).toBe('formula')
  })
  it('reads numbers as people write them and refuses what is none', () => {
    expect(stored('n', '$1,234.50')).toBe('1234.5')
    expect(stored('n', '')).toBe('')
    expect(stored('n', 'soon')).toBe('refused')
  })
  it('takes 40 as 40% where cells read as percentages, and opens them so', () => {
    expect(stored('pct', '40')).toBe('0.4')
    expect(stored('pct', '40%')).toBe('0.4')
    expect(stored('pct', '0.4')).toBe('0.4')
    expect(cellEditText(doc, byId('pct'), 'r1', '0.07')).toBe('7%')
  })
  it('checks days and checkboxes', () => {
    expect(stored('day', '2026-12-22')).toBe('2026-12-22')
    expect(stored('day', '2026-13-45')).toBe('refused')
    expect(stored('day', 'tomorrow')).toBe('refused')
    expect(stored('done', 'TRUE')).toBe('true')
    expect(stored('done', '')).toBe('false')
    expect(stored('done', 'maybe')).toBe('refused')
  })
  it('opens a calculated cell with its formula, by column name', () => {
    expect(cellEditText(doc, byId('calc'), 'r1', '4')).toBe('=[@n]*2')
  })
})
