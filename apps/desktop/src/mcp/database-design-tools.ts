/**
 * The tools that shape a database (ZenNotes/znserver#134): create one, and change its
 * fields and views. A call is checked and applied in memory and written once, so one
 * that is refused writes nothing. The Go `zn mcp` has the same tools (ZenNotes/tui
 * internal/mcp/database_design.go), held to the same answers by the shared fixture
 * packages/bridge-contract/fixtures/mcp-scope.json.
 */

import {
  addDesignField,
  addDesignView,
  circularFields,
  deleteDesignField,
  FIELD_TYPES,
  FILTER_OPS,
  formulaReaders,
  groupField,
  isFieldType,
  isLinkedType,
  isSelectType,
  OPTION_COLORS,
  optionUses,
  removeDesignView,
  renameDesignField,
  retypeDesignField,
  setDesignOptions,
  setViewFields,
  VALUELESS_FILTERS,
  pageAfterDesign,
  pageProperties,
  takenProperty,
  totalReaders,
  withView,
  withWholeViews
} from '@shared/database-design'
import { initialDatabaseContents } from '@shared/database-csv'
import {
  cellFormula,
  formulaProblem,
  recalcDatabase,
  setColumnFormula,
  storeFormula,
  takesFormulas
} from '@shared/database-formulas'
import { renameSelectOption, selectOptionNamed, setSelectOptionColor } from '@shared/database-records'
import { noLinkedDatabases, totalsDates, type LinkedDatabases } from '@shared/database-relations'
import { isCheckboxTrue, splitNoteLinks } from '@shared/database-transforms'
import {
  formDirContaining,
  formDirFromCsvPath,
  type DatabaseDoc,
  type DbField,
  type DbRow,
  type DbView,
  type DbViewType,
  type FieldType,
  type FilterOp,
  type FilterRule,
  type SortRule
} from '@shared/databases'
import { compareMcpScopePaths } from '@shared/mcp-scope'
import type { VaultBackend } from '../cli/backend.js'
import {
  cellFor,
  CHECKBOX_FALSE,
  DATABASE_ARG,
  databaseTurn,
  describeDatabase,
  findDatabase,
  findField,
  leavesFolder,
  mirrorPage,
  NUMBER_RE,
  openDatabase,
  openLinked,
  optionValue,
  shown,
  type Database
} from './database-tools.js'
import { oneAtATime } from './note-turns.js'
import { databaseAccess, type DatabaseAccess } from './scoped-backend.js'
import { optionalString, requireFolder, requireString, type ToolDef } from './tool-support.js'
import { isValidIsoDate } from './work-tools.js'

const FIELD_SETTINGS = ['field', 'name', 'type', 'options', 'optionColors', 'renameOptions', 'formula']
const VIEW_SETTINGS = ['view', 'name', 'type', 'fields', 'filters', 'match', 'sorts', 'groupBy']
const FILTER_SETTINGS = ['field', 'op', 'value']
const SORT_SETTINGS = ['field', 'direction']
const VIEW_TYPES: DbViewType[] = ['table', 'board']

/* ---------- Arguments --------------------------------------------------- */

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** One object of a list argument, with where it stands for errors. */
class Entry {
  constructor(
    readonly where: string,
    readonly values: Record<string, unknown>
  ) {}

  text(key: string): string | undefined {
    const value = this.values[key]
    if (value == null) return undefined
    if (typeof value !== 'string') throw new Error(`${this.where}.${key} must be a string`)
    return value
  }

  texts(key: string): string[] | undefined {
    const value = this.values[key]
    if (value == null) return undefined
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
      throw new Error(`${this.where}.${key} must be a list of strings`)
    }
    return value as string[]
  }

  object(key: string): Record<string, unknown> | undefined {
    const value = this.values[key]
    if (value == null) return undefined
    if (!isObject(value)) throw new Error(`${this.where}.${key} must be an object`)
    return value
  }

  /** Whether the entry gives anything besides what it changes. */
  changes(target: string): boolean {
    return Object.keys(this.values).some((key) => key !== target)
  }
}

const sortedKeys = (value: Record<string, unknown>): string[] =>
  Object.keys(value).sort(compareMcpScopePaths)

/** A list of objects that may hold only these settings. */
function entries(raw: unknown, where: string, settings: string[]): Entry[] {
  if (raw == null) return []
  if (!Array.isArray(raw)) throw new Error(`${where} must be a list of objects`)
  return raw.map((values: unknown, i) => {
    if (!isObject(values)) throw new Error(`${where} must be a list of objects`)
    const entry = new Entry(`${where}[${i}]`, values)
    const unknown = sortedKeys(values).find((key) => !settings.includes(key))
    if (unknown !== undefined) {
      throw new Error(
        `${entry.where} has an unknown setting "${unknown}". It takes: ${settings.join(', ')}`
      )
    }
    return entry
  })
}

/** A name as the app keeps one: trimmed, with something in it, on one line. */
function designName(raw: string, what: string): string {
  const name = raw.trim()
  if (!name) throw new Error(`A ${what} needs a name.`)
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new Error(`A ${what} name takes one line.`)
  return name
}

/* ---------- Applying changes -------------------------------------------- */

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** Refuses to touch a field of a type this version does not have: a newer one wrote
 *  it, and what its settings mean is not known here. */
function needKnown(field: DbField): void {
  if (isFieldType(field.type)) return
  throw new Error(
    `${field.name} is a "${String(field.type)}" field, a type this version of ZenNotes does not have, so it is left as it is.`
  )
}

function needOption(field: DbField, value: string): void {
  const options = (field.options ?? []).map((o) => o.value)
  if (options.includes(value)) return
  throw new Error(`${field.name} has no option "${value}". Options: ${options.join(', ')}`)
}

/** Whether a cell with something in it reads as a value of a type. */
function valueFits(type: FieldType, cell: string): boolean {
  switch (type) {
    case 'number':
      return NUMBER_RE.test(cell.trim())
    case 'checkbox':
      return isCheckboxTrue(cell) || CHECKBOX_FALSE.has(cell.trim().toLowerCase())
    case 'date':
      return isValidIsoDate(cell)
    case 'select':
      return !cell.includes(',')
    case 'note':
    case 'noteMulti': {
      const links = splitNoteLinks(cell).length
      return (
        links > 0 &&
        (links === 1 || type === 'noteMulti') &&
        cell.replace(/\[\[([\s\S]*?)\]\]/g, ' ').trim() === ''
      )
    }
    default:
      return true
  }
}

/** Applies a call's changes to a database in memory. */
class Designer {
  readonly notes: string[] = []

  constructor(
    public doc: DatabaseDoc,
    /** The view a new database begins with, which makes way for the views the call
     *  gives. */
    private readonly starter?: string,
    /** The databases its record links reach. */
    private readonly links: (doc: DatabaseDoc) => LinkedDatabases = () => noLinkedDatabases
  ) {}

  /** The views a client can name. */
  private views(): DbView[] {
    return this.doc.views.filter((v) => v.id !== this.starter)
  }

  private field(id: string): DbField {
    return this.doc.fields.find((f) => f.id === id)!
  }

  private view(id: string): DbView {
    return this.doc.views.find((v) => v.id === id)!
  }

  findView(key: string): DbView {
    const views = this.views()
    const named = views.filter((v) => sameName(v.name, key))
    const found = named.length === 1 ? named[0] : views.find((v) => v.id === key)
    if (found) return found
    if (named.length > 1) {
      throw new Error(`"${key}" names more than one view. Use its id from describe_database.`)
    }
    throw new Error(
      `No view named "${key}" in ${this.doc.title}. Views: ${views.map((v) => v.name).join(', ')}`
    )
  }

  /** A field a view is to use. */
  private viewField(key: string): DbField {
    const field = findField(this.doc, this.doc.title, key)
    if (field.id === this.doc.idFieldId) throw new Error('A view cannot use the id field.')
    return field
  }

  /** Refuses a name another field has in any case. The app would number it instead,
   *  but a client names fields by name, so two alike are a mistake. */
  private freeFieldName(raw: string, selfId?: string): string {
    const name = designName(raw, 'field')
    // On a record page that line would end the properties.
    if (name.startsWith('---')) throw new Error('A field name cannot start with ---.')
    const taken = this.doc.fields.find((f) => f.id !== selfId && sameName(f.name, name))
    if (taken) throw new Error(`${this.doc.title} already has a field named "${taken.name}".`)
    return name
  }

  private freeViewName(raw: string, selfId?: string): string {
    const name = designName(raw, 'view')
    const taken = this.views().find((v) => v.id !== selfId && sameName(v.name, name))
    if (taken) throw new Error(`${this.doc.title} already has a view named "${taken.name}".`)
    return name
  }

  /** The name the app gives a new view: Table, Table 2, and so on. */
  private unusedViewName(type: DbViewType): string {
    const base = type === 'board' ? 'Board' : 'Table'
    let name = base
    for (let n = 2; this.views().some((v) => sameName(v.name, name)); n++) name = `${base} ${n}`
    return name
  }

  applyFields(list: Entry[]): void {
    const before = circularFields(this.doc)
    // Formulas wait until every field of the call is in place, so one can name a
    // field that comes after it.
    const formulas: Array<{ id: string; typed: string }> = []
    for (const entry of list) {
      const id = this.applyField(entry)
      const typed = entry.text('formula')
      if (typed !== undefined) formulas.push({ id, typed })
    }
    for (const { id, typed } of formulas) this.applyFormula(id, typed)
    this.doc = recalcDatabase(this.doc, new Date(), this.links(this.doc))
    const after = circularFields(this.doc)
    const circular = this.doc.fields.find((f) => after.has(f.id) && !before.has(f.id))
    if (circular) throw new Error(`The formula for ${circular.name} depends on its own result.`)
  }

  private applyField(entry: Entry): string {
    const key = entry.text('field')
    const rawName = entry.text('name')
    const type = entry.text('type')
    if (type !== undefined && !isFieldType(type)) {
      throw new Error(`Unknown field type "${type}". Types: ${FIELD_TYPES.join(', ')}`)
    }
    const was = key === undefined ? undefined : findField(this.doc, this.doc.title, key)
    if (type !== undefined && type !== was?.type) {
      if (isLinkedType(type)) {
        throw new Error(
          'Record links (relation) and linked totals (rollup) are set up in ZenNotes, from the menu of a column.'
        )
      }
      if (was && isLinkedType(was.type)) {
        throw new Error(
          `${was.name} is a ${was.type} field. Its type is changed in ZenNotes, from the menu of its column.`
        )
      }
    }
    const newFormula = entry.text('formula') !== undefined
    let id: string
    if (key === undefined) {
      const added = addDesignField(this.doc, this.freeFieldName(rawName ?? ''), type ?? 'text')
      this.doc = added.doc
      id = added.fieldId
    } else {
      const field = findField(this.doc, this.doc.title, key)
      if (field.id === this.doc.idFieldId) throw new Error('The id field cannot be changed.')
      needKnown(field)
      if (!entry.changes('field')) {
        throw new Error(`${entry.where} changes nothing. Give what to change for ${field.name}.`)
      }
      id = field.id
      if (rawName !== undefined) {
        this.doc = renameDesignField(this.doc, id, this.freeFieldName(rawName, id))
      }
      if (entry.values.formula === null) this.doc = setColumnFormula(this.doc, id, null)
      if (type !== undefined && type !== field.type) this.retype(id, type, newFormula)
    }
    this.applyOptions(entry, id)
    return id
  }

  /** Changes a field's type as the app does: every stored value stays as it is,
   *  whether it reads as the new type or not, and what does not is counted. */
  private retype(id: string, type: FieldType, newFormula: boolean): void {
    const before = this.field(id)
    const keeps =
      before.formula !== undefined || Object.keys(before.cellFormulas ?? {}).length > 0
    const values = this.doc.rows
      .filter((row) => !takesFormulas(this.doc, before) || cellFormula(before, row.id) === null)
      .map((row) => row.cells[id] ?? '')
      .filter((cell) => cell.trim() !== '')
    const misfits = values.filter((cell) => !valueFits(type, cell)).length
    const took = takesFormulas(this.doc, before)
    this.doc = retypeDesignField(this.doc, id, type)
    const takes = takesFormulas(this.doc, this.field(id))
    if (keeps && !took && takes && !newFormula && values.length > 0) {
      throw new Error(
        `${before.name} still has a formula from before it was a ${before.type} field, which would replace its values. Add "formula": null to keep the values.`
      )
    }
    if (keeps && took && !takes) {
      this.notes.push(`${before.name} keeps its formula, which a ${type} field does not use.`)
    }
    if (misfits > 0) {
      this.notes.push(
        `${misfits} of ${values.length} values in ${before.name} do not fit a ${type} field. They are kept as they are.`
      )
    }
    for (const view of this.views()) {
      const grouped = view.type === 'board' && view.groupByFieldId === id && type !== 'select'
      if (grouped || view.filters.some((f) => f.fieldId === id && !FILTER_OPS[type].includes(f.op))) {
        this.notes.push(
          `Check the view "${view.name}": it filters or groups by ${before.name} in a way a ${type} field does not offer.`
        )
      }
    }
  }

  private applyOptions(entry: Entry, id: string): void {
    const renames = entry.object('renameOptions')
    const options = entry.texts('options')
    const colors = entry.object('optionColors')
    if (!renames && !options && !colors) return
    const { name, type, optionsSource } = this.field(id)
    if (!isSelectType(type)) throw new Error(`${name} is a ${type} field, which has no options.`)
    if (optionsSource) {
      throw new Error(`${name} takes its options from notes, which is set in the app.`)
    }
    if (renames && type !== 'select') {
      throw new Error(`Options are renamed in a select field, and ${name} is a ${type} field.`)
    }
    for (const from of sortedKeys(renames ?? {})) {
      const raw = renames![from]
      if (typeof raw !== 'string') {
        throw new Error(`${entry.where}.renameOptions must give each option a name`)
      }
      const to = optionValue(raw)
      if (!to) throw new Error('An option needs a name.')
      needOption(this.field(id), from)
      if (to === from) continue
      if (selectOptionNamed(this.field(id), to, from)) {
        throw new Error(`${name} already has an option "${to}".`)
      }
      this.doc = renameSelectOption(this.doc, id, from, to)
    }
    if (options) {
      const values: string[] = []
      for (const raw of options) {
        const value = optionValue(raw)
        if (!value) throw new Error('An option needs a name.')
        if (values.includes(value)) throw new Error(`${name} is given the option "${value}" twice.`)
        values.push(value)
      }
      for (const { value } of this.field(id).options ?? []) {
        const uses = values.includes(value) ? 0 : optionUses(this.doc, this.field(id), value)
        if (uses > 0) {
          throw new Error(
            `The option "${value}" of ${name} is still used, by records: ${uses}. Keep it in options, or change those records first.`
          )
        }
      }
      this.doc = setDesignOptions(this.doc, id, values)
    }
    for (const value of sortedKeys(colors ?? {})) {
      const color = colors![value]
      needOption(this.field(id), value)
      if (color !== null && !(OPTION_COLORS as readonly unknown[]).includes(color)) {
        throw new Error(
          `Unknown option color "${shown(color)}". Colors: ${OPTION_COLORS.join(', ')}`
        )
      }
      this.doc = setSelectOptionColor(this.doc, id, value, color as string | null)
    }
  }

  private applyFormula(id: string, typed: string): void {
    const field = this.field(id)
    if (!takesFormulas(this.doc, field)) {
      throw new Error(
        `${field.name} is a ${field.type} field, which takes no formula. Formulas go in text, number, date and checkbox fields.`
      )
    }
    if (!typed.trim().startsWith('=')) {
      throw new Error(`A formula starts with =, not "${typed}".`)
    }
    if (!field.formula) {
      const taken = this.doc.rows.filter(
        (row) => (row.cells[id] ?? '').trim() !== '' || cellFormula(field, row.id) !== null
      ).length
      if (taken > 0) {
        throw new Error(
          `${field.name} has values a formula would replace, in records: ${taken}. Put the formula in a new field, or empty those first.`
        )
      }
    }
    const formula = storeFormula(typed, this.doc.fields)
    const problem = formulaProblem(formula, this.doc.fields)
    if (problem) throw new Error(`The formula for ${field.name} does not work: ${problem}.`)
    this.doc = {
      ...this.doc,
      fields: this.doc.fields.map((f) => (f.id === id ? { ...f, formula } : f))
    }
  }

  applyViews(list: Entry[]): void {
    for (const entry of list) this.applyView(entry)
  }

  private applyView(entry: Entry): void {
    const key = entry.text('view')
    const rawName = entry.text('name')
    const type = entry.text('type') as DbViewType | undefined
    if (type !== undefined && !VIEW_TYPES.includes(type)) {
      throw new Error(`Unknown view type "${String(type)}". Types: ${VIEW_TYPES.join(', ')}`)
    }
    const match = entry.text('match')
    if (match !== undefined && match !== 'all' && match !== 'any') {
      throw new Error(`${entry.where}.match must be all or any`)
    }
    const group = entry.text('groupBy')
    let id: string
    if (key === undefined) {
      const kind = type ?? 'table'
      const name = rawName === undefined ? this.unusedViewName(kind) : this.freeViewName(rawName)
      const added = addDesignView(this.doc, kind, name)
      this.doc = added.doc
      id = added.viewId
    } else {
      const view = this.findView(key)
      if (!entry.changes('view')) {
        throw new Error(`${entry.where} changes nothing. Give what to change for ${view.name}.`)
      }
      if (type !== undefined && type !== view.type) {
        throw new Error(
          `${view.name} is a ${view.type} view and stays one. Add a new ${type} view instead.`
        )
      }
      id = view.id
      if (rawName !== undefined) {
        const name = this.freeViewName(rawName, id)
        this.doc = withView(this.doc, id, (v) => ({ ...v, name }))
      }
    }
    const view = this.view(id)
    if (group !== undefined) {
      const field = this.viewField(group)
      if (view.type !== 'board') {
        throw new Error(`Only a board groups its records, and ${view.name} is a ${view.type}.`)
      }
      if (field.type !== 'select') {
        throw new Error(
          `A board groups by a select field, and ${field.name} is a ${field.type} field.`
        )
      }
      this.doc = withView(this.doc, id, (v) => ({ ...v, groupByFieldId: field.id }))
    } else if (key === undefined && view.type === 'board' && !groupField(this.doc, view)) {
      throw new Error(`A board groups by a select field, and ${this.doc.title} has none.`)
    }
    const names = entry.texts('fields')
    if (names) {
      const ids = [...new Set(names.map((name) => this.viewField(name).id))]
      if (ids.length === 0) throw new Error(`${view.name} needs at least one field to show.`)
      this.doc = setViewFields(this.doc, id, ids)
    }
    if (entry.values.filters != null) {
      const filters = entries(entry.values.filters, `${entry.where}.filters`, FILTER_SETTINGS).map(
        (rule) => this.filterRule(rule)
      )
      this.doc = withView(this.doc, id, (v) => ({ ...v, filters }))
    }
    if (match !== undefined) {
      this.doc = withView(this.doc, id, (v) => {
        const { filterConjunction: _old, ...rest } = v
        return match === 'any' ? { ...v, filterConjunction: 'or' } : rest
      })
    }
    if (entry.values.sorts != null) {
      const sorts = entries(entry.values.sorts, `${entry.where}.sorts`, SORT_SETTINGS).map((rule) =>
        this.sortRule(rule)
      )
      this.doc = withView(this.doc, id, (v) => ({ ...v, sorts }))
    }
  }

  private filterRule(entry: Entry): FilterRule {
    const key = entry.text('field')
    if (key === undefined) throw new Error(`${entry.where} needs a field`)
    const field = this.viewField(key)
    needKnown(field)
    const op = (entry.text('op') ?? '') as FilterOp
    // A total is compared as what it answers with: a number, or a date.
    const total: FieldType = totalsDates(this.doc, field, this.links(this.doc)) ? 'date' : 'number'
    const ops = FILTER_OPS[field.type === 'rollup' ? total : field.type]
    if (!ops.includes(op)) {
      throw new Error(
        `A ${field.type} field such as ${field.name} has no filter "${op}". Filters: ${ops.join(', ')}`
      )
    }
    const raw = entry.values.value ?? null
    if (VALUELESS_FILTERS.has(op)) {
      if (raw !== null) throw new Error(`The filter "${op}" on ${field.name} takes no value.`)
      return { fieldId: field.id, op }
    }
    // One value, whatever the field holds: an option of a list, or text to look for
    // in a note link or the title of a linked record.
    const as: FieldType =
      field.type === 'multiSelect'
        ? 'select'
        : field.type === 'note' || field.type === 'noteMulti' || field.type === 'relation'
          ? 'text'
          : field.type === 'rollup'
            ? total
            : field.type
    const value = cellFor({ ...field, type: as }, raw).cell
    if (!value.trim()) throw new Error(`The filter "${op}" on ${field.name} needs a value.`)
    if (isSelectType(field.type) && !field.optionsSource) needOption(field, value)
    return { fieldId: field.id, op, value }
  }

  private sortRule(entry: Entry): SortRule {
    const key = entry.text('field')
    if (key === undefined) throw new Error(`${entry.where} needs a field`)
    const field = this.viewField(key)
    const direction = entry.text('direction') ?? 'asc'
    if (direction !== 'asc' && direction !== 'desc') {
      throw new Error(`${entry.where}.direction must be asc or desc`)
    }
    return { fieldId: field.id, direction }
  }
}

/* ---------- Writing ------------------------------------------------------ */

/** The record pages of this database, each with its row. A mapping written by hand can
 *  point anywhere. */
function recordPages(doc: DatabaseDoc, path: string): Array<{ row: DbRow; page: string }> {
  const dir = formDirFromCsvPath(path)
  return doc.rows.flatMap((row) => {
    const page = doc.pages?.[row.id]
    return page && formDirContaining(page) === dir && !leavesFolder(page) ? [{ row, page }] : []
  })
}

/** Refuses a field named like a property someone added to a record page: the page has
 *  room for one of the two. */
async function needFreeProperties(
  access: DatabaseAccess,
  before: DatabaseDoc,
  doc: DatabaseDoc
): Promise<void> {
  const names = pageProperties(before)
  if (pageProperties(doc).every((name) => names.includes(name))) return
  for (const { page } of recordPages(doc, before.path)) {
    if (!access.writablePage(page)) continue
    let text: string
    try {
      text = (await access.vault.readNote(page)).body
    } catch {
      continue
    }
    const taken = takenProperty(doc, names, text)
    if (taken === undefined) continue
    throw new Error(
      `The record page ${page} has a property of its own named "${taken}", which the field would replace. Use another name, or take the property off that page first.`
    )
  }
}

async function writeDesign(
  access: DatabaseAccess,
  db: Database,
  doc: DatabaseDoc
): Promise<DatabaseDoc> {
  const { path: _path, title: _title, rows, pageHasContent: _flags, ...sidecar } = doc
  return await access.ops.writeDatabaseSchema(db.path, sidecar, rows)
}

/**
 * Brings every record page the client may write in step with its row, which a changed
 * field changes too. The app does it for each page it opens; an assistant reads them
 * without the app. The database is already written by then, so a page that cannot be
 * is a note in the answer, not an error.
 */
async function mirrorPages(
  access: DatabaseAccess,
  backend: VaultBackend,
  before: DatabaseDoc,
  doc: DatabaseDoc,
  links: LinkedDatabases
): Promise<string[]> {
  const names = pageProperties(before)
  let failed = 0
  for (const { row, page } of recordPages(doc, doc.path)) {
    try {
      await mirrorPage(access, backend, doc, row, page, links, (text) => {
        const next = pageAfterDesign(doc, names, row, text, links, before)
        if (next === null) failed += 1
        return next
      })
    } catch {
      failed += 1
    }
  }
  if (failed === 0) return []
  return [
    `Record pages not updated: ${failed}. Each one catches up when it is opened in ZenNotes.`
  ]
}

const withNotes = (
  answer: Record<string, unknown>,
  notes: string[]
): Record<string, unknown> => (notes.length > 0 ? { ...answer, notes } : answer)

/* ---------- Tools -------------------------------------------------------- */

const FIELDS_ARG = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      field: {
        type: 'string',
        description: 'The existing field to change: its name or id. Leave it out to add a field.'
      },
      name: {
        type: 'string',
        description: 'Its name, or its new name. Each field of a database has its own.'
      },
      type: {
        type: 'string',
        enum: FIELD_TYPES,
        description:
          'Default for a new field: text. Changing it keeps every stored value. Record links (relation) and linked totals (rollup) are set up in ZenNotes.'
      },
      options: {
        type: 'array',
        items: { type: 'string' },
        description:
          'select and multiSelect: the whole list of options, in order. An option that records still use cannot be left out.'
      },
      optionColors: {
        type: 'object',
        description: `Option to color: ${OPTION_COLORS.join(', ')}. null takes a color off.`,
        additionalProperties: { type: ['string', 'null'] }
      },
      renameOptions: {
        type: 'object',
        description:
          'select: old option to new name. The records, filters and board columns using it follow.',
        additionalProperties: { type: 'string' }
      },
      formula: {
        type: ['string', 'null'],
        description:
          "text, number, date and checkbox: a formula every record works out, such as =[@Price]*[@Quantity] or =SUM([Price]). [@Field] is this record's value and [Field] the whole column. null takes it off and keeps the results."
      }
    }
  }
}

const VIEWS_ARG = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      view: {
        type: 'string',
        description: 'The existing view to change: its name or id. Leave it out to add a view.'
      },
      name: { type: 'string', description: 'Its name, or its new name.' },
      type: { type: 'string', enum: VIEW_TYPES, description: 'For a new view. Default: table.' },
      fields: {
        type: 'array',
        items: { type: 'string' },
        description: "The fields it shows, in order: a table's columns, or what a board's cards carry."
      },
      filters: {
        type: 'array',
        description: 'The whole list of filters; [] shows every record.',
        items: {
          type: 'object',
          properties: {
            field: { type: 'string' },
            op: {
              type: 'string',
              description:
                'text: is, isNot, contains, notContains, isEmpty, isNotEmpty. number: is, isNot, gt, lt, isEmpty, isNotEmpty. date: is, before, after, isEmpty, isNotEmpty. select and multiSelect: is, isNot, isEmpty, isNotEmpty. checkbox: checked, unchecked. note, noteMulti and relation: contains, notContains, isEmpty, isNotEmpty. rollup: as number, or as date when it answers with dates.'
            },
            value: {
              type: ['string', 'number'],
              description:
                'What to compare with. isEmpty, isNotEmpty, checked and unchecked take none.'
            }
          },
          required: ['field', 'op']
        }
      },
      match: {
        type: 'string',
        enum: ['all', 'any'],
        description: 'Whether a record must pass all filters or any of them. Default: all.'
      },
      sorts: {
        type: 'array',
        description:
          'The whole list of sorts, the first one deciding first; [] keeps the stored order.',
        items: {
          type: 'object',
          properties: {
            field: { type: 'string' },
            direction: { type: 'string', enum: ['asc', 'desc'], description: 'Default: asc.' }
          },
          required: ['field']
        }
      },
      groupBy: {
        type: 'string',
        description:
          'board: the select field whose options are its columns. Default for a new board: the first select field.'
      }
    }
  }
}

export const DATABASE_DESIGN_TOOLS: ToolDef[] = [
  {
    schema: {
      name: 'create_database',
      description:
        'Create a database: a `.base` folder with its own fields and views. Without `fields` it starts with one text field, Name; without `views`, with one table. The first field names each record, so make it the title. Everything is checked first, and a call that is refused creates nothing. A name already taken gets a number. Returns the new database as describe_database does, with the `path` the other database tools take; add records with create_record.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: "The database's name." },
          folder: {
            type: 'string',
            enum: ['inbox', 'quick', 'archive'],
            description: 'As for create_note. Default: inbox.'
          },
          subpath: {
            type: 'string',
            description:
              'POSIX subpath under the folder, such as Work/Research. Missing parents are created.'
          },
          fields: FIELDS_ARG,
          views: VIEWS_ARG
        },
        required: ['title']
      }
    },
    handler: async (args, backend) => {
      const access = await databaseAccess(backend, 'write')
      const title = designName(requireString(args, 'title'), 'database')
      if (title.startsWith('.')) throw new Error('A database name cannot start with a dot.')
      // A folder name holds 255 bytes, and a number and `.base` may follow.
      if (Buffer.byteLength(title) > 240) throw new Error('That database name is too long.')
      const folder = args.folder == null ? 'inbox' : requireFolder(args, 'folder')
      if (folder === 'trash') throw new Error('Refusing to create a database in trash/')
      const rawSubpath = optionalString(args, 'subpath') ?? ''
      const fields = entries(args.fields, 'fields', FIELD_SETTINGS)
      const views = entries(args.views, 'views', VIEW_SETTINGS)
      const { subpath, allow } = await access.destination(folder, rawSubpath)
      const { sidecar, rows } = initialDatabaseContents(undefined)
      let doc: DatabaseDoc = { ...sidecar, path: '', title, rows }
      // The fields given stand in for the one the app starts with.
      if (fields.length > 0) {
        doc = deleteDesignField(doc, doc.fields.find((f) => f.id !== doc.idFieldId)!.id)
      }
      const starter = views.length > 0 ? doc.activeViewId : undefined
      const design = new Designer(doc, starter)
      if (fields.length > 0) design.applyFields(fields)
      design.applyViews(views)
      if (starter) design.doc = removeDesignView(design.doc, starter)
      const { path: _path, title: _title, rows: made, ...schema } = design.doc
      // One at a time: two calls with one title would find the same name free.
      const vault = backend.kind === 'local' ? backend.root : backend.label
      const created = await oneAtATime(`${vault}\u0000create_database`, () =>
        access.ops.createDatabase(folder, subpath, title, undefined, {
          sidecar: schema,
          rows: made,
          allow
        })
      )
      return withNotes(describeDatabase(created), design.notes)
    }
  },
  {
    schema: {
      name: 'update_database',
      description:
        "Change a database's fields and views, as the app's column and view menus do. An entry with `field` or `view` changes that one, and only in what it gives; an entry without adds a new one. Entries apply in order, fields before views, and formulas once every field is in place. All of it happens or none: a call that is refused changes nothing and says why. Changing a type never drops a value; `notes` in the answer counts those that do not fit it. Records keep their ids and their pages. Returns the database as describe_database does. To remove a field or view, use delete_field or delete_view.",
      inputSchema: {
        type: 'object',
        properties: { database: DATABASE_ARG, fields: FIELDS_ARG, views: VIEWS_ARG },
        required: ['database']
      }
    },
    handler: async (args, backend) => {
      const fields = entries(args.fields, 'fields', FIELD_SETTINGS)
      const views = entries(args.views, 'views', VIEW_SETTINGS)
      const access = await databaseAccess(backend, 'write')
      const db = await findDatabase(access, requireString(args, 'database'))
      return await databaseTurn(backend, db, async () => {
        const { doc: read, links } = await openLinked(access, db)
        const opened = withWholeViews(read)
        const design = new Designer(opened, undefined, links)
        if (fields.length === 0 && views.length === 0) {
          throw new Error('Give fields or views to change.')
        }
        if (fields.length > 0) design.applyFields(fields)
        design.applyViews(views)
        await needFreeProperties(access, opened, design.doc)
        const written = await writeDesign(access, db, design.doc)
        const pages = fields.length > 0 ? await mirrorPages(access, backend, opened, written, links(written)) : []
        return withNotes(describeDatabase(written, links(written)), [...design.notes, ...pages])
      })
    }
  },
  {
    schema: {
      name: 'delete_field',
      description:
        "Delete a field of a database and its value in every record. This cannot be undone, so ask the user first when records have values in it. Filters, sorts and grouping that use the field go with it. Refused while another field's formula reads it, or a linked total needs it. Returns the field's name, how many records had a value in it, and the views that used it.",
      inputSchema: {
        type: 'object',
        properties: {
          database: DATABASE_ARG,
          field: { type: 'string', description: 'The field: its name or id.' }
        },
        required: ['database', 'field']
      }
    },
    handler: async (args, backend) => {
      const key = requireString(args, 'field')
      const access = await databaseAccess(backend, 'write')
      const db = await findDatabase(access, requireString(args, 'database'))
      return await databaseTurn(backend, db, async () => {
        const { doc: read, links } = await openLinked(access, db)
        const doc = withWholeViews(read)
        const field = findField(doc, doc.title, key)
        if (field.id === doc.idFieldId) throw new Error('The id field cannot be deleted.')
        needKnown(field)
        if (doc.fields.length <= 2) throw new Error('A database keeps at least one field.')
        const readers = formulaReaders(doc, field.id)
        if (readers.length > 0) {
          throw new Error(
            `${field.name} is read by the formula of: ${readers.map((f) => f.name).join(', ')}. Change that first.`
          )
        }
        const totals = totalReaders(doc, field.id)
        if (totals.length > 0) {
          throw new Error(
            `${field.name} is used by the linked total of: ${totals.map((f) => f.name).join(', ')}. Delete that first.`
          )
        }
        const values = doc.rows.filter((row) => (row.cells[field.id] ?? '').trim() !== '').length
        const used = doc.views.filter(
          (v) =>
            (v.type === 'board' && v.groupByFieldId === field.id) ||
            [...v.filters, ...v.sorts].some((rule) => rule.fieldId === field.id)
        )
        const written = await writeDesign(access, db, deleteDesignField(doc, field.id))
        return withNotes(
          { deleted: field.name, valuesDeleted: values, viewsChanged: used.map((v) => v.name) },
          await mirrorPages(access, backend, doc, written, links(written))
        )
      })
    }
  },
  {
    schema: {
      name: 'delete_view',
      description:
        "Delete a view of a database. Its records and fields stay. A database keeps at least one view. Returns the view's name.",
      inputSchema: {
        type: 'object',
        properties: {
          database: DATABASE_ARG,
          view: { type: 'string', description: 'The view: its name or id.' }
        },
        required: ['database', 'view']
      }
    },
    handler: async (args, backend) => {
      const key = requireString(args, 'view')
      const access = await databaseAccess(backend, 'write')
      const db = await findDatabase(access, requireString(args, 'database'))
      return await databaseTurn(backend, db, async () => {
        const doc = await openDatabase(access, db)
        const view = new Designer(doc).findView(key)
        if (doc.views.length <= 1) throw new Error('A database keeps at least one view.')
        await writeDesign(access, db, removeDesignView(doc, view.id))
        return { deleted: view.name }
      })
    }
  }
]
