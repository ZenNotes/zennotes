import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { DatabaseDoc } from './databases'
import {
  FORMULA_FUNCTIONS,
  formulaProblem,
  recalcDatabase,
  showFormula,
  storeFormula
} from './database-formulas'
import { setCell } from './database-records'

// The terminal app, its command line and its MCP server work formulas out from
// their own Go copy of these rules, and answer to this same file.
// Rows differ by section, and some fields hold nonsense on purpose, so the
// cases stay untyped.
const contract: { today: string; table: any } & Record<string, any[]> = JSON.parse(
  readFileSync(new URL('../../bridge-contract/fixtures/database-formulas.cases.json', import.meta.url), 'utf8')
)
const [year, month, day] = contract.today.split('-').map(Number)
const NOON = new Date(year, month - 1, day, 12)

const database = (idFieldId: string, fields: unknown[], rows: unknown[]): DatabaseDoc =>
  ({ path: 'T.base/data.csv', title: 'T', idFieldId, fields, views: [], activeViewId: '', rows }) as unknown as DatabaseDoc
const cellsOf = (doc: DatabaseDoc): unknown[] => recalcDatabase(doc, NOON).rows.map((row) => row.cells)

describe('the database formulas contract', () => {
  it.each(contract.formulas)('$formula in a $type cell of $row is $result', ({ formula, row, type, result }) => {
    const { idFieldId, fields, rows } = contract.table
    const out = { id: 'out', name: 'Result', type, cellFormulas: { [row]: formula } }
    const doc = database(idFieldId, [...fields, out],
      rows.map((r: any) => ({ ...r, cells: { ...r.cells, out: 'typed' } })))
    expect(recalcDatabase(doc, NOON).rows.find((r) => r.id === row)?.cells.out).toBe(result)
  })
  it.each(contract.databases)('works out $name', ({ idFieldId, fields, rows, results }) => {
    expect(cellsOf(database(idFieldId, fields, rows))).toEqual(results)
  })
  it.each(contract.shown)('shows $stored as $shown', ({ stored, shown }) => {
    expect(showFormula(stored, contract.table.fields)).toBe(shown)
  })
  it.each(contract.entered)('takes $typed as it is typed', ({ typed, stored, problem }) => {
    const { fields } = contract.table
    expect(storeFormula(typed, fields)).toBe(stored)
    expect(formulaProblem(stored, fields)).toBe(problem)
  })
  it.each(contract.typedOver)('takes a value typed $name', ({ field, row, after, cells }) => {
    const rows = ['r1', 'r2'].map((id) => ({ id, cells: { id, x: 'old' } }))
    const next = setCell(database('id', [{ id: 'id', name: 'id', type: 'text' }, field], rows), row, field.id, '9')
    expect(next.fields[1]).toEqual(after)
    expect(recalcDatabase(next, NOON).rows.map((r) => r.cells.x)).toEqual(cells)
  })
  it('has a case for every function', () => {
    const called = contract.formulas.map(({ formula }) => formula).join('\n')
    expect(FORMULA_FUNCTIONS.filter(({ name }) => !called.includes(`${name}(`))).toEqual([])
  })
})
