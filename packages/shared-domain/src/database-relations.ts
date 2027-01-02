/**
 * Links between databases: what a `relation` cell holds, how the database it
 * links to is found, and what its records are called.
 *
 * A cell holds the linked rows' ids and nothing else. A title beside each id
 * would read better in a spreadsheet, and go stale in every database that links
 * to a record the moment the record is renamed. What a `rollup` field works out
 * lives with the formulas (`database-formulas`), which is where results are made.
 *
 * Pure: whoever can read the vault hands the other databases over. This module
 * is under `database-formulas`, so it must not import it.
 */
import {
  csvPathForFormDir,
  formDirFromCsvPath,
  isFormDirName,
  type DatabaseDoc,
  type DatabaseSidecar,
  type DatabaseSummary,
  type DbField,
  type DbRelation,
  type DbRollup,
  type DbRow
} from './databases'
import { isDbTotal } from './database-format'

/** The databases within reach, by `data.csv` path. `missing` = the vault has no
 *  such database; undefined = it may, but it cannot be read here and now. The
 *  difference decides whether a total is an error or keeps its last result. */
export type LinkedDatabases = (csvPath: string) => DatabaseDoc | 'missing' | undefined

/** Nothing within reach: every link is unread, and every total stays. */
export const noLinkedDatabases: LinkedDatabases = () => undefined

// ---------------------------------------------------------------------------
// The cell
// ---------------------------------------------------------------------------

/** An id comes from a CSV's own `id` column as often as not ("Q3, draft"), so
 *  what separates ids is escaped inside one. A UUID never changes. */
function encodeId(id: string): string {
  return id.replace(/[\s,%]/g, (ch) => encodeURIComponent(ch))
}

function decodeId(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text // typed by hand, with a % that escapes nothing
  }
}

/** The row ids a `relation` cell names, in order, each once. Commas separate
 *  too, for a cell written by hand. */
export function splitRecordLinks(cell: string): string[] {
  const ids = cell.split(/[\s,]+/).filter(Boolean).map(decodeId)
  return ids.length > 1 ? [...new Set(ids)] : ids
}

export function joinRecordLinks(ids: string[]): string {
  return [...new Set(ids)].filter(Boolean).map(encodeId).join(' ')
}

// ---------------------------------------------------------------------------
// The field
// ---------------------------------------------------------------------------

/** The usable target of a `relation` field. schema.json may come from anywhere:
 *  a path that climbs out of the vault, or names no database, is none. */
export function relationOf(field: DbField): DbRelation | null {
  const raw = field.relation as Partial<DbRelation> | null | undefined
  if (field.type !== 'relation' || !raw || typeof raw.database !== 'string') return null
  const database = raw.database.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!isFormDirName(database) || database.split('/').some((part) => part === '..' || part === '.')) return null
  return typeof raw.key === 'string' && raw.key ? { database, key: raw.key } : { database }
}

export function rollupOf(field: DbField): DbRollup | null {
  const raw = field.rollup as Partial<DbRollup> | null | undefined
  if (field.type !== 'rollup' || !raw || typeof raw.relation !== 'string' || !isDbTotal(raw.total)) return null
  return {
    relation: raw.relation,
    total: raw.total,
    ...(typeof raw.field === 'string' && raw.field ? { field: raw.field } : {})
  }
}

/** The `data.csv` of the database a `relation` field links to. */
export function linkedCsvPath(field: DbField): string | null {
  const relation = relationOf(field)
  return relation ? csvPathForFormDir(relation.database) : null
}

/** What a `relation` field to `target` stores, or null for a database that has
 *  no folder of its own (a loose .csv). */
export function relationTo(target: Pick<DatabaseDoc, 'path' | 'idFieldId'>): DbRelation | null {
  const database = formDirFromCsvPath(target.path)
  return database ? { database, key: target.idFieldId } : null
}

/**
 * The databases to read before `doc` can show itself. With `totalsOnly`, those
 * a database that is itself only linked to needs: its own links matter where a
 * total of its is totalled, or where its records are named by one. Following
 * every link would read half the vault to open one table.
 */
export function linkedCsvPaths(doc: Pick<DatabaseDoc, 'fields' | 'idFieldId'>, totalsOnly = false): string[] {
  const needed = totalsOnly
    ? new Set([titleField(doc)?.id, ...doc.fields.map((field) => rollupOf(field)?.relation)])
    : null
  const paths = doc.fields
    .filter((field) => !needed || needed.has(field.id))
    .map(linkedCsvPath)
    .filter((path): path is string => path !== null)
  return [...new Set(paths)]
}

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

const indexes = new WeakMap<DbRow[], Map<string, number>>()

/** Row id to its place, worked out once per set of rows. Of two rows that share
 *  an id (a row copied outside the app) the first is the one linked to. */
export function rowsById(rows: DbRow[]): Map<string, number> {
  let index = indexes.get(rows)
  if (!index) {
    index = new Map()
    for (let i = rows.length - 1; i >= 0; i--) index.set(rows[i].id, i)
    indexes.set(rows, index)
  }
  return index
}

function titleField(doc: Pick<DatabaseDoc, 'fields' | 'idFieldId'>): DbField | undefined {
  return doc.fields.find((field) => field.id !== doc.idFieldId)
}

/** How far a title follows links: a record may be named by the record it links
 *  to, and two may be named by each other. */
const TITLE_DEPTH = 3

/** A record's title, or '' when it has none. One whose title field holds links
 *  is called what those records are called. */
export function plainRecordTitle(doc: DatabaseDoc, row: DbRow, links?: LinkedDatabases, depth = 0): string {
  const field = titleField(doc)
  const cell = field ? (row.cells[field.id] ?? '').trim() : ''
  if (!field || field.type !== 'relation' || !links) return cell
  return depth >= TITLE_DEPTH ? '' : relationText(field, cell, links, depth + 1)
}

export interface LinkedRecord {
  id: string
  /** What the record is called; null when it cannot be found. */
  title: string | null
}

/** The database a `relation` field links to, or null when it is gone, not read, or
 *  out of a client's reach. */
export function linkedDatabase(field: DbField, links: LinkedDatabases): DatabaseDoc | null {
  const csvPath = linkedCsvPath(field)
  const target = csvPath ? links(csvPath) : undefined
  return target && target !== 'missing' ? target : null
}

/** What a `relation` cell links to, as a person reads it. */
export function linkedRecords(field: DbField, cell: string, links: LinkedDatabases, depth = 0): LinkedRecord[] {
  const ids = splitRecordLinks(cell)
  if (ids.length === 0) return []
  const target = linkedDatabase(field, links)
  if (!target) return ids.map((id) => ({ id, title: null }))
  const index = rowsById(target.rows)
  return ids.map((id) => {
    const row = index.get(id)
    return { id, title: row === undefined ? null : plainRecordTitle(target, target.rows[row], links, depth) || 'Untitled' }
  })
}

/** The titles of a cell's records, for a filter, a sort or a page's properties.
 *  A record that cannot be found has no words to match. */
export function relationText(field: DbField, cell: string, links: LinkedDatabases, depth = 0): string {
  return linkedRecords(field, cell, links, depth)
    .flatMap(({ title }) => title ?? [])
    .join(', ')
}

/** Text that stands in for a stored cell where a person's words are compared. */
export type CellText = (field: DbField, cell: string) => string

/** `relationText`, each cell worked out once: a sort asks for the same one many
 *  times over. */
export function linkedCellText(links: LinkedDatabases): CellText {
  const known = new Map<DbField, Map<string, string>>()
  return (field, cell) => {
    if (field.type !== 'relation' || cell === '') return cell
    let texts = known.get(field)
    if (!texts) known.set(field, (texts = new Map()))
    let text = texts.get(cell)
    if (text === undefined) texts.set(cell, (text = relationText(field, cell, links)))
    return text
  }
}

/** Finds the records of a title, for many titles at once. Capitals decide only
 *  between two that differ in nothing else. A row whose id belongs to one before
 *  it is left out: a link to it would find the other. */
export function recordsByTitle(target: DatabaseDoc, links?: LinkedDatabases): (title: string) => DbRow[] {
  const index = rowsById(target.rows)
  const exact = new Map<string, DbRow[]>()
  const loose = new Map<string, DbRow[]>()
  const add = (to: Map<string, DbRow[]>, key: string, row: DbRow): void => {
    const rows = to.get(key)
    if (rows) rows.push(row)
    else to.set(key, [row])
  }
  target.rows.forEach((row, i) => {
    const title = plainRecordTitle(target, row, links)
    if (!title || index.get(row.id) !== i) return
    add(exact, title, row)
    add(loose, title.toLowerCase(), row)
  })
  return (title) => {
    const wanted = title.trim()
    return exact.get(wanted) ?? loose.get(wanted.toLowerCase()) ?? []
  }
}

/** The records `ref` can mean, by id first and then by title. One is an answer;
 *  none or several are for whoever asked to explain. */
export function recordsMeant(target: DatabaseDoc, ref: string, links?: LinkedDatabases): DbRow[] {
  const at = rowsById(target.rows).get(ref)
  return at === undefined ? recordsByTitle(target, links)(ref) : [target.rows[at]]
}

/**
 * The cell for links given as ids or titles, as the MCP tools and the command
 * line take them. What cannot be stored throws, and says why to whoever asked:
 * a reference that names no record or several, a database out of reach, or one
 * whose records have ids that the next read would change.
 */
export function linkCellFor(field: DbField, refs: string[], links: LinkedDatabases): string {
  if (refs.length === 0) return ''
  const csvPath = linkedCsvPath(field)
  const target = csvPath ? links(csvPath) : 'missing'
  if (!target || target === 'missing') {
    throw new Error(`${field.name} links to a database that cannot be reached, so it can only be cleared.`)
  }
  const ids = refs.map((ref) => {
    const found = recordsMeant(target, ref, links)
    if (found.length === 1) return found[0].id
    throw new Error(
      found.length === 0
        ? `No record in ${target.title} has the id or title "${ref}".`
        : `"${ref}" names ${found.length} records in ${target.title}. Use an id: ${found.slice(0, 5).map((row) => row.id).join(', ')}`
    )
  })
  if (target.rowIdsUnsaved) {
    throw new Error(`Some records in ${target.title} have no saved id yet. Change any record there first, then link to it.`)
  }
  return joinRecordLinks(ids)
}

/** Whether a field takes text someone typed. A link is picked, and a total is
 *  worked out, so a typed title would be read as a row id or written over. */
export function takesText(field: DbField): boolean {
  return field.type !== 'relation' && field.type !== 'rollup'
}

// ---------------------------------------------------------------------------
// Finding the other databases
// ---------------------------------------------------------------------------

export interface LinkTargetReader {
  /** The schema as stored, or null when there is none. Must never write. */
  readSchema(csvPath: string): Promise<DatabaseSidecar | null>
  /** Every database of the vault that is not in Trash. */
  list(): Promise<DatabaseSummary[]>
}

/**
 * Check where each `relation` field points, and follow a database that was
 * renamed or moved: it kept its `idFieldId`, which the field remembers. Nothing
 * is written. The corrected path stays in memory until this database is next
 * saved, because opening a database never changes it. A doc without links comes
 * back as it is, and costs no read.
 */
export async function findLinkedDatabases(doc: DatabaseDoc, reader: LinkTargetReader): Promise<DatabaseDoc> {
  if (!doc.fields.some((field) => field.type === 'relation')) return doc
  let listing: Promise<DatabaseSummary[]> | undefined
  const list = (): Promise<DatabaseSummary[]> => (listing ??= reader.list())
  const schemas = new Map<string, Promise<DatabaseSidecar | null>>()
  const schema = (csvPath: string): Promise<DatabaseSidecar | null> => {
    let read = schemas.get(csvPath)
    if (!read) schemas.set(csvPath, (read = csvPath === doc.path ? Promise.resolve(doc) : reader.readSchema(csvPath)))
    return read
  }
  const missing = new Set<string>()
  const unready = new Set<string>()
  let moved = false

  const fields: DbField[] = []
  for (const field of doc.fields) {
    const relation = relationOf(field)
    if (!relation) {
      fields.push(field)
      continue
    }
    try {
      const here = csvPathForFormDir(relation.database)
      const found = await schema(here)
      if (found && (!relation.key || found.idFieldId === relation.key)) {
        fields.push(field)
        continue
      }
      const all = await list()
      const elsewhere = relation.key ? await databaseKeyed(relation.key, all, schema) : null
      if (elsewhere) {
        moved = true
        fields.push({ ...field, relation: { ...field.relation!, database: formDirFromCsvPath(elsewhere)! } })
        continue
      }
      // Here, under another key: its schema.json was deleted and made again,
      // and its rows kept their ids.
      if (!found) (all.some(({ path }) => path === here) ? unready : missing).add(relation.database)
    } catch {
      // Out of reach (a server that does not answer, a damaged schema.json).
      // Saying "missing" would turn good totals into errors.
    }
    fields.push(field)
  }
  return {
    ...doc,
    ...(moved ? { fields, linksMoved: true } : {}),
    ...(missing.size > 0 ? { linksMissing: [...missing] } : {}),
    ...(unready.size > 0 ? { linksUnready: [...unready] } : {})
  }
}

/** The one database whose id field is `key`. Two are a copied folder, and no
 *  guess between them is safe, not even where one is the database that links:
 *  it may have meant itself or its copy. */
async function databaseKeyed(
  key: string,
  all: DatabaseSummary[],
  schema: (csvPath: string) => Promise<DatabaseSidecar | null>
): Promise<string | null> {
  const paths = all.map(({ path }) => path).filter((path) => formDirFromCsvPath(path))
  const keyed = await Promise.all(
    paths.map((path) => schema(path).then((found) => found?.idFieldId === key, () => false))
  )
  const matches = paths.filter((_, i) => keyed[i])
  return matches.length === 1 ? matches[0] : null
}

/**
 * Read the databases `doc` needs, and those they need, each once. One that
 * cannot be read is left out, and what depends on it stays as last saved.
 */
export async function loadLinkedDatabases(
  doc: DatabaseDoc,
  open: (csvPath: string) => Promise<DatabaseDoc | null | undefined>,
  known: Record<string, DatabaseDoc> = {}
): Promise<Record<string, DatabaseDoc>> {
  const loaded: Record<string, DatabaseDoc> = { [doc.path]: doc }
  const asked = new Set([doc.path])
  let wave: DatabaseDoc[] = [doc]
  while (wave.length > 0) {
    const paths = new Set<string>()
    for (const from of wave) {
      const closed = new Set([...(from.linksMissing ?? []), ...(from.linksUnready ?? [])].map(csvPathForFormDir))
      for (const path of linkedCsvPaths(from, from !== doc)) {
        if (!asked.has(path) && !closed.has(path)) paths.add(path)
      }
    }
    for (const path of paths) asked.add(path)
    const docs = await Promise.all(
      [...paths].map((path) => known[path] ?? open(path).catch(() => undefined))
    )
    wave = docs.filter((found): found is DatabaseDoc => !!found)
    for (const found of wave) loaded[found.path] = found
  }
  return loaded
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

/** Hand over databases that are already read. */
export function linkedDatabasesFrom(docs: Record<string, DatabaseDoc>): LinkedDatabases {
  let missing: Set<string> | undefined
  return (csvPath) => {
    if (Object.prototype.hasOwnProperty.call(docs, csvPath)) return docs[csvPath]
    missing ??= new Set(Object.values(docs).flatMap((doc) => doc.linksMissing ?? []).map(csvPathForFormDir))
    return missing.has(csvPath) ? 'missing' : undefined
  }
}
