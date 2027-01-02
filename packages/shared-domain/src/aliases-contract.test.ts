import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { DatabaseDoc, DbRow } from './databases'
import { composePageBody } from './database-records'
import { noteCellLinks } from './database-transforms'
import { frontmatterAliases } from './frontmatter'

// The self-hosted server and zn read aliases and write record pages from their
// own Go copies of these rules, and answer to this same file.
const contract: {
  read: Array<{ name: string; body: string; aliases: string[] }>
  page: Array<{ name: string; field: string; cell: string; line: string }>
  links: Array<{ name: string; cell: string; links: Array<{ target: string; label: string | null }> }>
} = JSON.parse(
  readFileSync(new URL('../../bridge-contract/fixtures/aliases.cases.json', import.meta.url), 'utf8')
)

describe('the aliases contract (#1219)', () => {
  it.each(contract.read)('reads: $name', ({ body, aliases }) => {
    expect(frontmatterAliases(body)).toEqual(aliases)
  })
  it.each(contract.page)('writes a record page: $name', ({ field, cell, line }) => {
    const doc = {
      idFieldId: 'id',
      fields: [
        { id: 'id', name: 'id', type: 'text' },
        { id: 'title', name: 'Name', type: 'text' },
        { id: 'field', name: field, type: 'text' }
      ]
    } as unknown as DatabaseDoc
    const row: DbRow = { id: 'r1', cells: { id: 'r1', title: 'Sam', field: cell } }
    expect(composePageBody(doc, row, 'Body\n')).toBe(`---\n${line}\n---\nBody\n`)
  })
  it.each(contract.links)('reads a note cell: $name', ({ cell, links }) => {
    expect(noteCellLinks(cell)).toEqual(links)
  })
})
