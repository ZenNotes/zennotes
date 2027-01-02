# Vault behavior and self-hosted HTTP fixtures

These JSON cases describe behavior shared by independent implementations. They
contain note bytes, operations, and expected results, with no runtime dependency.
The fixture schema has its own version; product versions do not change it.

`self-hosted-http.json` defines the existing `self-hosted-http-v1` baseline for the
web bridge and TUI remote adapter: capabilities, bearer authentication, browser
session cookies, note fields, exact UTF-8 note bytes, and missing/directory errors.
Go runs it at both `/` and `/notes`. Writes retain the existing last-write-wins
behavior; this is not the revision-based Cloud save protocol. Additive fields are
compatible. Breaking route, authentication, status, or field changes need a new
protocol marker and an explicit consumer migration.

The HTTP baseline exposed two Go gaps corrected during this migration: session
cookies now cover the configured URL prefix, and metadata includes `assetEmbeds`
as required by the bridge contract. Go invalidates old metadata caches so unchanged
notes receive the new field too.

`task-roundtrip.json` covers due-date writes, in-progress state, fenced examples,
preserving unrelated Markdown bytes, and assigning the local calendar day near
midnight. `localNow` is `[year, month, day, hour, minute]`, with a one-based month,
interpreted in the executing host's local timezone. All `expectedAfter` fields
must match; implementations may expose additional metadata.

TypeScript runs these through `shared-domain/src/task-roundtrip.test.ts`. Run the
timezone cases in both directions from UTC:

```sh
TZ=America/Los_Angeles npm run test:run --workspace @zennotes/shared-domain -- task-roundtrip
TZ=Pacific/Auckland npm run test:run --workspace @zennotes/shared-domain -- task-roundtrip
```

The Go server (ZenNotes/znserver) runs the same cases in `internal/vault/task_roundtrip_contract_test.go`.
Its client sends the edited Markdown; the server verifies storage and parsing
before and after that write. The JSON and SHA-256 provenance are vendored in its
`testdata` directory so `go test ./...` needs no Node or sibling checkout.

`task-subtasks.json` is which task a task is a subtask of (ZenNotes/zennotes#1028):
the `parentId` each scanned task carries, read from the note's list structure
(content columns, plain bullets that own the task under them, glued checkboxes
that are prose, blockquotes, fences) and pointing a task note's unowned
checkboxes at its file task. `expectedTasks` is the whole listing for the note,
file task first, and a task without `parentId` must carry none. The Kanban
board folds subtasks into their parent's card from these links, and its
progress bar counts what the note's `2/5` chip counts. TypeScript runs it in
`shared-domain/src/task-subtasks.test.ts` (and app-core's
`lib/kanban-subtasks.test.ts` checks the same bodies against the editor's
chip); the Go server runs it in `internal/vault/task_subtasks_contract_test.go`.

`mcp-scope.json` is scoped MCP access (ZenNotes/tui#21): what an MCP client
launched with `--allow-path`, `--deny-path`, `--read-only` or `--access` may see
and change. It seeds real vaults (a root-mode vault with a symbolic link to a
hidden folder and one out of the vault, accented folder names, an inbox-mode
vault with remapped system folders), builds a scope from flags, and drives the
MCP server the way a client does: the tools it lists with their annotations,
each call's result or exact error text (`Error: ` plus `error`), and what is on
disk afterwards. `$VAULT` in `contains` / `excludes` is the vault's absolute
path. The `databases` vault and its cases hold the database tools
(ZenNotes/znserver#109) to it too: a database is one only when its `.base`
folder is shared and not in the trash (a loose `.csv` never is), one the app
never opened (no `schema.json`) is refused without a write, and each value is
stored as the app's grid stores it, with the exact refusal for one that does
not fit its field. The `recordLinks` vault holds record links and linked totals
(ZenNotes/zennotes#1218): what they answer with and without the linked database in
scope, what the field tools refuse, and that links, totals and the titles on record
pages outlast a change to the fields. `flagCases` hold the flag validation, refusals byte for byte. The
desktop's bundled server runs it in `apps/desktop/src/mcp/scope-contract.test.ts`
and the Go `zn mcp` in ZenNotes/tui `internal/mcp/scope_contract_test.go`; the
rules themselves live in `packages/shared-domain/src/mcp-scope.ts`.

Two engine differences are left out of it on purpose. Renaming a note under a
path restriction rewrites `[[links]]` in the notes the client can see in zn,
and in no note at all in the desktop's engine, which never rewrites inbound
links; both leave hidden notes untouched, which is what the fixture checks.
And `list_assets` lists every non-note file in zn but only the attachments
folders in the desktop's engine, so the fixture checks only that hidden assets
stay out.

`mcp-instructions.md` is what an MCP client is told when it connects, which is
the same whichever program answers: the desktop's bundled server or the Go
`zn mcp`. Unlike the other fixtures it is not written by hand. The words live in
`apps/desktop/src/mcp/instructions.ts`, and the fixture is that text followed by
one newline. `apps/desktop/src/mcp/instructions-contract.test.ts` fails when the
two differ (run it once with `UPDATE_CONTRACT_FIXTURES=1` to write the fixture
again), and ZenNotes/tui holds its own text to the vendored copy in
`internal/mcp/instructions_contract_test.go`. A change to the instructions is
therefore finished only when zn carries it too.

After changing a fixture, run `npm run sync:contract-fixtures -- <znserver checkout>`
(or set `ZENNOTES_SERVER_DIR`) and `npm run sync:contract-fixtures -- --tui <tui
checkout>` (or set `ZENNOTES_TUI_DIR`), then the TypeScript and Go checks in
every repository; `npm run check:contract-fixtures` with the same arguments
compares without writing. Fixture artifact publication is still pending. Do not
silently rewrite expected results to match a divergent implementation; identify
the intended behavior first.

`trash-origins.cases.json` is where a note in the trash came from, so Restore
puts it back there (2.96.0; found on the Android candidate walk, where a note
trashed from the Archive came back in the notes area). The record is
`.zennotes/trash-origins.json`, `{"version": 1, "origins": {<trash path>:
"archive" | "quick"}}`: no entry means the notes area. Its sections cover reading
(lenient: anything unreadable is an empty record), writing (sorted keys, two-space
indent, a final newline), recording a move to the trash (one from the notes area
clears a stale entry at its path), restoring, forgetting a note deleted for
good or a folder emptied, and following every other move (`move`: a rename or
Move inside the trash keeps the origin, folders included; Move into the trash
records one; Move or Archive out of it forgets it). Five programs run it: TypeScript through
`shared-domain/src/trash-origins.test.ts` (with the desktop app, its command line
and MCP copy, and the shared vault code each tested on disk against the same
record), the Go server in `internal/vault`, and ZenNotes/tui in `internal/vault`.
The record never syncs: `shouldSyncVaultPath` refuses it.

`one-line.json` is the One line a day journal: how a day's bullet reads and
writes, with its time and place, and which folder names the journal may have.
The lines live in ordinary notes that people also edit by hand, so a write must
leave everything it did not change as it was. TypeScript runs it through
`shared-domain/src/one-line-contract.test.ts`, and ZenNotes/tui through
`internal/vault/one_line_test.go`. ZenNotes/znserver runs the `folders` and
`rename` sections, the part it has a say in, through the test of the same name.

`database-formulas.cases.json` is what a formula in a `.base` database answers.
Its result is stored in `data.csv` by whichever program made the last change, so
two engines that differ in one digit rewrite each other's cells. `formulas` puts
one formula in one cell of `table`, in a column of the given type; `databases`
works out whole tables (circles, cells with a formula of their own, nonsense in
`schema.json`); `shown` is a stored formula with its columns by name; and
`typedOver` is what a value written over a formula leaves on the field. `today`
is the day `TODAY()` answers. TypeScript runs it through
`shared-domain/src/database-formulas-contract.test.ts`, and ZenNotes/tui through
`internal/database/formulas_test.go`.

`aliases.cases.json` is a note's other names (ZenNotes/zennotes#1219). `read` is
which names a note's frontmatter gives: `aliases` as a list, indented or not, an
inline list, comma text, or a whole list that was saved as one quoted text.
`page` is the frontmatter line a record page gets for a database cell, where a
quote or a bracket that was typed into the cell must not be quoted a second
time. `links` is the links of a note cell, each with the text it shows.
TypeScript runs all three through `shared-domain/src/aliases-contract.test.ts`,
ZenNotes/znserver runs `read` in `internal/vault/aliases_contract_test.go`, and
ZenNotes/tui runs `page` and `links` in `internal/database/aliases_contract_test.go`.
The server and the desktop keep what they read in one file,
`.zennotes/note-meta-cache-v1.json`, so a change to `read` needs a new cache
version in each, and never one the other has used.

`database-relations.cases.json` is what a Record links cell names and what a
Linked total over the records answers. `cells` are the spellings of a cell, the
ids it names and how it is stored again; `cases` are whole databases by path,
with the databases the vault does not have under `missing`, and the results each
row ends up with. A database that is neither given nor missing could not be
read, and a total over it stays as stored. TypeScript runs it through
`shared-domain/src/database-relations-contract.test.ts`. No other program works
these fields out yet.
