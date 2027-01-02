---
name: zennotes-databases
description: Read and change ZenNotes databases, the .base folders that hold a table of records with typed fields, table and board views, and a page note per record. Use when the user asks for a database, table of records, tracker, reading list, CRM, inventory or project Kanban board in ZenNotes, wants rows added, updated or queried, mentions a .base folder, data.csv or schema.json, or wants a CSV turned into a database.
---

# ZenNotes databases

A database is a table of records with typed fields, shown as a table or as a board. On
disk it is one folder whose name ends in `.base`:

```text
Reading list.base/
  data.csv       the rows, one record per line, with an id column
  schema.json    field types, select options, views, and which page belongs to which row
  Dune.md        a record's page: a note for one row, here or under pages/
```

The folder name without `.base` is the database's title. A project Kanban board is a
database that opens on a board view. (The Kanban in the Tasks view is something else: a
view over task lines. See zennotes-tasks.)

## Change rows through `zn base`

The two files have to agree with each other, and the app rewrites both. So read with
anything, but write rows through `zn`:

```bash
zn base list --json                                   # every database in the vault
zn base rows "Reading list" --json                    # its rows
zn base get "Reading list" "Dune" --json              # one row, by id or by title
zn base add "Reading list" --set Title="Dune" --set Status="To read" --json
zn base set "Reading list" "Dune" --set Status="Reading" --set Rating=5 --json
```

- `<base>` is a title or a path. `<row>` is a row id or the value of its title field,
  which is the first field that is not the id.
- `--set Field=Value` names a field by its column header, and fails for a field the
  database does not have. A value that is not yet an option of a select field becomes
  one.
- `zn base add ... --body "text"` also creates the record's page with that body.
  `--body -` reads the body from standard input.
- `zn base pages "Reading list"` gives every record without a page its page.
  `--dry-run` shows what it would do.

## Making a database

`zn` adds rows but not fields, so the fields are decided when the database is made.
Three ways, simplest first:

1. **One column is enough:** `zn base create "Reading list" --folder inbox/Projects --json`
   makes a database with a single text field, `Name`.
2. **From a table of data:** write `Reading list.csv` with a header row and the rows,
   then `zn base convert "Reading list"`. It becomes a `.base` folder in the same place,
   with an id column added and each column typed from its cells: number, checkbox, date,
   otherwise text.
3. **With select fields, note links or a board view:** write the folder yourself. Create
   `Reading list.base/`, a `schema.json` like the example below, and a `data.csv` that
   holds only the header row. Then add the rows with `zn base add`, which gives each one
   its id.

To add a field or a view to a database that already has rows, ask the user to do it in
the app, or edit `schema.json` by the rules in `references/schema.md`.

## Cells

Every cell is text in the CSV. The field's type says how to write it:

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

An empty cell is always allowed. Quote a cell that holds a comma, a quote or a line
break, the usual CSV way.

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
      "filters": [],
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
  "activeViewId": "v-table"
}
```

<!-- check:database-csv -->
```csv
id,Title,Status,Finished on,Rating,Author
7f3c0a52-6f0e-4a55-9c1e-2b1d8d3a9e10,Dune,Finished,2026-11-02,5,[[Frank Herbert]]
c41b7a0e-2f8b-4c55-8a39-5d0e6f1b2a77,"Gödel, Escher, Bach",Reading,,,[[Douglas Hofstadter]]
```

The CSV's header row is the field names, in the order of `fields`. The `id` column
gives each row a stable identity. Never change or reuse an id: views, pages and links
find the row by it.

## Record pages

A record can have a page: a note inside the database's folder, for everything that
does not fit in a cell. The page starts with the record's fields as frontmatter, then a
heading with the record's title, then free text. `pages` in `schema.json` records which
note belongs to which row.

- Change a field with `zn base set`. The page's frontmatter is a mirror of the row and is
  rewritten from it, so an edit made there is lost.
- Change the text below the frontmatter like any other note.
- Link to a record by linking to its page: `[[Dune]]`.

## Reading without `zn`

Read `schema.json` first, then `data.csv`. Match columns to fields by header name, not
by position. To find the database a file belongs to, walk up to the folder whose name
ends in `.base`.

An older layout is still read: a loose `Name.csv` with `Name.csv.base.json` beside it.
It cannot hold record pages until it is converted.
