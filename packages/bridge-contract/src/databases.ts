/**
 * `note` / `noteMulti` cells store `[[wikilink]]` targets , `[[A]]`, or
 * `[[A]] [[B]]` space-joined for multi (bracket-delimited, so titles with
 * commas survive where multiSelect's comma-joined encoding cannot). Older
 * builds neither validate nor migrate unknown types: they render such cells
 * as plain text and round-trip the schema untouched, which is the intended
 * degradation. (#500)
 */
export type FieldType =
  | 'text'
  | 'number'
  | 'checkbox'
  | 'date'
  | 'select'
  | 'multiSelect'
  | 'note'
  | 'noteMulti'

export interface SelectOption {
  id: string
  /** The literal stored in the CSV cell. */
  value: string
  /** Display override; defaults to `value`. */
  label?: string
  /** Palette token name (not a raw hex), mapped to a chip color by the UI. */
  color?: string
}

/**
 * Where a select / multiSelect field discovers pickable values beyond its
 * hand-added options: every note, a folder subtree (vault-relative path
 * prefix), or a #tag. Discovery is a picker convenience only , a picked note
 * still commits as a plain option through the normal path, so boards,
 * filters, and older builds see ordinary select values. Absent = manual. (#500)
 */
export type SelectOptionsSource =
  | { kind: 'notes' }
  | { kind: 'folder'; path: string }
  | { kind: 'tag'; tag: string }

/** How a numeric cell reads. Absent = as stored. */
export type DbNumberFormat = 'number' | 'currency' | 'percent'

/**
 * How a cell looks, never what it holds: `data.csv` keeps `2400` whether the
 * cell reads `2400`, `$2,400.00` or bold red. A key left out says nothing, so a
 * cell falls back to its column and a column to the plain look. `null` (and
 * `false`) in a cell's own format is an answer of its own: "not the column's".
 */
export interface DbCellFormat {
  number?: DbNumberFormat | null
  /** ISO 4217 code, for `currency`. */
  currency?: string | null
  /** Digits after the decimal point. */
  decimals?: number | null
  bold?: boolean
  italic?: boolean
  /** Palette names (`red`, `blue`), not hexes, as a select option's color is. */
  color?: string | null
  fill?: string | null
  align?: 'left' | 'center' | 'right' | null
  wrap?: boolean
}

/** What a table view's total row works out under a column. */
export type DbTotal = 'sum' | 'average' | 'count' | 'min' | 'max'

/**
 * Formatting and formulas sit on the field, not beside `fields`: every program
 * that writes a schema.json (older builds, `zn`, the phones) keeps a key it
 * does not know inside a field or a view, and drops one at the top level. What
 * is about one cell is keyed by the row's id, so it follows the row through
 * sorts, filters and edits made outside the app.
 */
export interface DbField {
  /** Stable uuid referenced by rows/views , NOT the CSV header. */
  id: string
  /** The CSV column header (display + the header text written to disk). */
  name: string
  type: FieldType
  /** For `select` / `multiSelect`. */
  options?: SelectOption[]
  /** For `select` / `multiSelect`: auto-discover options from notes. */
  optionsSource?: SelectOptionsSource
  /** Table column width in px. */
  width?: number
  /** Hidden in the Table view by default (e.g. the id field). */
  hidden?: boolean
  /** The whole column's look, rows added later included. */
  format?: DbCellFormat
  /** Row id to what that one cell does differently from its column. */
  cellFormats?: Record<string, DbCellFormat>
  /**
   * A formula every cell of the column works out, stored with `=` and with
   * other columns named by field id (`={@f-budget}-{@f-actual}`), so renaming
   * a column never breaks it. `data.csv` holds the result, so a program that
   * knows nothing of formulas still reads, sorts and filters real values.
   */
  formula?: string
  /** Row id to that cell's own formula; `null` = a plain value typed over the
   *  column's formula. */
  cellFormulas?: Record<string, string | null>
}

export type FilterOp =
  | 'is'
  | 'isNot'
  | 'contains'
  | 'notContains'
  | 'isEmpty'
  | 'isNotEmpty'
  | 'gt'
  | 'lt'
  | 'before'
  | 'after'
  | 'checked'
  | 'unchecked'

export interface FilterRule {
  fieldId: string
  op: FilterOp
  value?: string
}

/** How a view's multiple filter conditions combine. `and` = match all (the
 *  default, backward-compatible), `or` = match any. (#394) */
export type FilterConjunction = 'and' | 'or'

export interface SortRule {
  fieldId: string
  direction: 'asc' | 'desc'
}

export type DbViewType = 'table' | 'board'

export interface DbView {
  id: string
  name: string
  type: DbViewType
  filters: FilterRule[]
  /** How the `filters` combine , `and` (match all, default) or `or` (match
   *  any). Optional so existing views keep their AND behavior. (#394) */
  filterConjunction?: FilterConjunction
  sorts: SortRule[]
  /**
   * Picked rows: when present, the view shows only the rows whose id is
   * listed, and its `filters` and `sorts` then apply to those. Absent = every
   * row (an empty list shows none, which the UI reports as "0 picked rows").
   * Ids naming rows that no longer exist are ignored rather than pruned, so a
   * deleted row never costs a schema write. Applies to Table and Board views
   * alike. Older builds ignore the field and show every row, and round-trip
   * it untouched.
   */
  pickedRowIds?: string[]
  // --- table ---
  /** Ordered fieldIds (display order). */
  columnOrder?: string[]
  /** Fields this table view leaves out. Each saved view keeps its own list;
   *  the UI never lets the last visible column go. */
  hiddenFieldIds?: string[]
  columnWidths?: Record<string, number>
  /** Field id to the total the view's bottom row shows under it. Not a record:
   *  it is worked out from the rows on screen and never written to the CSV. */
  totals?: Record<string, DbTotal>
  /** Leave the row numbers out of this view. */
  hideRowNumbers?: boolean
  // --- board ---
  /** Must reference a `select` field. */
  groupByFieldId?: string
  /** Order of board columns; values are SelectOption.value (+ EMPTY_GROUP). */
  boardColumnOrder?: string[]
  /** Per-card visible fields. */
  cardFieldIds?: string[]
}

/** The sidecar JSON written to `<Name>.base/schema.json`. */
export interface DatabaseSidecar {
  version: 1
  /** Field whose cells hold the row UUID (its `name` is the CSV header). */
  idFieldId: string
  /** Order == on-disk CSV column order. */
  fields: DbField[]
  views: DbView[]
  activeViewId: string
  /** Row id → vault path of that record's "page" note (created on demand). */
  pages?: Record<string, string>
}

/**
 * Tabular contents a database is created with, when it starts from existing
 * data rather than empty: a header row and body rows of raw cell strings,
 * index-aligned. A Markdown table converted in place arrives this way (#832).
 * Per-column pixel widths, when given, follow the same column order so a
 * table whose columns were resized keeps those widths in the grid.
 */
export interface DatabaseSeed {
  headers: string[]
  rows: string[][]
  columnWidths?: Array<number | null>
  /**
   * Open on a Board grouped by the header named `groupBy`, which becomes a
   * select field whose options are `columns` in order (New Kanban, #1038).
   * A Table view of the same fields sits beside it.
   */
  board?: DatabaseSeedBoard
}

export interface DatabaseSeedBoard {
  groupBy: string
  columns: string[]
}

/** Cells are raw CSV strings keyed by DbField.id. */
export interface DbRow {
  /** == cells[idFieldId]. */
  id: string
  cells: Record<string, string>
}

/** Fully-hydrated database handed to the renderer (sidecar + rows + identity). */
export interface DatabaseDoc extends DatabaseSidecar {
  /** Vault-relative POSIX path of the `data.csv` , identity / cache key. */
  path: string
  /** Database name: the `.base` folder name (legacy: the `.csv` basename). */
  title: string
  rows: DbRow[]
  /**
   * Row id → whether that record's linked page note has body content (beyond
   * frontmatter + the title heading). Derived on read; not persisted.
   */
  pageHasContent?: Record<string, boolean>
}

/** Lightweight listing entry for database discovery (sidebar / quick-open). */
export interface DatabaseSummary {
  path: string
  title: string
}
