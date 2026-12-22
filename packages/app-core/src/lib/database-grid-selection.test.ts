import { describe, expect, it } from 'vitest'
import type { DbField, DbRow } from '@shared/databases'
import { blockRect, inRect, selectionTarget, targetCells, type GridBlock } from './database-grid-selection'

const columns: DbField[] = ['a', 'b', 'c'].map((id) => ({ id, name: id, type: 'text' }))
const rows: DbRow[] = [1, 2, 3, 4].map((n) => ({ id: `r${n}`, cells: { a: `a${n}`, b: `b${n}`, c: `c${n}` } }))
const none = new Set<string>()
const block = (row: number, col: number, mode: GridBlock['mode'] = 'cells'): GridBlock => ({ anchor: { row, col }, mode })

describe('blockRect', () => {
  it('covers the cells between the anchor and the cursor, whichever comes first', () => {
    expect(blockRect({ row: 0, col: 0 }, block(2, 1), 4, 3)).toEqual({ top: 0, bottom: 2, left: 0, right: 1 })
  })
  it('covers whole rows and whole columns in those modes', () => {
    expect(blockRect({ row: 2, col: 1 }, block(1, 1, 'rows'), 4, 3)).toEqual({ top: 1, bottom: 2, left: 0, right: 2 })
    expect(blockRect({ row: -1, col: 2 }, block(-1, 1, 'columns'), 4, 3)).toEqual({ top: 0, bottom: 3, left: 1, right: 2 })
  })
  it('stays inside a grid that shrank under it', () => {
    expect(blockRect({ row: 1, col: 0 }, block(9, 9), 2, 2)).toEqual({ top: 1, bottom: 1, left: 0, right: 1 })
    expect(blockRect({ row: 0, col: 0 }, block(0, 0), 0, 3)).toBeNull()
  })
  it('knows which cells are in it', () => {
    const rect = blockRect({ row: 1, col: 1 }, block(0, 0), 4, 3)
    expect(inRect(rect, 1, 1)).toBe(true)
    expect(inRect(rect, 2, 1)).toBe(false)
    expect(inRect(null, 0, 0)).toBe(false)
  })
})

describe('selectionTarget', () => {
  const base = { active: { row: 1, col: 1 }, block: null, checkedRows: none, rows, columns }
  it('is the cell at the cursor when nothing else is selected', () => {
    expect(selectionTarget(base)).toEqual({ fieldIds: ['b'], rowIds: ['r2'] })
  })
  it('is the block before the checked rows', () => {
    expect(selectionTarget({ ...base, block: block(0, 0), checkedRows: new Set(['r4']) })).toEqual({
      fieldIds: ['a', 'b'],
      rowIds: ['r1', 'r2']
    })
  })
  it('is every column of the checked rows on screen', () => {
    expect(selectionTarget({ ...base, checkedRows: new Set(['r3', 'gone']) })).toEqual({
      fieldIds: ['a', 'b', 'c'],
      rowIds: ['r3']
    })
  })
  it('is the whole column from its header, so later rows take the format too', () => {
    expect(selectionTarget({ ...base, active: { row: -1, col: 2 } })).toEqual({ fieldIds: ['c'], rowIds: null })
    expect(selectionTarget({ ...base, active: { row: -1, col: 2 }, block: block(-1, 1, 'columns') })).toEqual({
      fieldIds: ['b', 'c'],
      rowIds: null
    })
  })
  it('is empty in an empty table', () => {
    expect(selectionTarget({ ...base, rows: [] })).toEqual({ fieldIds: ['b'], rowIds: [] })
    expect(selectionTarget({ ...base, columns: [] })).toEqual({ fieldIds: [], rowIds: [] })
  })
  it('reads its cells in the order on screen', () => {
    expect(targetCells({ fieldIds: ['a', 'b'], rowIds: ['r2', 'r1'] }, rows)).toEqual(['a1', 'a2', 'b1', 'b2'])
    expect(targetCells({ fieldIds: ['c'], rowIds: null }, rows)).toEqual(['c1', 'c2', 'c3', 'c4'])
  })
})
