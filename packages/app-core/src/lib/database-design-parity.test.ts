import { describe, expect, it } from 'vitest'
import {
  addDesignField,
  addDesignView,
  deleteDesignField,
  FILTER_OPS,
  isFieldType,
  OPTION_COLORS,
  removeDesignView,
  retypeDesignField,
  viewFields,
  withView
} from '@shared/database-design'
import type { DatabaseDoc } from '@shared/databases'
import { OPS_FOR_TYPE } from '../components/DatabaseFilterMenu'
import { addField, addView, deleteField, removeView, retypeField, visibleColumnIds } from './database-cells'
import { isFolderColorId } from './vault-layout'

// An assistant shapes a database through shared-domain's database-design, and a person
// through the column and view menus. Both must leave the same schema behind.
const doc: DatabaseDoc = {
  path: 'T.base/data.csv',
  title: 'T',
  version: 1,
  idFieldId: 'id',
  fields: [
    { id: 'id', name: 'id', type: 'text', hidden: true },
    { id: 'name', name: 'Name', type: 'text' },
    { id: 'stage', name: 'Stage', type: 'select', options: [{ id: 'o', value: 'Idea' }] },
    { id: 'n', name: 'N', type: 'number' }
  ],
  views: [
    {
      id: 't',
      name: 'Table',
      type: 'table',
      filters: [{ fieldId: 'n', op: 'gt', value: '1' }],
      sorts: [{ fieldId: 'n', direction: 'asc' }],
      columnOrder: ['id', 'n', 'name'],
      hiddenFieldIds: ['id', 'n'],
      totals: { n: 'sum' }
    },
    { id: 'b', name: 'Board', type: 'board', filters: [], sorts: [], groupByFieldId: 'stage' }
  ],
  activeViewId: 't',
  rows: [{ id: 'r', cells: { id: 'r', name: 'A', stage: 'Idea', n: '2' } }]
}

/** Without the ids each side makes up. */
const plain = (value: DatabaseDoc): unknown => {
  const known = new Set([...doc.fields, ...doc.views].map((x) => x.id))
  const made = [...value.fields, ...value.views].map((x) => x.id).filter((id) => !known.has(id))
  return JSON.parse(made.reduce((text, id, i) => text.split(id).join(`new${i}`), JSON.stringify(value)))
}

describe('a database shaped by an assistant and by the app', () => {
  it('gets the same field, and loses one the same way', () => {
    for (const type of ['text', 'select', 'noteMulti'] as const) {
      expect(plain(addDesignField(doc, 'New field', type).doc)).toEqual(plain(addField(doc, type)))
    }
    for (const id of ['n', 'stage', 'name', 'id']) {
      expect(plain(deleteDesignField(doc, id))).toEqual(plain(deleteField(doc, id)))
    }
  })

  it('changes a type the same way, with an option for each value of a new select', () => {
    for (const type of ['text', 'date', 'checkbox'] as const) {
      expect(retypeDesignField(doc, 'n', type)).toEqual(retypeField(doc, 'n', type))
    }
    const made = retypeDesignField(doc, 'n', 'select')
    expect(made.rows).toEqual(doc.rows)
    expect(made.fields[3].options?.map((o) => o.value)).toEqual(['2'])
  })

  it('gets the same view, without turning the app to it', () => {
    for (const [type, name] of [['table', 'Table 2'], ['board', 'Board 2']] as const) {
      const added = addDesignView(doc, type, name)
      expect(added.doc.activeViewId).toBe('t')
      const app = addView(doc, type)
      expect(plain({ ...added.doc, activeViewId: added.viewId })).toEqual(plain(app))
    }
    expect(removeDesignView(doc, 't')).toEqual(removeView(doc, 't'))
  })

  it('reads a table as the grid draws it', () => {
    for (const hiddenFieldIds of [['id', 'n'], [], undefined]) {
      const next = withView(doc, 't', (v) => ({ ...v, hiddenFieldIds }))
      expect(viewFields(next, next.views[0]).map((f) => f.id)).toEqual(visibleColumnIds(next, next.views[0]))
    }
  })

  it('offers the filters and colors the menus do', () => {
    expect(FILTER_OPS).toEqual(OPS_FOR_TYPE)
    expect(OPTION_COLORS.filter((color) => !isFolderColorId(color))).toEqual([])
    expect(isFieldType('toString')).toBe(false)
  })
})
