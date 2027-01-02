/**
 * Tools for ZenNotes databases: `.base` folders holding rows in `data.csv` and
 * field types and views in `schema.json`. They read records and change them the
 * way the app's grid does, so a value lands in its cell as the UI would store
 * it, through the vault's own database operations (@shared/database-ops). A
 * scope shares a database when it shares its folder. The Go `zn mcp` has the
 * same tools (ZenNotes/tui internal/mcp), and both answer the shared fixture
 * packages/bridge-contract/fixtures/mcp-scope.json.
 */

import {
  groupField,
  isSelectType,
  VALUELESS_FILTERS,
  viewFields,
  withWholeViews
} from '@shared/database-design'
import {
  addRowInView,
  composePageBody,
  ensureSelectOption,
  formulaReplaced,
  recordTitle,
  setCell
} from '@shared/database-records'
import { recalcDatabase, showFormula, takesFormulas } from '@shared/database-formulas'
import {
  linkCellFor,
  linkedCsvPath,
  linkedDatabasesFrom,
  linkedRecords,
  loadLinkedDatabases,
  noLinkedDatabases,
  rollupOf,
  type LinkedDatabases
} from '@shared/database-relations'
import {
  isCheckboxTrue,
  joinMultiSelect,
  joinNoteLinks,
  noteCellLinks,
  splitMultiSelect,
  splitNoteLinks
} from '@shared/database-transforms'
import {
  formDirContaining,
  formDirFromCsvPath,
  formTitleFromCsvPath,
  type DatabaseDoc,
  type DbField,
  type DbRow,
  type DbView
} from '@shared/databases'
import { compareMcpScopePaths, foldMcpScopePath } from '@shared/mcp-scope'
import { resolveFolderPath } from '@shared/system-folder-paths'
import { parseFrontmatter } from '@shared/template-files'
import type { VaultBackend } from '../cli/backend.js'
import { noteTurn, oneAtATime } from './note-turns.js'
import { databaseAccess, type DatabaseAccess } from './scoped-backend.js'
import {
  optionalBoolean,
  optionalNumber,
  optionalString,
  requireString,
  type ToolDef
} from './tool-support.js'
import { isValidIsoDate } from './work-tools.js'

/* ---------- Finding a database ------------------------------------------ */

export interface Database {
  title: string
  path: string
}

/**
 * The databases a call can reach, by path. One in the trash is none: trashing
 * a record page brings its `.base` folder along, which would otherwise list as
 * a second database of the same name.
 */
async function reachableDatabases(access: DatabaseAccess): Promise<Database[]> {
  const [all, layout] = await Promise.all([access.ops.listDatabases(), access.vault.vaultLayout()])
  const trash = resolveFolderPath('trash', layout.systemFolderPaths).toLowerCase()
  const out: Database[] = []
  for (const db of all) {
    const dir = formDirFromCsvPath(db.path)
    if (!dir) continue
    const lower = dir.toLowerCase()
    if (lower === trash || lower.startsWith(`${trash}/`)) continue
    if (access.visible(dir)) out.push({ title: db.title, path: db.path })
  }
  return out.sort((a, b) => compareMcpScopePaths(a.path, b.path))
}

/** A client's `database`: a listed path, its `.base` folder, or a title. A
 *  hidden database answers as a missing one. */
export async function findDatabase(access: DatabaseAccess, ref: string): Promise<Database> {
  const all = await reachableDatabases(access)
  const norm = ref.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const hit =
    all.find((db) => db.path === norm) ?? all.find((db) => formDirFromCsvPath(db.path) === norm)
  if (hit) return hit
  const titled = all.filter((db) => db.title.toLowerCase() === ref.toLowerCase())
  if (titled.length === 1) return titled[0]
  if (titled.length > 1) {
    throw new Error(`"${ref}" names more than one database. Use its path from list_databases.`)
  }
  throw new Error(
    `No database matches "${ref}". Call list_databases to see the databases you can reach.`
  )
}

/** Opens a database the app has opened before. One it has not would get a
 *  schema inferred and written by openDatabase, a write no call asked for. */
export async function openDatabase(access: DatabaseAccess, db: Database): Promise<DatabaseDoc> {
  if (!(await access.ops.readDatabaseSchema(db.path))) {
    throw new Error(`${db.title} has no schema yet. Open it in ZenNotes once, then try again.`)
  }
  return await access.ops.openDatabase(db.path)
}

/**
 * A database with what its links reach: `links(doc)` names the records it links
 * to and works out its totals, for the doc as it stands after a change too. A
 * linked database this client cannot see is as good as unread: its records are
 * ids without titles, and a total over it stays as the app last saved it.
 */
interface Linked {
  doc: DatabaseDoc
  links: (doc: DatabaseDoc) => LinkedDatabases
}

export async function openLinked(access: DatabaseAccess, db: Database): Promise<Linked> {
  const doc = await openDatabase(access, db)
  const loaded = await loadLinkedDatabases(doc, async (csvPath) =>
    access.visible(formDirFromCsvPath(csvPath) ?? csvPath) ? await access.ops.openDatabase(csvPath) : null
  )
  const links = (current: DatabaseDoc): LinkedDatabases =>
    linkedDatabasesFrom({ ...loaded, [doc.path]: current })
  return { doc: recalcDatabase(doc, new Date(), links(doc)), links }
}

function findRecord(doc: DatabaseDoc, db: Database, id: string): DbRow {
  const row = doc.rows.find((r) => r.id === id)
  if (!row) throw new Error(`No record with id "${id}" in ${db.title}.`)
  return row
}

/* ---------- Reading values ---------------------------------------------- */

export const NUMBER_RE = /^-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/

/** A cell as JSON, by its field's type. */
function readValue(field: DbField, cell: string, links: LinkedDatabases): unknown {
  switch (field.type) {
    case 'relation':
      // No title: the record, or its database, is gone or not shared.
      return linkedRecords(field, cell, links).map(({ id, title }) => (title === null ? { id } : { id, title }))
    case 'rollup':
    case 'number': {
      const trimmed = cell.trim()
      if (!trimmed) return null
      const n = Number(trimmed)
      return NUMBER_RE.test(trimmed) && Number.isFinite(n) ? n : cell
    }
    case 'checkbox':
      return isCheckboxTrue(cell)
    case 'multiSelect':
      return splitMultiSelect(cell)
    case 'note':
      return splitNoteLinks(cell)[0] ?? null
    case 'noteMulti':
      return splitNoteLinks(cell)
    default:
      return cell
  }
}

function recordOf(
  doc: DatabaseDoc,
  row: DbRow,
  access: DatabaseAccess,
  links: LinkedDatabases
): Record<string, unknown> {
  const values: Record<string, unknown> = {}
  for (const field of doc.fields) {
    if (field.id === doc.idFieldId) continue
    values[field.name] = readValue(field, row.cells[field.id] ?? '', links)
  }
  const page = doc.pages?.[row.id]
  return {
    id: row.id,
    title: recordTitle(doc, row, links),
    values,
    ...(page && access.visible(page) ? { page } : {})
  }
}

function viewOf(doc: DatabaseDoc, view: DbView): Record<string, unknown> {
  const name = (id: string): string => doc.fields.find((f) => f.id === id)?.name ?? id
  const group = view.type === 'board' ? groupField(doc, view) : undefined
  return {
    id: view.id,
    name: view.name,
    type: view.type,
    fields: viewFields(doc, view).map((f) => f.name),
    filters: view.filters.map((f) => ({
      field: name(f.fieldId),
      op: f.op,
      ...(VALUELESS_FILTERS.has(f.op) ? {} : { value: f.value ?? '' })
    })),
    match: view.filterConjunction === 'or' ? 'any' : 'all',
    sorts: view.sorts.map((s) => ({ field: name(s.fieldId), direction: s.direction })),
    ...(group ? { groupBy: group.name } : {})
  }
}

/** A database as describe_database answers it, in the words update_database takes. */
export function describeDatabase(
  opened: DatabaseDoc,
  links: LinkedDatabases = noLinkedDatabases
): Record<string, unknown> {
  const doc = withWholeViews(opened)
  const fields = doc.fields.filter((f) => f.id !== doc.idFieldId)
  return {
    title: doc.title,
    path: doc.path,
    rowCount: doc.rows.length,
    titleField: fields[0]?.name ?? null,
    fields: fields.map((f) => {
      const options = f.options ?? []
      const colors = options.filter((o) => o.color).map((o) => [o.value, o.color])
      return {
        id: f.id,
        name: f.name,
        type: f.type,
        // Its cells work themselves out; setting one replaces the formula there.
        ...(f.formula && takesFormulas(doc, f) ? { formula: showFormula(f.formula, doc.fields) } : {}),
        // Options drawn from notes are not listed: the folder or tag they
        // come from may be one this client cannot see.
        ...(!isSelectType(f.type)
          ? {}
          : f.optionsSource
            ? { optionsFrom: f.optionsSource.kind }
            : {
                options: options.map((o) => o.value),
                ...(colors.length > 0 ? { optionColors: Object.fromEntries(colors) } : {})
              }),
        ...describeLinks(doc, f, links)
      }
    }),
    views: doc.views.map((v) => viewOf(doc, v))
  }
}

/* ---------- Writing values ---------------------------------------------- */

export const CHECKBOX_FALSE = new Set(['false', '0', 'no', 'unchecked', ''])

/** A value as an error names it: a string as written, anything else as JSON. */
export function shown(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value)
}

/** A string as it is, a number or boolean as its JSON text. */
function scalarText(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value)
}

/** One item of a list, which must itself be one value. */
function itemText(field: DbField, item: unknown): string {
  if (item === null) return ''
  if (Array.isArray(item)) throw new Error(`${field.name} takes one value, not a list.`)
  if (typeof item === 'object') throw new Error(`${field.name} takes one value, not an object.`)
  return scalarText(item)
}

type NoteLink = ReturnType<typeof noteCellLinks>[number]

/** What a note link holds, from `[[Target]]` or a bare title or path, either with
 *  the text to show after a bar (`Target|text`, which a Markdown table writes as
 *  `Target\|text`). What a link cannot hold would break the cell it is written
 *  into. Reads answer with targets alone, so a target without a bar takes the
 *  text its link shows in `held`, the cell's links that no value has taken yet;
 *  `Target|` takes that text off. */
function noteLinkText(field: DbField, raw: string, held: NoteLink[], shownAs: string = raw): string {
  let text = raw.trim()
  const wrapped = /^\[\[([\s\S]*)\]\]$/.exec(text)
  if (wrapped) text = wrapped[1].trim()
  const bar = text.indexOf('|')
  const target = (bar < 0 ? text : text.slice(0, bar).replace(/\\$/, '')).trim()
  let label = bar < 0 ? '' : text.slice(bar + 1).trim()
  if (/[[\]\r\n]/.test(text) || (!target && bar >= 0)) {
    throw new Error(`${field.name} takes note titles or paths, not "${shownAs}".`)
  }
  const at = held.findIndex((link) => link.target === target)
  if (at >= 0) {
    const [link] = held.splice(at, 1)
    if (bar < 0) label = link.label ?? ''
  }
  return label ? `${target}|${label}` : target
}

/** A select option as the grid makes one: trimmed, no commas. */
export function optionValue(raw: string): string {
  return raw.replace(/,/g, ' ').trim()
}

/** The cell for Record links: each item an id, a title only one record has, or
 *  an object with the `id`, as list_records gives them. */
function linkCell(field: DbField, value: unknown, links: LinkedDatabases): string {
  const items = value === null ? [] : Array.isArray(value) ? value : [value]
  const refs = items.map((item) => {
    const given = item !== null && typeof item === 'object' && !Array.isArray(item) ? (item as { id?: unknown }).id : item
    if (typeof given === 'string' || typeof given === 'number') return String(given)
    throw new Error(`${field.name} takes record ids or titles, not "${shown(item)}".`)
  })
  return linkCellFor(field, refs, links)
}

/** The cell a value is stored as, and the options it needs. Mirrors the
 *  write rules of the shared contract, type by type. `links` are the databases
 *  its records link to, and `current` is the cell it replaces. */
export function cellFor(
  field: DbField,
  value: unknown,
  links: LinkedDatabases = noLinkedDatabases,
  current = ''
): { cell: string; options?: string[] } {
  const name = field.name
  if (field.type === 'relation') return { cell: linkCell(field, value, links) }
  if (field.type === 'rollup') throw new Error(`${name} is a linked total. It works itself out and cannot be set.`)
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    throw new Error(`${name} takes one value, not an object.`)
  }
  const takesList = field.type === 'multiSelect' || field.type === 'note' || field.type === 'noteMulti'
  if (Array.isArray(value) && !takesList) throw new Error(`${name} takes one value, not a list.`)
  switch (field.type) {
    case 'number': {
      if (value === null) return { cell: '' }
      if (typeof value === 'number') return { cell: JSON.stringify(value) }
      if (typeof value === 'string') {
        const trimmed = value.trim()
        if (!trimmed || NUMBER_RE.test(trimmed)) return { cell: trimmed }
      }
      throw new Error(`${name} takes a number, not "${shown(value)}".`)
    }
    case 'checkbox': {
      if (value === null) return { cell: 'false' }
      if (typeof value === 'boolean') return { cell: String(value) }
      if (typeof value === 'string') {
        if (isCheckboxTrue(value)) return { cell: 'true' }
        if (CHECKBOX_FALSE.has(value.trim().toLowerCase())) return { cell: 'false' }
      }
      throw new Error(`${name} takes true or false, not "${shown(value)}".`)
    }
    case 'date': {
      if (value === null || value === '') return { cell: '' }
      if (typeof value === 'string' && isValidIsoDate(value)) return { cell: value }
      throw new Error(`${name} takes a date as YYYY-MM-DD, not "${shown(value)}".`)
    }
    case 'select': {
      const option = value === null ? '' : optionValue(scalarText(value))
      return { cell: option, options: option ? [option] : [] }
    }
    case 'multiSelect': {
      const items =
        value === null
          ? []
          : Array.isArray(value)
            ? value.map((item) => itemText(field, item))
            : scalarText(value).split(',')
      const options: string[] = []
      for (const item of items) {
        const option = optionValue(item)
        if (option && !options.includes(option)) options.push(option)
      }
      return { cell: joinMultiSelect(options), options }
    }
    case 'note': {
      if (Array.isArray(value) && value.length > 1) {
        throw new Error(`${name} takes one note link, not ${value.length}.`)
      }
      const raw = value === null ? '' : Array.isArray(value) ? itemText(field, value[0] ?? null) : scalarText(value)
      const link = noteLinkText(field, raw, noteCellLinks(current))
      return { cell: link ? joinNoteLinks([link]) : '' }
    }
    case 'noteMulti': {
      let links: string[]
      const held = noteCellLinks(current)
      if (value === null) links = []
      else if (Array.isArray(value)) {
        links = value.map((item) => {
          const raw = itemText(field, item)
          return noteLinkText(field, raw, held)
        })
      } else {
        const text = scalarText(value)
        if (text.includes('[[')) {
          // A cell's own spelling: links, and nothing else between them.
          const inner: string[] = []
          const rest = text.replace(/\[\[([\s\S]*?)\]\]/g, (_, link: string) => {
            inner.push(link)
            return ' '
          })
          if (rest.trim()) throw new Error(`${name} takes note titles or paths, not "${text}".`)
          links = inner.map((link) => noteLinkText(field, link, held, text))
        } else {
          // `A|a, B|b` is two links, which only a list can say.
          if (text.indexOf('|') !== text.lastIndexOf('|')) {
            throw new Error(`${name} takes note titles or paths, not "${text}".`)
          }
          links = [noteLinkText(field, text, held)]
        }
      }
      return { cell: joinNoteLinks(links.filter(Boolean)) }
    }
    default:
      return { cell: value === null ? '' : scalarText(value) }
  }
}

/** A field by name (case ignored) or id. The id field names the row, which
 *  pages and views point at, so it stays as it is. */
function fieldFor(doc: DatabaseDoc, db: Database, key: string): DbField {
  const field = findField(doc, db.title, key)
  if (field.id === doc.idFieldId) throw new Error('The id field cannot be set.')
  return field
}

/** The field a client's key names: its exact name, its name in any case, else its id.
 *  A name two fields share is not guessed at. */
export function findField(doc: DatabaseDoc, title: string, key: string): DbField {
  const lower = key.toLowerCase()
  const named = doc.fields.filter((f) => f.name.toLowerCase() === lower)
  const exact = named.filter((f) => f.name === key)
  const field =
    exact.length === 1
      ? exact[0]
      : named.length === 1
        ? named[0]
        : doc.fields.find((f) => f.id === key)
  if (!field && named.length > 1) {
    throw new Error(
      `"${key}" names more than one field of ${title}. Use its id from describe_database.`
    )
  }
  if (!field) {
    const names = doc.fields.filter((f) => f.id !== doc.idFieldId).map((f) => f.name)
    throw new Error(`No field named "${key}" in ${title}. Fields: ${names.join(', ')}`)
  }
  return field
}

/** Every value is checked before any is applied, so a bad one writes nothing.
 *  An option a value needs is made, as the grid makes it. */
function applyValues(
  doc: DatabaseDoc,
  db: Database,
  rowId: string,
  values: Record<string, unknown>,
  links: LinkedDatabases
): { doc: DatabaseDoc; schemaChanged: boolean } {
  const row = findRecord(doc, db, rowId)
  const changes = Object.entries(values).map(([key, value]) => {
    const field = fieldFor(doc, db, key)
    return { field, ...cellFor(field, value, links, row.cells[field.id]) }
  })
  let next = doc
  // A linked database found where it was moved to is recorded with the change.
  let schemaChanged = !!doc.linksMoved
  for (const change of changes) {
    for (const option of change.options ?? []) {
      const before = next
      next = ensureSelectOption(next, change.field.id, option)
      if (next !== before) schemaChanged = true
    }
    const before = next
    next = setCell(next, rowId, change.field.id, change.cell)
    // A value typed over a formula takes its place, which the schema records.
    if (formulaReplaced(before, next)) schemaChanged = true
  }
  return { doc: next, schemaChanged }
}

/** Rows alone when only cells changed, else the schema with them. */
async function persist(
  access: DatabaseAccess,
  db: Database,
  doc: DatabaseDoc,
  schemaChanged: boolean
): Promise<DatabaseDoc> {
  if (!schemaChanged) return await access.ops.writeDatabaseRows(db.path, doc.rows)
  const { path: _path, title: _title, rows, pageHasContent: _flags, ...sidecar } = doc
  return await access.ops.writeDatabaseSchema(db.path, sidecar, rows)
}

/* ---------- Turns ------------------------------------------------------- */

/** One database's writes take turns, as one note's do: each reads the rows and
 *  writes them back whole. */
export function databaseTurn<T>(backend: VaultBackend, db: Database, run: () => Promise<T>): Promise<T> {
  const dir = formDirFromCsvPath(db.path) ?? db.path
  if (backend.kind === 'local') return noteTurn(backend.root, dir, run)
  return oneAtATime(`${backend.label}\u0000${foldMcpScopePath(dir)}`, run)
}

/** A record page is a note, so its rewrite waits for the note tools' edits. */
function pageTurn<T>(backend: VaultBackend, page: string, run: () => Promise<T>): Promise<T> {
  return backend.kind === 'local' ? noteTurn(backend.root, page, run) : run()
}

/** A mapping written by hand can lead out of the database's folder. */
export const leavesFolder = (page: string): boolean => page.split('/').includes('..')

/** A page's frontmatter mirrors its row, and its body stays. False when the
 *  page is gone or out of reach, or when `compose` leaves it as it is. */
export async function mirrorPage(
  access: DatabaseAccess,
  backend: VaultBackend,
  doc: DatabaseDoc,
  row: DbRow,
  page: string,
  links: LinkedDatabases,
  compose: (text: string) => string | null = (text) =>
    composePageBody(doc, row, parseFrontmatter(text).body, links, text)
): Promise<boolean> {
  if (!access.writablePage(page) || leavesFolder(page)) return false
  return await pageTurn(backend, page, async () => {
    let text: string
    try {
      text = (await access.vault.readNote(page)).body
    } catch {
      return false
    }
    const next = compose(text)
    if (next === null) return false
    if (next !== text) await access.vault.writeNote(page, next)
    return true
  })
}

/* ---------- Arguments --------------------------------------------------- */

function wholeNumber(
  args: Record<string, unknown>,
  key: string,
  ok: (n: number) => boolean,
  refusal: string
): number | undefined {
  const value = optionalNumber(args, key)
  if (value !== undefined && (!Number.isInteger(value) || !ok(value))) throw new Error(refusal)
  return value
}

function valuesArg(args: Record<string, unknown>, required: boolean): Record<string, unknown> {
  const values = args.values
  if (values == null) {
    if (required) throw new Error('Give values to change.')
    return {}
  }
  if (typeof values !== 'object' || Array.isArray(values)) {
    throw new Error('values must be an object keyed by field name or id')
  }
  if (required && Object.keys(values).length === 0) throw new Error('Give values to change.')
  return values as Record<string, unknown>
}

export const DATABASE_ARG = {
  type: 'string',
  description:
    'The database: its `path` from list_databases, its `.base` folder, or its title.'
} as const

/** What a relation or rollup field is set up to do. A linked database this
 *  client cannot see is not named, nor are its fields. */
function describeLinks(doc: DatabaseDoc, field: DbField, links: LinkedDatabases): Record<string, unknown> {
  const reached = (relation: DbField | undefined): DatabaseDoc | null => {
    const csvPath = relation ? linkedCsvPath(relation) : null
    const target = csvPath ? links(csvPath) : undefined
    return target && target !== 'missing' ? target : null
  }
  if (field.type === 'relation') {
    const target = reached(field)
    return { linksTo: target ? { title: formTitleFromCsvPath(target.path), path: target.path } : null }
  }
  const rollup = rollupOf(field)
  if (!rollup) return {}
  const relation = doc.fields.find((f) => f.id === rollup.relation)
  const source = reached(relation)?.fields.find((f) => f.id === rollup.field)
  return {
    totals: {
      total: rollup.total,
      through: relation?.name ?? null,
      ...(rollup.total === 'count' ? {} : { field: source?.name ?? null })
    }
  }
}

/* ---------- Tools ------------------------------------------------------- */

export const DATABASE_TOOLS: ToolDef[] = [
  {
    schema: {
      name: 'list_databases',
      description:
        'List the ZenNotes databases in the vault: `.base` folders, each holding rows in `data.csv` and field types and views in `schema.json`. Returns `title` and `path` for each, sorted by path. Pass either as `database` to the other database tools.',
      inputSchema: { type: 'object', properties: {} }
    },
    handler: async (_args, backend) => await reachableDatabases(await databaseAccess(backend, 'read'))
  },
  {
    schema: {
      name: 'describe_database',
      description:
        "Describe a database: its row count, its title field (the first field, which names each record), every field with its id, name and type (text, number, checkbox, date, select, multiSelect, note, noteMulti, relation, rollup), a select field's options or where it draws them from, the database a relation field links to, what a rollup field totals, and its views with the fields they show, their filters and their sorts. Call this before create_record or update_record so each value fits its field's type, and before update_database, which takes the same names.",
      inputSchema: {
        type: 'object',
        properties: { database: DATABASE_ARG },
        required: ['database']
      }
    },
    handler: async (args, backend) => {
      const ref = requireString(args, 'database')
      const access = await databaseAccess(backend, 'read')
      const db = await findDatabase(access, ref)
      const { doc, links } = await openLinked(access, db)
      return describeDatabase(doc, links(doc))
    }
  },
  {
    schema: {
      name: 'list_records',
      description:
        "List a database's records in row order. Each record has its `id` (stable: use it to address the record), its `title`, its `values` keyed by field name, and `page`, the record's page note, when it has one. Values come typed: numbers as numbers, checkboxes as booleans, multiSelect and noteMulti as arrays, a note field as one target or null, a relation field as a list of the linked records, each with its `id` and, when you can reach it, its `title`, a rollup as the total it works out.",
      inputSchema: {
        type: 'object',
        properties: {
          database: DATABASE_ARG,
          limit: { type: 'number', description: 'At most this many records, 1 to 1000. Default 200.' },
          offset: { type: 'number', description: 'Skip this many records first. Default 0.' }
        },
        required: ['database']
      }
    },
    handler: async (args, backend) => {
      const ref = requireString(args, 'database')
      const limit =
        wholeNumber(args, 'limit', (n) => n >= 1 && n <= 1000, 'limit must be a whole number from 1 to 1000') ??
        200
      const offset =
        wholeNumber(args, 'offset', (n) => n >= 0, 'offset must be a whole number, 0 or more') ?? 0
      const access = await databaseAccess(backend, 'read')
      const db = await findDatabase(access, ref)
      const { doc, links } = await openLinked(access, db)
      const reach = links(doc)
      return {
        database: db.path,
        total: doc.rows.length,
        offset,
        records: doc.rows.slice(offset, offset + limit).map((row) => recordOf(doc, row, access, reach))
      }
    }
  },
  {
    schema: {
      name: 'read_record',
      description: 'Read one record of a database by its `id`.',
      inputSchema: {
        type: 'object',
        properties: {
          database: DATABASE_ARG,
          id: { type: 'string', description: 'The record id from list_records.' }
        },
        required: ['database', 'id']
      }
    },
    handler: async (args, backend) => {
      const ref = requireString(args, 'database')
      const id = requireString(args, 'id')
      const access = await databaseAccess(backend, 'read')
      const db = await findDatabase(access, ref)
      const { doc, links } = await openLinked(access, db)
      return recordOf(doc, findRecord(doc, db, id), access, links(doc))
    }
  },
  {
    schema: {
      name: 'create_record',
      description:
        "Add a record to a database, as the app's + Row does, and return it. `values` is keyed by field name or id; each value must fit its field's type (see describe_database): text as a string, number as a number, checkbox as true or false, date as YYYY-MM-DD, select as one value (a new one becomes an option), multiSelect as a list, note as one note title or path (`Title|text` shows other text), noteMulti as a list of them, relation as a list of record ids, or titles only one record has, from the database it links to. A rollup works itself out and cannot be set. `page: true`, or a `body`, also creates the record's page note.",
      inputSchema: {
        type: 'object',
        properties: {
          database: DATABASE_ARG,
          values: {
            type: 'object',
            description: 'Field name or id to value.',
            additionalProperties: true
          },
          page: { type: 'boolean', description: "Also create the record's page note." },
          body: {
            type: 'string',
            description: "Markdown for the record's page note, under its title. Creates the page."
          }
        },
        required: ['database']
      }
    },
    handler: async (args, backend) => {
      const ref = requireString(args, 'database')
      const values = valuesArg(args, false)
      const wantPage = optionalBoolean(args, 'page') ?? false
      const body = optionalString(args, 'body')
      const access = await databaseAccess(backend, 'write')
      const db = await findDatabase(access, ref)
      return await databaseTurn(backend, db, async () => {
        const { doc: opened, links } = await openLinked(access, db)
        // A view with picks takes the new row in, or it would vanish from it.
        const added = addRowInView(opened, opened.activeViewId)
        const applied = applyValues(added.doc, db, added.rowId, values, links(added.doc))
        // A page written below mirrors the row, its formulas' results included.
        let doc = recalcDatabase(applied.doc, new Date(), links(applied.doc))
        let schemaChanged = applied.schemaChanged || added.picksChanged
        if (wantPage || body !== undefined) {
          const row = doc.rows.find((r) => r.id === added.rowId)!
          const title = recordTitle(doc, row, links(doc))
          await access.refuseHiddenPage(
            formDirFromCsvPath(db.path)!,
            (title.trim() || 'Untitled').replace(/[\\/]/g, '-')
          )
          const page = await access.ops.createRecordPage(
            db.path,
            title,
            composePageBody(doc, row, `# ${title}\n\n${body ? `${body}\n` : ''}`, links(doc))
          )
          doc = { ...doc, pages: { ...(doc.pages ?? {}), [row.id]: page } }
          schemaChanged = true
        }
        doc = await persist(access, db, doc, schemaChanged)
        return recordOf(doc, findRecord(doc, db, added.rowId), access, links(doc))
      })
    }
  },
  {
    schema: {
      name: 'update_record',
      description:
        "Change some values of a record and return it. `values` is keyed by field name or id, typed as for create_record; `null` clears a value. Note links are read as titles alone: one you write back keeps the text it shows, and `Title|` removes that text. The record's page note, if it has one, gets its properties updated and keeps its text.",
      inputSchema: {
        type: 'object',
        properties: {
          database: DATABASE_ARG,
          id: { type: 'string', description: 'The record id from list_records.' },
          values: {
            type: 'object',
            description: 'Field name or id to value.',
            additionalProperties: true
          }
        },
        required: ['database', 'id', 'values']
      }
    },
    handler: async (args, backend) => {
      const ref = requireString(args, 'database')
      const id = requireString(args, 'id')
      const values = valuesArg(args, true)
      const access = await databaseAccess(backend, 'write')
      const db = await findDatabase(access, ref)
      return await databaseTurn(backend, db, async () => {
        const { doc: opened, links } = await openLinked(access, db)
        const row = findRecord(opened, db, id)
        const applied = applyValues(opened, db, row.id, values, links(opened))
        const worked = recalcDatabase(applied.doc, new Date(), links(applied.doc))
        const doc = await persist(access, db, worked, applied.schemaChanged)
        const updated = findRecord(doc, db, row.id)
        const page = doc.pages?.[row.id]
        if (page) await mirrorPage(access, backend, doc, updated, page, links(doc))
        return recordOf(doc, updated, access, links(doc))
      })
    }
  },
  {
    schema: {
      name: 'delete_record',
      description:
        "Delete a record, as the app's Delete row does. Its page note, if only this record used it, keeps the record's properties and stays as a note of its own; `trashPage: true` moves it to the trash instead.",
      inputSchema: {
        type: 'object',
        properties: {
          database: DATABASE_ARG,
          id: { type: 'string', description: 'The record id from list_records.' },
          trashPage: {
            type: 'boolean',
            description: "Also move the record's page note to the trash. Default false."
          }
        },
        required: ['database', 'id']
      }
    },
    handler: async (args, backend) => {
      const ref = requireString(args, 'database')
      const id = requireString(args, 'id')
      const trashPage = optionalBoolean(args, 'trashPage') ?? false
      const access = await databaseAccess(backend, 'write')
      const db = await findDatabase(access, ref)
      return await databaseTurn(backend, db, async () => {
        const { doc, links } = await openLinked(access, db)
        const row = findRecord(doc, db, id)
        const page = doc.pages?.[row.id]
        const pages = { ...(doc.pages ?? {}) }
        delete pages[row.id]
        // Only a page of this database that no other row maps is this row's
        // alone to change: a hand-edited mapping can point anywhere.
        const own =
          !!page &&
          formDirContaining(page) === formDirFromCsvPath(db.path) &&
          !Object.values(pages).includes(page)
        // The page keeps the row's properties while the row still exists, so
        // a failure leaves both.
        const standing = own && (await mirrorPage(access, backend, doc, row, page, links(doc)))
        // One schema write takes the row, its mapping and (left out here, as
        // it is never stored) its pageHasContent flag.
        const { path: _path, title: _title, rows, pageHasContent: _flags, ...sidecar } = doc
        const left = { ...doc, rows: rows.filter((r) => r.id !== row.id) }
        await access.ops.writeDatabaseSchema(
          db.path,
          { ...sidecar, pages },
          recalcDatabase(left, new Date(), links(left)).rows
        )
        let pageTrashed = false
        if (trashPage && standing) {
          await pageTurn(backend, page, async () => {
            try {
              await access.vault.moveToTrash(page)
            } catch (err) {
              const why = err instanceof Error ? err.message : String(err)
              throw new Error(`The record is deleted, but its page could not move to the trash: ${why}`)
            }
          })
          pageTrashed = true
        }
        return {
          deleted: row.id,
          ...(page && access.visible(page) ? { page } : {}),
          pageTrashed
        }
      })
    }
  }
]
