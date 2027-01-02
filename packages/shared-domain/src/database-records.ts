/**
 * Pure record-level operations on a DatabaseDoc, shared by every surface
 * that edits rows: the app's grid, and the `zn base` CLI commands (#556).
 * Doc-in, doc-out, no IO. These moved here from app-core's database-cells
 * (which re-exports them unchanged) so the CLI and future MCP tools import
 * the one implementation instead of growing copies.
 */
import { defaultGenId } from './database-csv'
import { cellFormula, setCellFormula } from './database-formulas'
import { linkedDatabase, plainRecordTitle, relationText, type LinkedDatabases } from './database-relations'
import { yamlListItems, yamlValue } from './frontmatter'
import { formDirFromCsvPath, type DatabaseDoc, type DbField, type DbRow, type DbView, type SelectOption } from './databases'

export function fieldsById(doc: DatabaseDoc): Map<string, DbField> {
  return new Map(doc.fields.map((f) => [f.id, f]))
}

/** A record's display title: the first non-id field's value (fallback "Untitled").
 *  `links` names a record whose title is itself a link. */
export function recordTitle(doc: DatabaseDoc, row: DbRow, links?: LinkedDatabases): string {
  return plainRecordTitle(doc, row, links) || 'Untitled'
}

const LIST_PROPERTIES = new Set(['aliases', 'alias', 'tags'])

/**
 * A cell as its property on the record's page. Frontmatter wants quotes around
 * a link and brackets around a list, so people type them in the cell as well,
 * and quoting that text again gave `"\"[[Sam]]\""` and `"[\"Sam\", \"Samwise\"]"`:
 * doubled quotes, and aliases no reader could use. A cell of links drops the
 * quotes it was typed with, and a list typed into `aliases` or `tags` is written
 * as that list, also a bare `Sam, Gaffer's boy`, which quotes around the whole
 * would turn into one name. The cell itself keeps its text. (#1219)
 */
function pageProperty(name: string, cell: string): string {
  const value = cell.trim()
  const typedAsList =
    /^(?:\[(?!\[).*\]|["'].*)$/.test(value) || (value.includes(',') && yamlValue(cell) !== cell)
  if (typedAsList && LIST_PROPERTIES.has(name.trim().toLowerCase())) {
    const items = yamlListItems(value)
    return `[${items.map((item) => (/[,[\]{}]/.test(item) ? JSON.stringify(item) : yamlValue(item))).join(', ')}]`
  }
  const links = value.replace(/(["'])(\[\[[^\]\n]+\]\])\1/g, '$2')
  if (links !== value && /^[\s,[\]]*$/.test(links.replace(/\[\[[^\]\n]+\]\]/g, ''))) {
    return yamlValue(links.replace(/^\[(?=\s*\[\[)(.*\]\]\s*)\]$/, '$1').trim())
  }
  return yamlValue(cell)
}

/**
 * Compose a record "page" note: the record's properties as flat YAML
 * frontmatter followed by `body` (the freeform page). The id field and the
 * title field are omitted — the title is the page's `# heading`, so repeating
 * it as a `Name:` property would be redundant. Empty values render as a blank
 * `key:` rather than `key: ""`. Record links read as the records' titles, and as
 * the ids they are where no record has one.
 *
 * `standing` is the page as it is. Where the linked database is gone, not read, or
 * out of reach, its line for the field stays: names nobody can look up now must not
 * turn into ids. That also holds when a link was taken out of the cell meanwhile,
 * since nothing says which name it was; an emptied cell empties the line. The next
 * write that can read the database puts it right.
 */
export function composePageBody(doc: DatabaseDoc, row: DbRow, body: string, links?: LinkedDatabases, standing?: string): string {
  const titleFieldId = doc.fields.find((f) => f.id !== doc.idFieldId)?.id
  const lines = ['---']
  for (const f of doc.fields) {
    if (f.id === doc.idFieldId || f.id === titleFieldId) continue
    const cell = row.cells[f.id] ?? ''
    const named = f.type === 'relation' && links ? relationText(f, cell, links) : ''
    const unnamed = f.type === 'relation' && cell !== '' && !(links && linkedDatabase(f, links))
    const kept = unnamed && standing ? frontmatterLine(standing, f.name) : undefined
    if (kept) {
      lines.push(kept)
      continue
    }
    const v = named || cell
    lines.push(v ? `${f.name}: ${pageProperty(f.name, v)}` : `${f.name}:`)
  }
  lines.push('---')
  return `${lines.join('\n')}\n${body.replace(/^\n+/, '')}`
}

export function frontmatterLine(text: string, name: string): string | undefined {
  const lines = text.split(/\r?\n/)
  const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1
  return lines.slice(1, Math.max(end, 1)).find((line) => line.startsWith(`${name}: `))
}

/**
 * Where a record's page may already be without being mapped to its row: a
 * note named after the record in the database folder, or in its `pages/`
 * subfolder, under each name a page gets. The app names a local page by its
 * note-title rules (sanitizeNoteTitle in its main process), the server path
 * and zn only replace slashes, and a script someone wrote to make the pages
 * likely used the title as it is. Before this, opening a record whose page
 * file was there but unmapped wrote `Title 2.md` beside it.
 */
export function recordPageCandidates(doc: DatabaseDoc, title: string): string[] {
  const formDir = formDirFromCsvPath(doc.path)
  const raw = title.trim()
  if (!formDir || !raw) return []
  const names = new Set<string>()
  names.add(
    raw
      .replace(/[\\/:\u0000-\u001f*?"<>|]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200)
  )
  names.add(raw.replace(/[\\/]/g, '-'))
  if (!/[\\/]/.test(raw)) names.add(raw)
  const out: string[] = []
  for (const dir of [formDir, `${formDir}/pages`]) {
    for (const name of names) if (name) out.push(`${dir}/${name}.md`)
  }
  return out
}

/** The unmapped page file a record should be linked to, or null: the first
 *  of its candidates that exists and no row maps. A record with an empty
 *  title has no name to match a file by. */
export function recordPageToAdopt(
  doc: DatabaseDoc,
  row: DbRow,
  pageExists: (path: string) => boolean,
  taken: ReadonlySet<string> = new Set(Object.values(doc.pages ?? {}))
): string | null {
  const titleField = doc.fields.find((f) => f.id !== doc.idFieldId)
  const title = titleField ? (row.cells[titleField.id] ?? '').trim() : ''
  if (!title) return null
  return recordPageCandidates(doc, title).find((path) => !taken.has(path) && pageExists(path)) ?? null
}

/** What giving every record its page would do: the records that get one, and
 *  how many are left as they are. */
export interface RecordPagePlan {
  /** Records with no page, or whose page is gone, in row order. */
  missing: DbRow[]
  /** Records whose page file is already there, unmapped: linked, not written. */
  adopt: Array<{ row: DbRow; page: string }>
  /** Records whose page is mapped and still there. */
  existing: number
  /** Records with an empty title field, left without a page. */
  untitled: number
}

/**
 * Plan "Create pages for all records". A record is a note links can reach
 * only once it has a page, and a page used to be made only by opening the
 * record, one at a time: a database converted from a CSV of hundreds of rows
 * had none to link to. A record whose page is mapped and still exists keeps
 * it; one whose page was deleted gets a new one, as opening it would; one
 * with an empty title is skipped, since its page would only be "Untitled"
 * and nothing could link to it by name. A record whose page file is already
 * in the folder but not mapped (written by a script, or left by an older
 * map) is linked to that file instead of getting a `Title 2.md` beside it;
 * a file another row maps, or an earlier record took, is never taken twice.
 * `zn base pages` (zennotescli internal/database) mirrors these rules.
 */
export function planRecordPages(
  doc: DatabaseDoc,
  pageExists: (path: string) => boolean
): RecordPagePlan {
  const titleField = doc.fields.find((f) => f.id !== doc.idFieldId)
  const missing: DbRow[] = []
  const adopt: RecordPagePlan['adopt'] = []
  // Every mapped page belongs to its row, even one that is gone for now.
  const taken = new Set(Object.values(doc.pages ?? {}))
  let existing = 0
  let untitled = 0
  for (const row of doc.rows) {
    const page = doc.pages?.[row.id]
    if (page && pageExists(page)) {
      existing++
      continue
    }
    const title = titleField ? (row.cells[titleField.id] ?? '').trim() : ''
    if (!title) {
      untitled++
      continue
    }
    const found = recordPageToAdopt(doc, row, pageExists, taken)
    if (found) {
      taken.add(found)
      adopt.push({ row, page: found })
      continue
    }
    missing.push(row)
  }
  return { missing, adopt, existing, untitled }
}

/**
 * Set one cell's value. Typed over a formula, the value takes its place, as in
 * any spreadsheet: left in charge, the formula would work out its own result
 * again on the next save and the value would be gone. That changes the schema
 * (`doc.fields`) and not only the rows, so a caller that writes rows alone must
 * check with `formulaReplaced`.
 */
export function setCell(doc: DatabaseDoc, rowId: string, fieldId: string, value: string): DatabaseDoc {
  const field = doc.fields.find((f) => f.id === fieldId)
  if (field && cellFormula(field, rowId) !== null) doc = setCellFormula(doc, rowId, fieldId, null)
  return {
    ...doc,
    rows: doc.rows.map((r) => (r.id === rowId ? { ...r, cells: { ...r.cells, [fieldId]: value } } : r))
  }
}

/** Empty some cells of some rows in one pass. A formula there goes too, so the
 *  cell stays empty instead of being worked out again. */
export function clearCells(doc: DatabaseDoc, rowIds: Iterable<string>, fieldIds: Iterable<string>): DatabaseDoc {
  const rows = new Set(rowIds)
  const ids = [...fieldIds]
  const calculated = doc.fields.some((field) => ids.includes(field.id) && (field.formula || field.cellFormulas))
  const fields = !calculated ? doc.fields : doc.fields.map((field) => {
    if (!ids.includes(field.id)) return field
    const cellFormulas = { ...field.cellFormulas }
    let changed = false
    for (const rowId of rows) {
      if (cellFormula(field, rowId) === null) continue
      changed = true
      if (field.formula) cellFormulas[rowId] = null
      else delete cellFormulas[rowId]
    }
    if (!changed) return field
    const { cellFormulas: _old, ...rest } = field
    return Object.keys(cellFormulas).length > 0 ? { ...rest, cellFormulas } : rest
  })
  const blank = Object.fromEntries(ids.map((id) => [id, '']))
  return {
    ...doc,
    fields,
    rows: doc.rows.map((row) => (rows.has(row.id) ? { ...row, cells: { ...row.cells, ...blank } } : row))
  }
}

/** True when an edit changed the schema along with the cells. */
export function formulaReplaced(before: DatabaseDoc, after: DatabaseDoc): boolean {
  return before.fields !== after.fields
}

export function addRow(doc: DatabaseDoc): DatabaseDoc {
  const id = defaultGenId()
  const cells: Record<string, string> = {}
  for (const f of doc.fields) cells[f.id] = ''
  cells[doc.idFieldId] = id
  const row: DbRow = { id, cells }
  return { ...doc, rows: [...doc.rows, row] }
}

/**
 * Add an empty row while `viewId` is the view being looked at. In a view with
 * picks the new row joins them, or it would vanish the moment it was made;
 * `picksChanged` then tells the caller the schema changed too (rows-only
 * writes leave schema.json alone). The grid passes the view on screen, and
 * `zn base add` the database's active view.
 */
export function addRowInView(
  doc: DatabaseDoc,
  viewId: string
): { doc: DatabaseDoc; rowId: string; picksChanged: boolean } {
  const next = addRow(doc)
  const rowId = next.rows[next.rows.length - 1].id
  const picked = doc.views.find((v) => v.id === viewId)?.pickedRowIds
  if (!picked) return { doc: next, rowId, picksChanged: false }
  return {
    doc: {
      ...next,
      views: next.views.map((v) => (v.id === viewId ? { ...v, pickedRowIds: [...picked, rowId] } : v))
    },
    rowId,
    picksChanged: true
  }
}

export function deleteRow(doc: DatabaseDoc, rowId: string): DatabaseDoc {
  return { ...doc, rows: doc.rows.filter((r) => r.id !== rowId) }
}

/**
 * Give a select option a palette color, or take it off with `null`. The color
 * lives on the option, in schema.json, so it travels with the database and every
 * Board and Table draws the same one. A column can show a value no option names
 * yet (a hand-edited CSV), so the option is made if it's missing.
 */
export function setSelectOptionColor(
  doc: DatabaseDoc,
  fieldId: string,
  value: string,
  color: string | null
): DatabaseDoc {
  const withOption = ensureSelectOption(doc, fieldId, value)
  return {
    ...withOption,
    fields: withOption.fields.map((f) => {
      if (f.id !== fieldId) return f
      return {
        ...f,
        options: (f.options ?? []).map((option) => {
          if (option.value !== value.trim().replace(/,/g, ' ')) return option
          const { color: _old, ...rest } = option
          return color ? { ...rest, color } : rest
        })
      }
    })
  }
}

export function ensureSelectOption(doc: DatabaseDoc, fieldId: string, rawValue: string): DatabaseDoc {
  const value = rawValue.trim().replace(/,/g, ' ') // option values may not contain commas
  if (!value) return doc
  return {
    ...doc,
    fields: doc.fields.map((f) => {
      if (f.id !== fieldId) return f
      const options = f.options ?? []
      if (options.some((o) => o.value === value)) return f
      const opt: SelectOption = { id: defaultGenId(), value }
      return { ...f, options: [...options, opt] }
    })
  }
}

/** Whether `view` groups its board by `fieldId`: the field it names, or the
 *  first select field when it names none, as the Board picks it. */
function viewGroupsBy(doc: DatabaseDoc, view: DbView, fieldId: string): boolean {
  const selects = doc.fields.filter((f) => f.type === 'select')
  return (selects.find((f) => f.id === view.groupByFieldId) ?? selects[0])?.id === fieldId
}

/** The option that already goes by `rawName`, other than `value` itself.
 *  Renaming onto it would merge the two, which nothing could take apart. */
export function selectOptionNamed(field: DbField, rawName: string, value: string): SelectOption | undefined {
  const name = rawName.trim().replace(/,/g, ' ')
  return field.options?.find((o) => o.value !== value && (o.value === name || o.label === name))
}

/**
 * Rename a `select` field's option. The name is what the CSV cells hold, so the
 * cells change with it, and so do the filters and the board column orders that
 * name the option: every program reading the database sees one name, and a card
 * stays in its column. A formula spelling the old name out is left as typed.
 * The option keeps its id and color. An empty or taken name changes nothing.
 */
export function renameSelectOption(
  doc: DatabaseDoc,
  fieldId: string,
  value: string,
  rawName: string
): DatabaseDoc {
  const name = rawName.trim().replace(/,/g, ' ')
  const target = doc.fields.find((f) => f.id === fieldId && f.type === 'select')
  if (!target || !name || selectOptionNamed(target, name, value)) return doc
  const current = target.options?.find((o) => o.value === value)
  if (name === value && !current?.label) return doc
  const withOption = ensureSelectOption(doc, fieldId, value)
  return {
    ...withOption,
    fields: withOption.fields.map((f) => {
      if (f.id !== fieldId) return f
      return {
        ...f,
        options: (f.options ?? []).map((option) => {
          if (option.value !== value) return option
          const { label: _old, ...rest } = option
          return { ...rest, value: name }
        })
      }
    }),
    rows: doc.rows.map((row) =>
      (row.cells[fieldId] ?? '').trim() === value ? { ...row, cells: { ...row.cells, [fieldId]: name } } : row
    ),
    views: doc.views.map((view) => ({
      ...view,
      filters: view.filters.map((rule) =>
        rule.fieldId === fieldId && rule.value === value ? { ...rule, value: name } : rule
      ),
      ...(view.boardColumnOrder && viewGroupsBy(doc, view, fieldId)
        ? { boardColumnOrder: view.boardColumnOrder.map((key) => (key === value ? name : key)) }
        : {})
    }))
  }
}

/**
 * Delete a `select` field's option. The records stay and their cells are
 * emptied, so no cell keeps a value the database no longer offers. Filters on
 * the option go with it, as a deleted field's do.
 */
export function deleteSelectOption(doc: DatabaseDoc, fieldId: string, value: string): DatabaseDoc {
  if (!doc.fields.some((f) => f.id === fieldId && f.type === 'select')) return doc
  return {
    ...doc,
    fields: doc.fields.map((f) =>
      f.id === fieldId ? { ...f, options: (f.options ?? []).filter((o) => o.value !== value) } : f
    ),
    rows: doc.rows.map((row) =>
      (row.cells[fieldId] ?? '').trim() === value ? { ...row, cells: { ...row.cells, [fieldId]: '' } } : row
    ),
    views: doc.views.map((view) => ({
      ...view,
      filters: view.filters.filter((rule) => rule.fieldId !== fieldId || rule.value !== value),
      ...(view.boardColumnOrder && viewGroupsBy(doc, view, fieldId)
        ? { boardColumnOrder: view.boardColumnOrder.filter((key) => key !== value) }
        : {})
    }))
  }
}
