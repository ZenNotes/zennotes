/**
 * Links between databases, as the app holds them: every database a loaded one
 * links to is loaded beside it, in the same record of the store, so a chip can
 * show a title and a total can be worked out without asking the disk.
 *
 * Pure, doc in and doc out, but for the hook at the end.
 */
import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { columnFormat } from '@shared/database-format'
import { cellFormula, recalcDatabase } from '@shared/database-formulas'
import {
  joinRecordLinks,
  linkedCsvPath,
  linkedCsvPaths,
  linkedDatabasesFrom,
  linkedRecords,
  recordsByTitle,
  relationOf,
  relationTo,
  rollupOf,
  rowsById,
  splitRecordLinks,
  type LinkedDatabases
} from '@shared/database-relations'
import { joinNoteLinks, noteLinkTitle, splitMultiSelect, splitNoteLinks } from '@shared/database-transforms'
import { formDirFromCsvPath, formTitleFromDir, type DatabaseDoc, type DbField, type DbRollup, type DbTotal, type FieldType } from '@shared/databases'
import { useStore } from '../store'

type Databases = Record<string, DatabaseDoc>

// ---------------------------------------------------------------------------
// The store's record of databases
// ---------------------------------------------------------------------------

/** The loaded databases whose totals read one of `changed`, however far off. */
function dependentsOf(databases: Databases, changed: string[]): string[] {
  const reached = new Set(changed)
  const needs = Object.entries(databases)
    .filter(([path, doc]) => !reached.has(path) && doc.fields.some((field) => field.type === 'rollup'))
    .map(([path, doc]) => ({ path, reads: linkedCsvPaths(doc, true) }))
  for (let grew = true; grew; ) {
    grew = false
    for (const { path, reads } of needs) {
      if (reached.has(path) || !reads.some((read) => reached.has(read))) continue
      reached.add(path)
      grew = true
    }
  }
  return [...reached].filter((path) => !changed.includes(path))
}

/**
 * Put a database in the record, worked out, and work out again every loaded one
 * that totals it. Only in memory: a database is written when it is changed
 * itself, or one edit would rewrite the files of every database that reads it.
 * `settled` = nothing a result depends on has changed. `linked` were read with
 * it, for which others may have been waiting too.
 */
export function withDatabase(databases: Databases, csvPath: string, doc: DatabaseDoc, settled = false, linked: Databases = {}): Databases {
  const next: Databases = { ...linked, ...databases, [csvPath]: doc }
  if (settled) return next
  const now = new Date()
  const links = linkedDatabasesFrom(next)
  next[csvPath] = recalcDatabase(doc, now, links)
  const changed = [csvPath, ...Object.keys(linked).filter((path) => path !== csvPath && !databases[path])]
  for (const path of dependentsOf(next, changed)) next[path] = recalcDatabase(next[path], now, links)
  return next
}

/** Whether opening a database leaves every result as it is: it has none that
 *  reach out, and no loaded one waited for it. */
export function opensSettled(databases: Databases, csvPath: string, doc: DatabaseDoc): boolean {
  return (
    !databases[csvPath] &&
    !doc.fields.some((field) => field.type === 'relation' || field.type === 'rollup') &&
    !Object.values(databases).some((other) => linkedCsvPaths(other).includes(csvPath))
  )
}

/** What is saved with the next write is no longer pending on the doc. */
export function withLinksSaved(doc: DatabaseDoc): DatabaseDoc {
  if (!doc.linksMoved && !doc.rowIdsUnsaved) return doc
  const { linksMoved: _moved, rowIdsUnsaved: _ids, ...rest } = doc
  return rest
}

/** A database just read from disk as the record would hold it. Its file has the
 *  totals of its last save, which may be older than the ones on screen. */
export function workedOut(databases: Databases, doc: DatabaseDoc): DatabaseDoc {
  const linkedOnly = databases[doc.path]?.linkedOnly
  return recalcDatabase(
    linkedOnly ? { ...doc, linkedOnly } : doc,
    new Date(),
    linkedDatabasesFrom({ ...databases, [doc.path]: doc })
  )
}

/** Follow a folder that was renamed or moved in the app. `rewrite` answers null
 *  for one that is gone, whose links stay as they are in case it comes back. */
export function withMovedLinks(doc: DatabaseDoc, rewrite: (database: string) => string | null): DatabaseDoc {
  let moved = false
  const fields = doc.fields.map((field) => {
    const relation = relationOf(field)
    const to = relation && rewrite(relation.database)
    if (!relation || !to || to === relation.database) return field
    moved = true
    return { ...field, relation: { ...field.relation!, database: to } }
  })
  return moved ? { ...doc, fields, linksMoved: true } : doc
}

/** Loaded databases that link to one that is not loaded: it was not in the
 *  vault, or did not answer, when they were read. */
export function withUnreadLinks(databases: Databases): string[] {
  return Object.entries(databases)
    .filter(([, doc]) => linkedCsvPaths(doc, doc.linkedOnly).some((path) => !databases[path]))
    .map(([path]) => path)
}

// ---------------------------------------------------------------------------
// Setting the two fields up
// ---------------------------------------------------------------------------

function withField(doc: DatabaseDoc, fieldId: string, change: (field: DbField) => DbField, cells?: Map<string, string>): DatabaseDoc {
  return {
    ...doc,
    fields: doc.fields.map((field) => (field.id === fieldId ? change(field) : field)),
    rows: cells
      ? doc.rows.map((row) => ({ ...row, cells: { ...row.cells, [fieldId]: cells.get(row.id) ?? '' } }))
      : doc.rows
  }
}

/** A field without what only its old type understood. */
function plainField(field: DbField, type: FieldType): DbField {
  const { formula: _f, cellFormulas: _c, relation: _r, rollup: _t, ...rest } = field
  return { ...rest, type }
}

/** The names a cell holds, as its type writes several. A linked record that
 *  cannot be found is named by its id. */
function namesIn(field: DbField, cell: string, links: LinkedDatabases): string[] {
  if (cell.trim() === '') return []
  switch (field.type) {
    case 'note':
    case 'noteMulti':
      return splitNoteLinks(cell).map(noteLinkTitle)
    case 'multiSelect':
      return splitMultiSelect(cell)
    case 'relation':
      return linkedRecords(field, cell, links).map(({ id, title }) => title ?? id)
    default:
      return [cell.trim()]
  }
}

/**
 * Turn a field into Record links to `target`. Text that names one record there
 * becomes a link to it, and so do row ids: a link whose database was gone keeps
 * its records when the right one is chosen. `unmatched` is what names none, or
 * several, and is cleared: the caller asks first, since a database has no undo.
 */
export function linkFieldTo(
  doc: DatabaseDoc,
  fieldId: string,
  target: DatabaseDoc,
  links: LinkedDatabases
): { doc: DatabaseDoc; unmatched: string[] } | null {
  const field = doc.fields.find((f) => f.id === fieldId)
  const relation = relationTo(target)
  if (!field || !relation) return null
  // The same database again: a path or a key put right, and the cells stay.
  if (linkedCsvPath(field) === target.path) {
    return { doc: withField(doc, fieldId, (f) => ({ ...f, relation })), unmatched: [] }
  }
  const unmatched = new Set<string>()
  const known = new Map<string, string[] | null>()
  const titled = recordsByTitle(target, links)
  const byId = rowsById(target.rows)
  const idsFor = (name: string): string[] | null => {
    const found = titled(name)
    if (found.length > 0) return found.length === 1 ? [found[0].id] : null
    if (byId.has(name)) return [name]
    const ids = splitRecordLinks(name)
    return ids.length > 0 && ids.every((id) => byId.has(id)) ? ids : null
  }
  const cells = new Map<string, string>()
  for (const row of doc.rows) {
    const ids: string[] = []
    for (const name of namesIn(field, row.cells[fieldId] ?? '', links)) {
      let found = known.get(name)
      if (found === undefined) known.set(name, (found = idsFor(name)))
      if (found === null) unmatched.add(name)
      else ids.push(...found)
    }
    cells.set(row.id, joinRecordLinks(ids))
  }
  return {
    doc: withField(doc, fieldId, (f) => ({ ...plainField(f, 'relation'), relation }), cells),
    unmatched: [...unmatched]
  }
}

/** Turn a link field or a total into an ordinary one. Links become the titles
 *  they showed, and a total leaves its results behind as plain values. */
export function unlinkField(doc: DatabaseDoc, fieldId: string, type: FieldType, links: LinkedDatabases): DatabaseDoc {
  const field = doc.fields.find((f) => f.id === fieldId)
  if (!field) return doc
  const change = (f: DbField): DbField => {
    const plain = plainField(f, type)
    return (type === 'select' || type === 'multiSelect') && !plain.options ? { ...plain, options: [] } : plain
  }
  if (field.type !== 'relation') return withField(doc, fieldId, change)
  const cells = new Map(
    doc.rows.map((row) => {
      const names = namesIn(field, row.cells[fieldId] ?? '', links)
      return [row.id, type === 'note' || type === 'noteMulti' ? joinNoteLinks(names) : names.join(', ')]
    })
  )
  return withField(doc, fieldId, change, cells)
}

/** How many cells a linked total would write over: what someone typed, or the
 *  links they made, and not what a formula or another total worked out. */
export function typedCells(doc: DatabaseDoc, field: DbField): number {
  if (field.type === 'rollup') return 0
  return doc.rows.filter((row) => (row.cells[field.id] ?? '').trim() !== '' && cellFormula(field, row.id) === null).length
}

/** Turn a field into a Linked total. Money added up is still money, so a field
 *  with no number format of its own takes the one it adds up. */
export function totalField(doc: DatabaseDoc, fieldId: string, rollup: DbRollup, links: LinkedDatabases): DatabaseDoc {
  const source = rollup.total === 'count' ? undefined : rollupSource({ ...doc }, rollup, links)
  return withField(doc, fieldId, (before) => {
    const field = withoutBorrowed(doc, before, links)
    const own = columnFormat(field)
    const { number, currency, decimals } = source ? columnFormat(source) : {}
    const format = { ...field.format, ...(number ? { number } : {}), ...(currency ? { currency } : {}), ...(decimals !== undefined ? { decimals } : {}) }
    return {
      ...plainField(field, 'rollup'),
      ...(!own.number && own.decimals === undefined && Object.keys(format).length > 0 ? { format } : {}),
      rollup
    }
  })
}

/** A total that is set up again gives back the format it took from the field it
 *  added up until now: a count is not money. */
function withoutBorrowed(doc: DatabaseDoc, field: DbField, links: LinkedDatabases): DbField {
  const rollup = rollupOf(field)
  const source = rollup && rollup.total !== 'count' ? rollupSource(doc, rollup, links) : undefined
  if (!source || !field.format) return field
  const theirs = columnFormat(source)
  const mine = columnFormat(field)
  if (mine.number !== theirs.number || mine.currency !== theirs.currency || mine.decimals !== theirs.decimals) return field
  const { number: _n, currency: _c, decimals: _d, ...format } = field.format
  const { format: _f, ...rest } = field
  return Object.keys(format).length > 0 ? { ...rest, format } : rest
}

function rollupSource(doc: DatabaseDoc, rollup: DbRollup, links: LinkedDatabases): DbField | undefined {
  const relation = doc.fields.find((field) => field.id === rollup.relation)
  const path = relation ? linkedCsvPath(relation) : null
  const target = path ? links(path) : undefined
  return target && target !== 'missing' ? target.fields.find((field) => field.id === rollup.field) : undefined
}

/** The fields a total can go through. Links and picked names add up to nothing. */
export function fieldsToTotal(target: DatabaseDoc, total: DbTotal): DbField[] {
  const dates = total === 'min' || total === 'max'
  return target.fields.filter(
    (field) =>
      field.id !== target.idFieldId &&
      (field.type === 'number' || field.type === 'text' || field.type === 'rollup' || (dates && field.type === 'date'))
  )
}

/** Whether a total answers with dates, which filters and sorts read as dates. */
export function totalsDates(doc: DatabaseDoc, field: DbField, links: LinkedDatabases, depth = 0): boolean {
  const rollup = rollupOf(field)
  if (!rollup || (rollup.total !== 'min' && rollup.total !== 'max') || depth > 5) return false
  const path = linkedCsvPath(doc.fields.find((f) => f.id === rollup.relation) ?? field)
  const target = path ? links(path) : undefined
  if (!target || target === 'missing') return false
  const source = target.fields.find((f) => f.id === rollup.field)
  return source?.type === 'date' || (source?.type === 'rollup' && totalsDates(target, source, links, depth + 1))
}

// ---------------------------------------------------------------------------
// In words
// ---------------------------------------------------------------------------

/** The name of the database a link field points at. */
export function linkedDatabaseTitle(field: DbField): string | null {
  const relation = relationOf(field)
  return relation ? formTitleFromDir(relation.database) : null
}

const TOTAL_WORDS: Record<DbTotal, string> = { count: 'Count', sum: 'Sum', average: 'Average', min: 'Min', max: 'Max' }

/** "Sum of Cost in Milestones", for the bar over the grid and the header. */
export function totalInWords(doc: DatabaseDoc, field: DbField, links: LinkedDatabases): string {
  const rollup = rollupOf(field)
  const relation = rollup ? doc.fields.find((f) => f.id === rollup.relation) : undefined
  const database = relation ? linkedDatabaseTitle(relation) : null
  if (!rollup || !database) return 'Its link column is gone'
  if (rollup.total === 'count') return `Count of ${database}`
  const source = rollupSource(doc, rollup, links)
  const path = relation ? linkedCsvPath(relation) : null
  const target = path ? links(path) : undefined
  const unnamed = target && target !== 'missing' ? 'a field that is gone' : 'a field'
  return `${TOTAL_WORDS[rollup.total]} of ${source?.name ?? unnamed} in ${database}`
}

/** Why a total shows `#REF!`, which a formula's own explanation would not fit. */
export function totalProblem(doc: DatabaseDoc, field: DbField, links: LinkedDatabases): string {
  const rollup = rollupOf(field)
  const relation = rollup ? doc.fields.find((f) => f.id === rollup.relation) : undefined
  const path = relation ? linkedCsvPath(relation) : null
  if (!path) return 'The link column this total reads is gone'
  if (links(path) === 'missing') return `${formTitleFromDir(formDirFromCsvPath(path)!)} is not in this vault`
  return 'The field this total reads is gone'
}

// ---------------------------------------------------------------------------
// In a component
// ---------------------------------------------------------------------------

function withinReach(doc: DatabaseDoc, databases: Databases): DatabaseDoc[] {
  if (!doc.fields.some((field) => field.type === 'relation')) return []
  const found = new Map([[doc.path, doc]])
  let wave = [doc]
  while (wave.length > 0) {
    const paths = new Set(wave.flatMap((from) => linkedCsvPaths(from, from !== doc)))
    wave = [...paths].filter((path) => !found.has(path) && databases[path]).map((path) => databases[path])
    for (const next of wave) found.set(next.path, next)
  }
  return [...found.values()]
}

/** The databases `doc` links to, the same answer until one of them changes. */
export function useLinkedDatabases(doc: DatabaseDoc): LinkedDatabases {
  const docs = useStore(useShallow((s) => withinReach(doc, s.databases)))
  return useMemo(() => linkedDatabasesFrom(Object.fromEntries(docs.map((d) => [d.path, d]))), [docs])
}
