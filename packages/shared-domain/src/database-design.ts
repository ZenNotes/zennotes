/**
 * Changing what a database looks like: its fields, their options and formulas, and
 * its views. Pure `DatabaseDoc` to `DatabaseDoc`, for the MCP tools that do what the
 * app's column and view menus do (ZenNotes/znserver#134). The app's own versions of
 * the plain ones are in app-core's lib/database-cells.ts; a test there holds the two
 * together. ZenNotes/tui has the same in internal/database/schema.go.
 */

import { defaultGenId } from './database-csv'
import { setViewTotal } from './database-format'
import { cellFormula, formulaReferences, storeFormula, takesFormulas } from './database-formulas'
import { composePageBody, ensureSelectOption, frontmatterLine } from './database-records'
import { linkedCsvPath, rollupOf, type LinkedDatabases } from './database-relations'
import { splitMultiSelect } from './database-transforms'
import type {
  DatabaseDoc,
  DbField,
  DbRow,
  DbView,
  DbViewType,
  FieldType,
  FilterOp
} from './databases'
import { parseFrontmatter } from './template-files'

/** The filters each field type offers. Naming every type here is what makes a new
 *  one reach the tools, or fail the type check until it does. */
export const FILTER_OPS: Record<FieldType, FilterOp[]> = {
  text: ['is', 'isNot', 'contains', 'notContains', 'isEmpty', 'isNotEmpty'],
  number: ['is', 'isNot', 'gt', 'lt', 'isEmpty', 'isNotEmpty'],
  checkbox: ['checked', 'unchecked'],
  date: ['is', 'before', 'after', 'isEmpty', 'isNotEmpty'],
  select: ['is', 'isNot', 'isEmpty', 'isNotEmpty'],
  multiSelect: ['is', 'isNot', 'isEmpty', 'isNotEmpty'],
  note: ['contains', 'notContains', 'isEmpty', 'isNotEmpty'],
  noteMulti: ['contains', 'notContains', 'isEmpty', 'isNotEmpty'],
  // By the titles of the linked records.
  relation: ['contains', 'notContains', 'isEmpty', 'isNotEmpty'],
  rollup: ['is', 'isNot', 'gt', 'lt', 'isEmpty', 'isNotEmpty']
}

/** Record links and the totals over them (zennotes#1218). They take another database
 *  to set up, and turning one into something else turns ids into titles, so the app
 *  does both. The tools read them, rename them and use them in views. */
export const LINKED_TYPES: readonly FieldType[] = ['relation', 'rollup']

export function isLinkedType(type: string): boolean {
  return (LINKED_TYPES as readonly string[]).includes(type)
}

/** Every type the tools can give a field. */
export const FIELD_TYPES = (Object.keys(FILTER_OPS) as FieldType[]).filter((type) => !isLinkedType(type))

/** Filters that compare with nothing. */
export const VALUELESS_FILTERS: ReadonlySet<string> = new Set<FilterOp>([
  'isEmpty',
  'isNotEmpty',
  'checked',
  'unchecked'
])

/** The palette of a select option, by the names the app stores. */
export const OPTION_COLORS = [
  'red',
  'orange',
  'amber',
  'green',
  'teal',
  'sky',
  'blue',
  'indigo',
  'violet',
  'pink'
] as const

export function isFieldType(type: string): type is FieldType {
  return Object.prototype.hasOwnProperty.call(FILTER_OPS, type)
}

export function isSelectType(type: string): boolean {
  return type === 'select' || type === 'multiSelect'
}

function withField(doc: DatabaseDoc, id: string, change: (field: DbField) => DbField): DatabaseDoc {
  return { ...doc, fields: doc.fields.map((f) => (f.id === id ? change(f) : f)) }
}

export function withView(doc: DatabaseDoc, id: string, change: (view: DbView) => DbView): DatabaseDoc {
  return { ...doc, views: doc.views.map((v) => (v.id === id ? change(v) : v)) }
}

/* ---------- Fields ------------------------------------------------------ */

export function addDesignField(
  doc: DatabaseDoc,
  name: string,
  type: FieldType
): { doc: DatabaseDoc; fieldId: string } {
  const field: DbField = {
    id: defaultGenId(),
    name,
    type,
    ...(isSelectType(type) ? { options: [] } : {})
  }
  return {
    fieldId: field.id,
    doc: {
      ...doc,
      fields: [...doc.fields, field],
      views: doc.views.map((v) =>
        v.type === 'table'
          ? { ...v, columnOrder: [...(v.columnOrder ?? doc.fields.map((f) => f.id)), field.id] }
          : v
      )
    }
  }
}

/** A field under another name. A formula typed before its column existed still names
 *  it, so it is made to point at the field first. */
export function renameDesignField(doc: DatabaseDoc, id: string, name: string): DatabaseDoc {
  const follow = <T>(formula: T): T | string =>
    typeof formula === 'string' &&
    formula.startsWith('=') &&
    formulaReferences(formula, doc.fields).includes(id)
      ? storeFormula(formula, doc.fields)
      : formula
  return {
    ...doc,
    fields: doc.fields.map((f) => ({
      ...f,
      ...(f.formula ? { formula: follow(f.formula) } : {}),
      ...(f.cellFormulas
        ? {
            cellFormulas: Object.fromEntries(
              Object.entries(f.cellFormulas).map(([row, formula]) => [row, follow(formula)])
            )
          }
        : {}),
      ...(f.id === id ? { name } : {})
    }))
  }
}

/** A field of another type, its values as they were. Becoming a select makes an
 *  option of each value its cells hold, so none is left without one. */
export function retypeDesignField(doc: DatabaseDoc, id: string, type: FieldType): DatabaseDoc {
  let next = withField(doc, id, (f) => ({
    ...f,
    type,
    ...(isSelectType(type) && !f.options ? { options: [] } : {})
  }))
  if (!isSelectType(type)) return next
  for (const row of doc.rows) {
    const cell = row.cells[id] ?? ''
    // No option holds a comma, so none could stand for such a cell in a select.
    const values = type === 'multiSelect' ? splitMultiSelect(cell) : cell.includes(',') ? [] : [cell]
    for (const value of values) next = ensureSelectOption(next, id, value)
  }
  return next
}

/** The database without a field, its values, and every filter, sort, column,
 *  grouping and total that named it. */
export function deleteDesignField(doc: DatabaseDoc, id: string): DatabaseDoc {
  if (id === doc.idFieldId) return doc
  for (const view of doc.views) {
    if (view.totals?.[id]) doc = setViewTotal(doc, view.id, [id], null)
  }
  return {
    ...doc,
    fields: doc.fields.filter((f) => f.id !== id),
    rows: doc.rows.map((row) => {
      const { [id]: _gone, ...cells } = row.cells
      return { ...row, cells }
    }),
    views: doc.views.map((v) => ({
      ...v,
      columnOrder: v.columnOrder?.filter((field) => field !== id),
      hiddenFieldIds: v.hiddenFieldIds?.filter((field) => field !== id),
      sorts: v.sorts.filter((s) => s.fieldId !== id),
      filters: v.filters.filter((f) => f.fieldId !== id),
      groupByFieldId: v.groupByFieldId === id ? undefined : v.groupByFieldId
    }))
  }
}

/** How many records hold an option of a select field. */
export function optionUses(doc: DatabaseDoc, field: DbField, value: string): number {
  return doc.rows.filter((row) => {
    const cell = row.cells[field.id] ?? ''
    return field.type === 'multiSelect'
      ? splitMultiSelect(cell).includes(value)
      : cell.trim() === value
  }).length
}

/**
 * Makes `values` the whole list of a select field's options, in that order. One that
 * stays keeps its id and color. One that goes takes the filters and board columns
 * naming it along, as the app's Delete option does; the cells are the caller's to ask
 * about first (optionUses).
 */
export function setDesignOptions(doc: DatabaseDoc, id: string, values: string[]): DatabaseDoc {
  const existing = doc.fields.find((f) => f.id === id)?.options ?? []
  const gone = new Set(existing.map((o) => o.value).filter((value) => !values.includes(value)))
  const next = withField(doc, id, (f) => ({
    ...f,
    options: values.map(
      (value) => existing.find((o) => o.value === value) ?? { id: defaultGenId(), value }
    )
  }))
  if (gone.size === 0) return next
  return {
    ...next,
    views: next.views.map((v) => ({
      ...v,
      filters: v.filters.filter((f) => f.fieldId !== id || !gone.has(f.value ?? '')),
      ...(v.boardColumnOrder && groupField(doc, v)?.id === id
        ? { boardColumnOrder: v.boardColumnOrder.filter((key) => !gone.has(key)) }
        : {})
    }))
  }
}

/* ---------- Formulas ---------------------------------------------------- */

/** The stored formulas a field works cells out with: its column's, and with `cells`
 *  its cells' own. */
function formulasOf(doc: DatabaseDoc, field: DbField, cells: boolean): string[] {
  if (!takesFormulas(doc, field)) return []
  const all: unknown[] = [field.formula, ...(cells ? Object.values(field.cellFormulas ?? {}) : [])]
  return all.filter((f): f is string => typeof f === 'string' && f.startsWith('='))
}

/** The other fields with a formula that reads this one. */
export function formulaReaders(doc: DatabaseDoc, id: string): DbField[] {
  return doc.fields.filter(
    (f) =>
      f.id !== id &&
      formulasOf(doc, f, true).some((formula) => formulaReferences(formula, doc.fields).includes(id))
  )
}

/** The linked totals of this database that need a field: they total the records it
 *  links to or, in a database that links to itself, the field. */
export function totalReaders(doc: DatabaseDoc, id: string): DbField[] {
  return doc.fields.filter((f) => {
    const rollup = f.id === id ? null : rollupOf(f)
    if (!rollup) return false
    const relation = doc.fields.find((r) => r.id === rollup.relation)
    return (
      rollup.relation === id ||
      (rollup.field === id && !!relation && linkedCsvPath(relation) === doc.path)
    )
  })
}

/** The columns that depend on their own result: through the column formulas alone,
 *  which a database with no records has too, or in a cell that works out to #CIRC!.
 *  The rows must be worked out. */
export function circularFields(doc: DatabaseDoc): Set<string> {
  const reads = new Map(
    doc.fields.map((f) => [
      f.id,
      formulasOf(doc, f, false).flatMap((formula) => formulaReferences(formula, doc.fields))
    ])
  )
  const out = new Set<string>()
  for (const field of doc.fields) {
    const seen = new Set<string>()
    const next = [...(reads.get(field.id) ?? [])]
    while (next.length > 0) {
      const id = next.pop()!
      if (id === field.id) {
        out.add(id)
        break
      }
      if (seen.has(id)) continue
      seen.add(id)
      next.push(...(reads.get(id) ?? []))
    }
    if (
      formulasOf(doc, field, true).length > 0 &&
      doc.rows.some((row) => row.cells[field.id] === '#CIRC!' && cellFormula(field, row.id) !== null)
    ) {
      out.add(field.id)
    }
  }
  return out
}

/* ---------- Record pages ------------------------------------------------ */

/** The names a database writes on its record pages: every field but the id and the
 *  title. Anything else on a page is a person's own. */
export function pageProperties(doc: DatabaseDoc): string[] {
  const shown = doc.fields.filter((f) => f.id !== doc.idFieldId)
  return shown.slice(1).map((f) => f.name)
}

const writesProperty = (line: string, names: string[]): string | undefined =>
  names.find((name) => line.startsWith(`${name}:`))

/** The lines of a page's properties that are not the database's, whose names are given. */
function ownProperties(text: string, names: string[]): { own: string[]; body: string } {
  const { body } = parseFrontmatter(text)
  const head = text.slice(0, text.length - body.length).split(/\r?\n/)
  while (head.length > 0 && head[head.length - 1] !== '---') head.pop()
  const own: string[] = []
  let keep = false
  for (const line of head.slice(1, -1)) {
    if (writesProperty(line, names) !== undefined) keep = false
    // An indented line or a list item goes with the property above it.
    else if (line.trim() !== '' && !/^[\s-]/.test(line)) keep = true
    if (keep) own.push(line)
  }
  return { own, body }
}

/** The field whose name is a property someone added to this page, and whose value would
 *  take its place. `names` are the database's properties as they were. */
export function takenProperty(
  doc: DatabaseDoc,
  names: string[],
  text: string
): string | undefined {
  const fields = pageProperties(doc)
  for (const line of ownProperties(text, names).own) {
    const taken = writesProperty(line, fields)
    if (taken !== undefined) return taken
  }
  return undefined
}

/** The lines a page has for its record links, under the names the fields have now. */
function standingLinks(doc: DatabaseDoc, before: DatabaseDoc, text: string): string {
  const lines = doc.fields.flatMap((field) => {
    const was = field.type === 'relation' && before.fields.find((f) => f.id === field.id)?.name
    const line = was ? frontmatterLine(text, was) : undefined
    return was && line ? [`${field.name}${line.slice(was.length)}`] : []
  })
  return ['---', ...lines, '---', ''].join('\n')
}

/**
 * A record's page after a change to the fields. Its database properties are written
 * anew, and a property the database did not write is someone's own, so it stays: one
 * call reaches every page. `names` are the database's properties as they were. Null
 * when a field would take the place of a person's own (takenProperty). Record links
 * read as titles, by `links`; where those are out of reach, the page keeps the ones it
 * has, under the name the field had in `before`.
 */
export function pageAfterDesign(
  doc: DatabaseDoc,
  names: string[],
  row: DbRow,
  text: string,
  links?: LinkedDatabases,
  before: DatabaseDoc = doc
): string | null {
  if (takenProperty(doc, names, text) !== undefined) return null
  const { own, body } = ownProperties(text, names)
  const standing = standingLinks(doc, before, text)
  if (own.length === 0) return composePageBody(doc, row, body, links, standing)
  const properties = composePageBody(doc, row, '', links, standing).slice(0, -'---\n'.length)
  return `${properties}${own.join('\n')}\n---\n${body.replace(/^\n+/, '')}`
}

/* ---------- Views ------------------------------------------------------- */

/** The database with the lists every view has. A schema written by hand may leave
 *  them out. */
export function withWholeViews(doc: DatabaseDoc): DatabaseDoc {
  return {
    ...doc,
    views: doc.views.map((v) =>
      v.filters && v.sorts ? v : { ...v, filters: v.filters ?? [], sorts: v.sorts ?? [] }
    )
  }
}

/** The field a board groups its records by: the select field it names, or the first
 *  one when it names none, as the Board picks it. */
export function groupField(doc: DatabaseDoc, view: DbView): DbField | undefined {
  const selects = doc.fields.filter((f) => f.type === 'select')
  return selects.find((f) => f.id === view.groupByFieldId) ?? selects[0]
}

/** A new view as the app makes one. The view the app opens on stays the same. */
export function addDesignView(
  doc: DatabaseDoc,
  type: DbViewType,
  name: string
): { doc: DatabaseDoc; viewId: string } {
  const base = { id: defaultGenId(), name, filters: [], sorts: [] }
  const view: DbView =
    type === 'board'
      ? {
          ...base,
          type,
          groupByFieldId: doc.fields.find((f) => f.type === 'select')?.id,
          cardFieldIds: doc.fields.filter((f) => f.id !== doc.idFieldId).map((f) => f.id)
        }
      : {
          ...base,
          type,
          columnOrder: doc.fields.map((f) => f.id),
          hiddenFieldIds: doc.fields.filter((f) => f.hidden).map((f) => f.id)
        }
  return { doc: { ...doc, views: [...doc.views, view] }, viewId: view.id }
}

export function removeDesignView(doc: DatabaseDoc, id: string): DatabaseDoc {
  if (doc.views.length <= 1) return doc
  const views = doc.views.filter((v) => v.id !== id)
  return { ...doc, views, activeViewId: doc.activeViewId === id ? views[0].id : doc.activeViewId }
}

/** A table's whole column order: fields added since are last, deleted ones gone. */
function columnOrder(doc: DatabaseDoc, view: DbView): string[] {
  const ids = doc.fields.map((f) => f.id)
  const stored = view.columnOrder ?? ids
  return [...stored, ...ids.filter((id) => !stored.includes(id))].filter((id) => ids.includes(id))
}

/** The fields a view shows, in its order: a table's columns, or what a board's cards
 *  carry. Never the id, nor a field the schema hides. */
export function viewFields(doc: DatabaseDoc, view: DbView): DbField[] {
  const board = view.type === 'board'
  const ids = board ? (view.cardFieldIds ?? doc.fields.map((f) => f.id)) : columnOrder(doc, view)
  const hidden = board ? [] : (view.hiddenFieldIds ?? [])
  return ids
    .filter((id) => id !== doc.idFieldId && !hidden.includes(id))
    .map((id) => doc.fields.find((f) => f.id === id))
    .filter((f): f is DbField => !!f && !f.hidden)
}

/** Makes a view show these fields, in this order. A table's other columns are hidden
 *  and keep their order behind them. The id column stays as it is. */
export function setViewFields(doc: DatabaseDoc, viewId: string, fieldIds: string[]): DatabaseDoc {
  return withView(doc, viewId, (view) => {
    if (view.type === 'board') return { ...view, cardFieldIds: fieldIds }
    const rest = columnOrder(doc, view).filter(
      (id) => id !== doc.idFieldId && !fieldIds.includes(id)
    )
    const idHidden =
      doc.fields.find((f) => f.id === doc.idFieldId)?.hidden ||
      view.hiddenFieldIds?.includes(doc.idFieldId)
    return {
      ...view,
      columnOrder: [doc.idFieldId, ...fieldIds, ...rest],
      hiddenFieldIds: [...(idHidden ? [doc.idFieldId] : []), ...rest]
    }
  })
}
