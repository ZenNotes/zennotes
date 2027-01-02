import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { DatabaseDoc } from './databases'
import { recalcDatabase } from './database-formulas'
import { joinRecordLinks, splitRecordLinks, type LinkedDatabases } from './database-relations'

// Any program that writes data.csv has to agree on what a link names and what
// a total over linked rows comes to, or two of them rewrite each other's cells.
// Some fields hold nonsense on purpose, so the cases stay untyped.
const contract: any = JSON.parse(
  readFileSync(new URL('../../bridge-contract/fixtures/database-relations.cases.json', import.meta.url), 'utf8')
)
const NOON = new Date(2026, 11, 22, 12)

describe('the record links contract', () => {
  it.each(contract.cells as any[])('reads the cell "$cell"', ({ cell, ids, stored }) => {
    expect(splitRecordLinks(cell)).toEqual(ids)
    expect(joinRecordLinks(ids)).toBe(stored)
    expect(splitRecordLinks(stored)).toEqual(ids)
  })

  it.each(contract.cases as any[])('works out $name', ({ databases, missing = [], results }) => {
    const docs = Object.fromEntries(
      Object.entries(databases as Record<string, any>).map(([path, given]) => [
        path,
        { path, title: path, views: [], activeViewId: '', ...(given === 'milestones' ? contract.milestones : given) } as DatabaseDoc
      ])
    )
    const links: LinkedDatabases = (path) => (missing.includes(path) ? 'missing' : docs[path])
    for (const [path, rows] of Object.entries(results as Record<string, any[]>)) {
      const worked = recalcDatabase(docs[path], NOON, links)
      expect(worked.rows.map((row, i) => Object.fromEntries(Object.keys(rows[i] ?? {}).map((id) => [id, row.cells[id] ?? ''])))).toEqual(rows)
      // Worked out again, nothing moves.
      expect(recalcDatabase(worked, NOON, links)).toBe(worked)
    }
  })
})
