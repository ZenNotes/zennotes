import { describe, expect, it } from 'vitest'
import { pageAfterDesign, setDesignOptions } from './database-design'
import { dbNormalizeSidecar } from './database-ops'
import type { DatabaseDoc } from './databases'

const doc = {
  path: 'T.base/data.csv',
  title: 'T',
  version: 1,
  idFieldId: 'id',
  fields: [
    { id: 'id', name: 'id', type: 'text' },
    { id: 'name', name: 'Name', type: 'text' },
    { id: 'p', name: 'Price', type: 'number' }
  ],
  views: [],
  activeViewId: '',
  rows: [{ id: 'r1', cells: { id: 'r1', name: 'Lamp', p: '10' } }]
} as unknown as DatabaseDoc

// The Go copy runs the same table in internal/database/design_test.go (ZenNotes/tui).
describe('a record page after a field change', () => {
  const after = (text: string): string | null =>
    pageAfterDesign(doc, ['id', 'Name', 'Cost'], doc.rows[0], text)

  it.each([
    ['no properties', '# Lamp\n', '---\nPrice: 10\n---\n# Lamp\n'],
    ["only the database's", '---\nCost: 9\n---\n# Lamp\n', '---\nPrice: 10\n---\n# Lamp\n'],
    [
      'a list and a comment',
      '---\naliases:\n  - A\n- B\n# note\nCost: 9\nowner: me\n---\n\n# Lamp\n',
      '---\nPrice: 10\naliases:\n  - A\n- B\n# note\nowner: me\n---\n# Lamp\n'
    ],
    ['a longer name', '---\nCosts: 9\n---\nx', '---\nPrice: 10\nCosts: 9\n---\nx'],
    ['Windows line ends', '---\r\nowner: me\r\nCost: 9\r\n---\r\nx', '---\nPrice: 10\nowner: me\n---\nx']
  ])('keeps what a person added: %s', (_, text, want) => {
    expect(after(text)).toBe(want)
  })

  it('is left alone when a new field would take a property of its own', () => {
    expect(after('---\nPrice: mine\n---\nx')).toBeNull()
  })
})

describe('the schema', () => {
  it('keeps the keys it does not know', () => {
    const raw = { ...doc, views: undefined, fromTheFuture: { a: 1 } }
    expect(dbNormalizeSidecar(raw)).toMatchObject({ fromTheFuture: { a: 1 } })
  })

  it('drops the filters of an option that goes, and no others', () => {
    const shaped = {
      ...doc,
      fields: [...doc.fields, { id: 's', name: 'S', type: 'select', options: [{ id: 'a', value: 'A', color: 'red' }, { id: 'b', value: 'B' }] }],
      views: [{ id: 'v', name: 'V', type: 'board', sorts: [], filters: [{ fieldId: 's', op: 'is', value: 'B' }, { fieldId: 's', op: 'isEmpty' }, { fieldId: 'name', op: 'is', value: 'B' }], boardColumnOrder: ['B', 'A'] }]
    } as unknown as DatabaseDoc
    const next = setDesignOptions(shaped, 's', ['C', 'A'])
    expect(next.fields[3].options).toEqual([{ id: expect.any(String), value: 'C' }, { id: 'a', value: 'A', color: 'red' }])
    expect(next.views[0].filters).toEqual([{ fieldId: 's', op: 'isEmpty' }, { fieldId: 'name', op: 'is', value: 'B' }])
    expect(next.views[0].boardColumnOrder).toEqual(['A'])
  })
})
