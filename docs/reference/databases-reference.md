# Databases Reference

This document describes how ZenNotes stores a database on disk.

It is a reference for the file format, not a guide to using databases in the app. The
tables marked as generated are rendered from the code that defines the format
(`npm run skills:build`), and the examples are parsed by the app's own parsers in
`apps/desktop/src/agent-skills/agent-skills.test.ts`, so this page cannot drift from
what the app reads.

## A database is a folder

A database is one self-contained folder whose name ends with `.base`:

```text
Reading list.base/
  data.csv       the rows
  schema.json    field types, select options, views, and the row-to-page map
  Dune.md        a record's page: a note for one row, here or under pages/
```

- The database's title is the folder name without `.base`.
- Its identity is the path of its `data.csv`.
- Because everything lives in one folder, renaming the database is renaming the folder,
  and moving or trashing it is moving the folder. Nothing outside has to be rewritten.
- A `.base` folder can sit anywhere notes can.

A project Kanban board (New Kanban) is a database that opens on a board view. The
Kanban in the Tasks view is unrelated: it is a view over task lines, described in the
[Tasks Reference](./tasks-reference.md).

### The older layout

Vaults from before 2.4.0 may hold a loose `Name.csv` with a `Name.csv.base.json` beside
it. That layout is still read. It cannot hold record pages; converting it
(`zn base convert`) makes a `.base` folder in the same place.

## `data.csv`

A plain CSV. The first row is the header: the field names, in the order of `fields` in
`schema.json`. Every later row is one record.

- One column holds each row's id, a UUID. It gives the row a stable identity across
  edits made outside the app: views, pages and note links find the row by it. A row
  that arrives without an id is given one the next time the app reads the file.
- Columns are matched to fields by header name, so reordering columns outside the app is
  harmless and renaming one without renaming its field empties it.
- Cells are stored as text and never coerced on load. The field's type decides how a
  cell is read, shown and compared.
- A cell that holds a comma, a double quote or a line break is quoted the usual CSV way.

## Field types

<!-- generated:database-field-types -->
| `type` | The cell holds | Example cell |
| --- | --- | --- |
| `text` | Any text | `Draft the outline` |
| `number` | A number, digits only | `42` |
| `checkbox` | `true` or `false` | `true` |
| `date` | A date as `YYYY-MM-DD` | `2026-12-04` |
| `select` | One option, by its `value` | `In progress` |
| `multiSelect` | Several option values, comma-separated. An option value never holds a comma | `urgent, client` |
| `note` | One note link | `[[Project Atlas]]` |
| `noteMulti` | Several note links, space-separated | `[[Ana]] [[Ben]]` |
| `relation` | Row ids of records in another database, space-separated. Shown as Record links | `7f3c0a52-6f0e-4a55-9c1e-2b1d8d3a9e10` |
| `rollup` | A total over those records, worked out by the app. Shown as Linked total; never set it | `1250` |
<!-- /generated:database-field-types -->

An empty cell is valid for every type.

- A `select` or `multiSelect` cell holds option values, not option ids. Setting a value
  that is not an option yet adds the option.
- `note` and `noteMulti` cells hold wikilinks. They are bracket-delimited so a note title
  with a comma survives, which the comma-separated `multiSelect` encoding could not
  offer. A build that does not know these types shows the cell as text and writes the
  schema back untouched.
- A `relation` cell holds row ids of another database, never titles, so renaming a record
  changes no other file. An id that holds a space, a comma or a `%` has those characters
  percent-encoded. A `rollup` cell holds the result of its total. Both are described under
  Record links and linked totals, below.

## `schema.json`

<!-- check:database-schema -->
```json
{
  "version": 1,
  "idFieldId": "f-id",
  "fields": [
    { "id": "f-id", "name": "id", "type": "text", "hidden": true },
    { "id": "f-title", "name": "Title", "type": "text" },
    {
      "id": "f-status",
      "name": "Status",
      "type": "select",
      "options": [
        { "id": "o-to-read", "value": "To read" },
        { "id": "o-reading", "value": "Reading" },
        { "id": "o-finished", "value": "Finished" }
      ]
    },
    { "id": "f-finished", "name": "Finished on", "type": "date" },
    { "id": "f-rating", "name": "Rating", "type": "number" },
    { "id": "f-author", "name": "Author", "type": "note" }
  ],
  "views": [
    {
      "id": "v-table",
      "name": "All books",
      "type": "table",
      "filters": [{ "fieldId": "f-rating", "op": "gt", "value": "3" }],
      "sorts": [{ "fieldId": "f-finished", "direction": "desc" }]
    },
    {
      "id": "v-board",
      "name": "By status",
      "type": "board",
      "filters": [],
      "sorts": [],
      "groupByFieldId": "f-status"
    }
  ],
  "activeViewId": "v-table",
  "pages": {
    "7f3c0a52-6f0e-4a55-9c1e-2b1d8d3a9e10": "Dune.md"
  }
}
```

The `data.csv` that goes with it:

<!-- check:database-csv -->
```csv
id,Title,Status,Finished on,Rating,Author
7f3c0a52-6f0e-4a55-9c1e-2b1d8d3a9e10,Dune,Finished,2026-11-02,5,[[Frank Herbert]]
c41b7a0e-2f8b-4c55-8a39-5d0e6f1b2a77,"Gödel, Escher, Bach",Reading,,,[[Douglas Hofstadter]]
```

| Key | Holds |
| --- | --- |
| `version` | Always `1` |
| `idFieldId` | The `id` of the field whose cells hold each row's id |
| `fields` | The fields, in on-disk column order |
| `views` | The saved views |
| `activeViewId` | The view the database opens on |
| `pages` | Row id to the path of that record's page, relative to the `.base` folder |

### Fields

| Key | Holds |
| --- | --- |
| `id` | A stable unique id. Rows, views and filters refer to the field by it, never by its name |
| `name` | The CSV column header |
| `type` | A field type from the table above |
| `options` | For `select` and `multiSelect`: `id`, `value` (what the cell holds), and optionally `label` and `color` (a palette token name) |
| `optionsSource` | For `select` and `multiSelect`: where the picker also offers values from. `{ "kind": "notes" }`, `{ "kind": "folder", "path": "..." }` or `{ "kind": "tag", "tag": "..." }` |
| `width` | Table column width in pixels |
| `hidden` | Left out of table views by default, as the id field is |
| `format` | How the whole column looks. A format, below |
| `cellFormats` | Row id to the format of that one cell, for what differs from its column |
| `formula` | The formula every cell of the column works out |
| `cellFormulas` | Row id to that cell's own formula, or `null` for a plain value typed over the column's |

### Record links and linked totals

A `relation` field (Record links in the app) names the database it links to, and a
`rollup` field (Linked total) names the `relation` field it totals through:

<!-- check:database-relation-fields -->
```json
[
  {
    "id": "f-milestones",
    "name": "Milestones",
    "type": "relation",
    "relation": { "database": "Work/Milestones.base", "key": "f-id" }
  },
  {
    "id": "f-cost",
    "name": "Milestone cost",
    "type": "rollup",
    "rollup": { "relation": "f-milestones", "field": "f-amount", "total": "sum" }
  }
]
```

| Key | Holds |
| --- | --- |
| `relation.database` | The vault path of the linked `.base` folder |
| `relation.key` | The `idFieldId` of that database, which finds it again after it is renamed or moved outside the app |
| `rollup.relation` | The id of a `relation` field of this database |
| `rollup.field` | The id of a field of the linked database. Left out for `count` |
| `rollup.total` | `count`, `sum`, `average`, `min` or `max` |

- `count` counts the linked records that exist. The others read `rollup.field`; `min` and
  `max` of a date field answer with a date.
- An id that no row has stays in the cell and counts for nothing.
- A record's page mirrors a link as the linked records' titles. Whoever can read the page
  can read them, also an assistant whose folder scope leaves the linked database out.
  While the linked database is gone or cannot be read, the page keeps the titles it has,
  even when a link is taken out of the cell. Clearing the cell clears them.
- `data.csv` holds the result. The app works it out again as it opens the database, and
  saves it with the next change made to that database, so changing a linked record never
  rewrites the files of the databases that total it. Another program may read the older
  result until then.
- A total whose database is not in the vault, or whose field is gone, is `#REF!`.

### Formats

A format says how a cell looks, never what it holds: `data.csv` keeps `2400` under
`$2,400.00`. Every key is optional. A cell takes each key from its own entry in
`cellFormats`, then from the field's `format`. `null` or `false` in a cell's entry means
"not the column's".

| Key | Holds |
| --- | --- |
| `number` | `number` (`1,234.50`), `currency` or `percent`. Left out, the cell reads as stored |
| `currency` | An ISO 4217 code, such as `USD`, for `currency` |
| `decimals` | Digits after the decimal point, 0 to 10 |
| `bold`, `italic`, `wrap` | `true` |
| `color`, `fill` | A palette name: `gray`, `red`, `yellow`, `green`, `teal`, `blue` or `purple` |
| `align` | `left`, `center` or `right` |

### Formulas

A formula is stored with its `=`, and with columns named by field id: `{@f-budget}` is the
cell in the same row, `{f-budget}` is the whole column. The app shows and reads them by
name, as `[@Budget]` and `[Budget]`, so renaming a column never breaks a formula.

<!-- check:database-formula-field -->
```json
{
  "id": "f-left",
  "name": "Left",
  "type": "number",
  "format": { "number": "currency", "currency": "USD", "align": "right" },
  "formula": "={@f-budget}-{@f-actual}"
}
```

- Text, number, date and checkbox fields can hold formulas; the id field cannot.
- A cell of `data.csv` that starts with `=` is plain text. Only `formula` and
  `cellFormulas` make a formula.
- `data.csv` holds the result, or an error such as `#DIV/0!`. The desktop app, its `zn`
  and its MCP server work results out again as they read a database and whenever they
  change one.
- A result edited by hand in `data.csv` does not last: the formula wins.

### Views

| Key | Holds |
| --- | --- |
| `id`, `name` | A unique id and the name on the view's tab |
| `type` | `table` or `board` |
| `filters` | Conditions: `fieldId`, `op`, and `value` where the operator takes one |
| `filterConjunction` | `and` (the default: match all) or `or` (match any) |
| `sorts` | `fieldId` and `direction` (`asc` or `desc`), applied in order |
| `pickedRowIds` | When present, the view shows only these rows, then filters and sorts them |
| `columnOrder`, `hiddenFieldIds`, `columnWidths` | Table views: display order, fields left out, and per-view widths |
| `totals` | Table views: field id to `sum`, `average`, `count`, `min` or `max`, shown in a row under the table. Never written to `data.csv` |
| `hideRowNumbers` | Table views: `true` to leave out the row numbers |
| `groupByFieldId` | Board views: the field the columns come from. It must be a `select` field |
| `boardColumnOrder` | Board views: option values in column order |
| `cardFieldIds` | Board views: the fields shown on each card |

Filter operators:

<!-- generated:database-filter-ops -->
| `op` | Keeps a row when |
| --- | --- |
| `is` | The cell equals `value` |
| `isNot` | The cell does not equal `value` |
| `contains` | The cell contains `value` |
| `notContains` | The cell does not contain `value` |
| `isEmpty` | The cell is empty |
| `isNotEmpty` | The cell has a value |
| `gt` | Number greater than `value` |
| `lt` | Number less than `value` |
| `before` | Date before `value` |
| `after` | Date after `value` |
| `checked` | Checkbox is checked |
| `unchecked` | Checkbox is not checked |
<!-- /generated:database-filter-ops -->

A schema that cannot be read is repaired rather than refused: an `idFieldId` or
`activeViewId` that names nothing falls back to the first field or view, a view of an
unknown type is dropped, and a schema left with no views gets the default ones. A key
inside a field or a view that this version does not know is kept as it was found.

## Record pages

A record can have a page: an ordinary note inside the database's folder, for everything
that does not fit in a cell. The app and `zn` write a new page beside `data.csv`; an
import from Notion puts pages under `pages/`. Both places are read.

- The page opens with the record's fields as flat frontmatter. The id field and the
  title field are left out: the title is the page's heading. An empty field is written
  as a bare `key:`.
- The frontmatter mirrors the row. It is rewritten from the row when the row changes, so
  the row is the truth and an edit made in the frontmatter does not last.
- `pages` in `schema.json` maps a row id to its page. A page that exists but is not
  mapped (a note named after the record, in the database folder or in `pages/`) is
  adopted when the record is opened, instead of a second page being written beside it.
- A record's title is the value of the first field that is not the id field.

## From the command line

`zn` reads and changes databases without the app:

| Command | Does |
| --- | --- |
| `zn base list` | Lists every database in the vault |
| `zn base create <title>` | Creates a database with one text field, `Name` |
| `zn base rows <base>` | Lists a database's rows |
| `zn base get <base> <row>` | Shows one row, by id or by title |
| `zn base add <base> --set Field=Value` | Adds a row. `--body` also creates its page |
| `zn base set <base> <row> --set Field=Value` | Sets fields on a row |
| `zn base convert <base>` | Turns a loose CSV into a `.base` folder, typing each column from its cells |
| `zn base pages <base>` | Gives every record without a page its page |

`<base>` is a title or a path. Every command takes `--json`.

## From an AI assistant

The MCP server's `list_databases`, `describe_database`, `list_records` and `read_record` read
databases, and `create_record`, `update_record` and `delete_record` change records.
`create_database`, `update_database`, `delete_field` and `delete_view` change what a database
looks like, under these rules:

- A call is checked as a whole and written once. One that is refused writes nothing, and one that fails partway puts the
  schema back.
- Two fields, or two views, of a database cannot share a name, in any case.
- Changing a field's type rewrites no value. The answer counts the values that do not fit.
- An option records still hold, a field another formula reads, and a record links field a linked
  total uses cannot be removed.
- Record links and linked totals can be read, renamed, and used in views, filters and sorts. They
  are set up in the app: a call that would make one, or change a field to or from one, is refused.
- A field of a type the server does not know, and any key of `schema.json` it does not know,
  stays as it is.
- Record pages follow a changed field. A property the database did not write stays, and a field
  that would take its name is refused.

## Related docs

- [Tasks Reference](./tasks-reference.md)
- [Vault and Folder Model](./vault-and-folder-model.md)
