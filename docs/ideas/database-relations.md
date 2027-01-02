# Links between databases, and totals over them

A field whose cells link to records of another database, and a field that works
out a number from the records it links to. Asked for in #1218 ("Support
relations and rollups between databases").

> **Status (January 2027).** BUILT, planned for 2.106.0. Adib chose the recommended
> answer to all four decisions on 2027-01-02. What ships is described in the
> in-app manual ("Link records between databases") and, for the file format, in
> [databases-reference.md](../reference/databases-reference.md). Still open: the
> Go programs (`zn`, its MCP server, and the server's `/mcp`), the other side of
> a link, and the rest of the "Waiting" list under Decision 4.

The example throughout: a `Projects` database, a `Milestones` database with a
`Cost` and a `Due` field, and a project that shows its milestones, what they
cost together, and the last due date.

## What is true today

Checked against 2.105.0 by running the code, not only by reading it.

| Question | Answer |
| --- | --- |
| Does a row have a stable id on disk? | Yes. `data.csv` has an id column, a UUID per row, and `idFieldId` in `schema.json` names it |
| Does it survive edits made outside the app? | Yes, while the column is kept. Rows can be reordered, and columns too |
| A row added outside without an id? | **Each read gives it a new id, and no read writes it.** Two reads of one file gave two ids. It becomes stable when the app next saves that database |
| A row copied outside, id included? | Both rows keep the same id. Nothing removes duplicates |
| Import (CSV, Notion, a Markdown table) | Ids are written at import. A CSV with its own unique `id` column keeps it, so an id is **not always a UUID**: `INV-001` and `Q3, draft` are both possible |
| A copied `.base` folder | Same row ids, same field ids. A row id alone does not say which database it is in |
| Cloud sync | `data.csv` merges line by line, a line being a row in nearly every case, so two devices that edit different rows both keep their ids and links. Two devices that change one line get a conflict |
| Old builds, and field types they do not know | The cell reads as text. The field keeps every key inside it. **A key at the top level of `schema.json` is dropped** on the next schema save |
| A formula that reads a field of an unknown type | It reads the stored text: `=[@Total]*2` over a stored `21` gives `42`, in the app and in the Go programs |
| A formula with a function a build does not know | It answers `#NAME?`, and that build **writes `#NAME?` into `data.csv`** |

The last three decide most of what follows.

## The link field

### Decision 1: what a cell holds

Chosen: the row ids, separated by spaces.

```csv
id,Name,Milestones,Milestone cost
4f0c…,Website,7f3c0a52-… c41b7a0e-…,5400
```

- Renaming a record touches nothing else, because its name is stored once, in its
  own row. That is the point of the request.
- An id from an imported CSV may hold a space, a comma or a `%`. Those
  characters, and only those, are percent-encoded (`Q3%2C%20draft`). A UUID is
  never changed. Commas are also accepted as separators when reading, for cells
  written by hand.
- The cost: `data.csv` on its own does not say which milestones those are.

The other choice is to store the title beside the id, `[Design](7f3c0a52-…)`.
The CSV then reads well on its own, and older builds show a name. But every copy
goes stale when the record is renamed, unless the rename rewrites every database
that links to it, open or not, on every device. A file that says the wrong name is
worse than one that says none.

`[[wikilinks]]` are not an option: they would read as note links in every program
that already parses them.

### How the other database is named

The field carries the link's target, inside the field, where old builds keep it:

```json
{
  "id": "f-milestones",
  "name": "Milestones",
  "type": "relation",
  "relation": { "database": "Work/Milestones.base", "key": "0b6d…" }
}
```

- `database` is the vault path of the folder.
- `key` is the target's own `idFieldId`. Every database already has one, it is a
  UUID made when the database was made, and every program keeps it. So a database
  gets a lasting identity with no new key and no change to its files.

Finding the target:

1. The database at `database`, if its `idFieldId` is `key`. This is every normal
   case and costs one small read.
2. Otherwise, the one other database in the vault whose `idFieldId` is `key`. This
   is a target renamed or moved, in the app, in a file manager or by sync. The
   field is corrected in memory and the correction is saved with the next change.
   Two matches (a copied folder, or a schema written by hand with `"f-id"`) are no
   match: guessing would link to the wrong records. That holds for a database that
   links to itself and has a copy too.
3. Otherwise, whatever is at `database`. A target whose `schema.json` was deleted
   and made again has a new key and the same row ids. The app stores that new key
   with the next record picked, so the new links do not go back to the old database
   if it returns. The MCP tools do not store it yet.
4. Otherwise it is missing.

One limit: with a single copy of a database in the vault, trashing the original
looks the same as renaming it, so the links move to the copy. The ids stay valid,
and choosing the original again after restoring it puts the field back.

| The target is | The cell shows | On disk |
| --- | --- | --- |
| Renamed or moved | No difference | Path corrected with the next change |
| In Trash, or deleted | Muted "Missing record" chips. Restoring it brings them back | Ids kept |
| Not readable right now (a server that does not answer) | Muted chips | Ids and results kept as they were |
| There, but the row is gone | One muted chip for that link. Totals skip it | Id kept until someone removes it |

Ids are never pruned behind someone's back, which is what picked rows already do.

Rows without a saved id are the one trap. Linking to a row that only has a
temporary id would break at the next read, so linking to one saves the target
database first.

### One direction

The link is stored on one side. A link stored on both sides is two files that can
disagree after a sync conflict or an edit outside the app, with nothing to say
which is right.

The other side can still be **shown**: a field on Milestones that lists the
projects linking to it, worked out from the one stored link and never written by
hand. It can be added later without a change to the format above.

## The total

### Decision 2: a field of its own, or functions in formulas

Chosen: a field of its own.

```json
{
  "id": "f-cost",
  "name": "Milestone cost",
  "type": "rollup",
  "rollup": { "relation": "f-milestones", "field": "f-m-cost", "total": "sum" }
}
```

- `total` is `count`, `sum`, `average`, `min` or `max`, the same five as the total
  row. `count` needs no `field`.
- **Older programs stay correct.** They do not know the type, so they show the last
  result and leave it alone. A new function such as `=SUMLINKED(…)` would have every
  older desktop, phone and `zn` write `#NAME?` over the result on their next save.
- Formulas need nothing new. `=[@Budget]-[@Milestone cost]` already works, in every
  version, because the result is an ordinary cell.
- It is set up from a menu, with no syntax to learn.

Rules, which a shared fixture file will pin down for every program:

- Only links to rows that exist count, each row once.
- Text in the other field is skipped, as SUM skips it. An error there is the answer
  here.
- With nothing linked, count and sum are `0`, and average, min and max are empty.
- Min and max of dates give a date, also of dates a formula works out.
- Amounts that cancel out give `0`, with no leftover from binary fractions.
- A missing database, link field or target field gives `#REF!`.

### Circles

A total can read a formula or another total, in any database. Cells are worked out
one at a time, each database once, so what matters is whether a **cell** depends on
itself, not whether two databases point at each other. A `Tasks` database whose
tasks link to subtasks can total the subtasks' totals. A cell that does depend on
itself answers `#CIRC!`, as in formulas today.

A chain of linked totals, such as a ledger where each row adds to the one before it,
has no limit of its own: past 500 deep it is taken up again from there. Formulas that
only read each other keep the limit they share with the Go programs, which need the
same rule for linked totals when they learn them.

### When results change, and when they are saved

The same rule formulas have now:

- Worked out again whenever a database is opened, and at once in every open database
  when a linked record changes.
- Saved to `data.csv` with the next change to **that** database, never because it was
  opened and never because another one changed.

So editing a milestone writes `Milestones.base` only. Writing every database that
reads from it would turn one edit into several file changes, and every stored result
is a line two devices can disagree on. The cost is that a program that reads
`data.csv` alone can see an older result until Projects is next changed.

## What older and other programs show

| Program | Link field | Total field |
| --- | --- | --- |
| ZenNotes before this | The ids, as text. Editable, so an id can be damaged by hand | The last saved result, as text. Formulas that use it still work |
| iPhone and Android | As above until they get the next core, then all of it | As above |
| Web client | All of it, with the release | All of it |
| `zn` and its MCP server, the server's `/mcp` | The ids, until the Go code learns the type | The last saved result, until then |
| A spreadsheet | The ids | The last saved result |

Nothing loses data: field keys it does not know survive every program's save.

A client given only some folders over MCP sees the ids of records it may not see,
never their titles, and results as last saved. The exception is a record's page: the
app writes the linked titles into it, and whoever can read the page reads them.

## Releasing it before the other programs know it

Everything in this repo ships together: the desktop app, its MCP server, and the
web client. The rest was tested on 2027-01-02 with the released `zn` 0.25.3 on a
linked pair of databases:

| Released program | Reading, and changing another field | Changing one of the two fields |
| --- | --- | --- |
| `zn`, its MCP server, its terminal table, and a server's `/mcp` | Ids and the last result are shown. Both fields, the ids and the results stay as they were | **Nothing stops it.** A title typed into a link is stored as it is, and reads as "Missing record" in the app. A number typed over a total stays until the app next works it out |
| iPhone and Android | The same, by the shared rules for a type they do not know. Not tried on a phone | The same: both are text cells there |

So no program loses a link by itself, and a wrong one is put right by picking the
record again. Two things are left. An assistant that is asked to fill in a link and
runs on `zn` is told the write worked when the link leads nowhere. And by its code
(`ComposePageBody`), `zn` writes row ids over the titles on a record's page whenever
it changes that record, until the app writes the page again. The release should
therefore carry a `zn` that refuses a write to a type it does not know and leaves
the page's line for such a field alone. Reading the links, and the phones, can follow.

What each needs for the whole of it:

- **`zn` (ZenNotes/tui):** the two types, the cell format, finding the linked
  database, and the totals, proved by `database-relations.cases.json`. Then
  titles in `zn base` and the terminal table, and the MCP answers and refusals
  of `database-tools.ts`.
- **The server:** the `zn` version that has them.
- **The phones:** the next core package, and a check of the picker by touch.

### The tools that create databases and fields (ZenNotes/znserver#134)

In this version an assistant reads the two types, renames them, shows them in
views, and filters and sorts by them. It does not make them or change a field to
or from them: `create_database` and `update_database` refuse and say that the app
does it. `LINKED_TYPES` in `packages/shared-domain/src/database-design.ts` holds
that list, and `mcp-scope.json` holds the answers.

- A link field that a linked total uses cannot be deleted before the total.
- Pages of records keep titles when fields change. Where the linked database is out
  of a client's reach, a page keeps the line it has, under the field's new name.
- Filters: links take contains, notContains, isEmpty and isNotEmpty; a total takes
  the number operators, or the date ones when it totals a date.

To let the tools make them later: a `relation` takes the database it links to and
stores `relationTo(target)`, and may only name one the client can see. A `rollup`
takes the link field, a total and the field to total, by name. Changing a type
converts the cells, with `linkFieldTo` and `unlinkField`, which are in
`packages/app-core/src/lib/database-relations.ts` and would move to
`packages/shared-domain`.

## Speed

Opening a database also reads the ones it links to, and those they total from, each
once, before the table is drawn. The picker lists a few dozen matches at a time. Finding a record by id uses an
index built once per load. Target: two linked databases of 5,000 rows add no delay
anyone can feel, measured before this ships. A database with no link fields does no
extra work at all.

## Decision 3: names

`docs/ideas/database-note-links.md` rejected "Relation" for note links, because a
label must carry meaning without a databases glossary. The same reason holds here.

| | Chosen | The usual database words |
| --- | --- | --- |
| The link field | **Record links**, beside "Note link" and "Note links" | Relation |
| The total field | **Linked total**, beside the "Total" the table has | Rollup |

The manual names both words, so a search for "relation" or "rollup" finds the page.
On disk the types are `relation` and `rollup` either way: short, and what someone
writing a `schema.json` by hand would guess.

## Decision 4: the first version

Version one:

- Record links: pick one or more records of one other database (or the same one), by
  keyboard, with search. Chips show the records' current titles. A click opens that
  database at the record.
- Linked total: count, sum, average, min and max.
- Sort by either, and filter: contains, does not contain, is empty, is not empty for
  links, and the number or date filters for totals.
- The MCP tools read links as id and title, and take either when writing.
- Chips and totals on boards. Titles, not ids, in a record page's properties.

Waiting, each possible later without changing what is stored:

- Showing the other side (the projects of a milestone).
- Allowing only one record in a field.
- Showing another field's values instead of a total ("the client's email").
- Counting only some records ("milestones that are done").
- Creating a record from the picker.
- Titles of linked records in formulas. Until then a formula reads the ids.
- Links in backlinks and Atlas, which the note link design left out for the same
  reason.

## Changing a field's type

There is no undo in a database, so nothing is lost without asking.

- To Record links: text that matches one record's title, or its id, becomes a link to it. Anything
  that matches none is listed in a confirmation before it is cleared.
- From Record links: the cells become the titles they showed.
- To Linked total: asks first when typed values would be replaced, as filling a column
  with a formula does.
- From Linked total: the results stay behind as plain values.
