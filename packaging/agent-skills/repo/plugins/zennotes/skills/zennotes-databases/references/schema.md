# `schema.json`

Read this before editing a database's `schema.json` by hand. Prefer asking the user to
make the change in the app: it keeps the schema and the CSV in step for you.

## Shape

| Key | Holds |
| --- | --- |
| `version` | Always `1` |
| `idFieldId` | The `id` of the field whose cells hold each row's id |
| `fields` | The fields, in the same order as the CSV's columns |
| `views` | The saved views |
| `activeViewId` | The `id` of the view the database opens on |
| `pages` | Row id to the path of that record's page, relative to the `.base` folder |

A field:

| Key | Holds |
| --- | --- |
| `id` | A unique string that never changes. Rows, views and filters refer to the field by it |
| `name` | The column header in `data.csv` |
| `type` | One of the field types in `SKILL.md` |
| `options` | For `select` and `multiSelect`: `{ "id", "value" }` for each choice. `value` is what the cell holds |
| `hidden` | `true` to leave the field out of table views by default, as the id field is |
| `format`, `cellFormats` | How the column looks, and row id to what one cell does differently. Looks only: the CSV keeps the plain value |
| `formula`, `cellFormulas` | The column's formula, and row id to one cell's own. See Formulas below |

A view:

| Key | Holds |
| --- | --- |
| `id`, `name` | A unique id and the name on the view's tab |
| `type` | `table` or `board` |
| `filters` | Conditions, each `{ "fieldId", "op", "value" }`. Operators below |
| `filterConjunction` | `and` (the default) or `or` |
| `sorts` | `{ "fieldId", "direction" }` with `asc` or `desc`, applied in order |
| `columnOrder`, `hiddenFieldIds` | Table views: field ids in display order, and the fields left out |
| `totals` | Table views: field id to `sum`, `average`, `count`, `min` or `max`, shown under the table and never written to the CSV |
| `groupByFieldId` | Board views: the field the columns come from. It must be a `select` field |
| `boardColumnOrder`, `cardFieldIds` | Board views: option values in column order, and the fields shown on a card |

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

## Formulas and formats

A formula starts with `=` and names columns by field id: `{@f-budget}` is the cell in the
same row, `{f-budget}` the whole column, as in `={@f-budget}-{@f-actual}` or
`=SUM({f-actual})`. The functions are the common spreadsheet ones. The CSV holds the
result, so read it like any other value, and do not edit it: the formula writes over it.
A cell in `data.csv` that starts with `=` is plain text, not a formula.

A format can hold `number` (`number`, `currency`, `percent`), `currency` (`USD`),
`decimals`, `bold`, `italic`, `wrap`, `color` and `fill` (`gray`, `red`, `yellow`,
`green`, `teal`, `blue`, `purple`) and `align`. In a number cell, always write the plain
number (`2400`, never `$2,400.00`).

## Adding a field by hand

1. Add the field to `fields`, with a new unique `id`, at the position its column will have.
2. Add its `name` to the header row of `data.csv` at the same position.
3. Add a cell at that position to every row. An empty cell is fine.

Keep everything you did not mean to change exactly as it was, including keys this page
does not mention: newer versions of ZenNotes add some.

## Do not

- Change a field's `id` or the `idFieldId`.
- Rename a column in `data.csv` without renaming the field's `name` to match, or the
  reverse. Columns are matched to fields by name, so a mismatch empties the column.
- Remove a select option that rows still use.
- Edit `pages` to point at a note you made yourself. Use `zn base pages`.
