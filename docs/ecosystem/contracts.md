# Shared contracts

Several programs read and write the same vault and speak the same protocols. This page
lists every agreement between repositories and what keeps it honest. The rule behind all of
it: the desktop repo is the specification. Other repos copy its fixtures and mirror its
behaviour; they never regenerate expected results from their own implementation.

## Fixtures copied into other repos

`packages/bridge-contract/fixtures/` (its README is authoritative):

| Fixture | Copied into | Checks |
| --- | --- | --- |
| `self-hosted-http.json` | znserver `internal/httpserver/testdata`, tui `internal/remote/testdata` | the HTTP API shape |
| `task-roundtrip.json`, `task-subtasks.json` | znserver `internal/vault/testdata`, tui `internal/vault/testdata` | task line parsing and writing |
| `trash-origins.cases.json` | znserver and tui `internal/vault/testdata` | where a restored note goes back to |
| `one-line.json` | znserver and tui `internal/vault/testdata` | the One line a day line format, its folder name, and what a write keeps |
| `database-formulas.cases.json` | tui `internal/database/testdata` | what every formula function, operator and error in a `.base` database answers |
| `aliases.cases.json` | znserver `internal/vault/testdata`, tui `internal/database/testdata` | which names a note's `aliases` gives, and how a record page and a note cell keep them |
| `database-relations.cases.json` | not copied yet: tui needs it before it writes databases with Record links or Linked totals | how a link cell is written, and what a linked total answers |
| `mcp-scope.json` | tui `internal/mcp/testdata` | MCP path scoping, and what the database tools accept, store and answer |
| `mcp-instructions.md` | tui `internal/mcp/testdata` | the MCP server's instruction text, byte for byte. Generated from `apps/desktop/src/mcp/instructions.ts` with `UPDATE_CONTRACT_FIXTURES=1` |

Each copy sits beside a `.source.json` recording the upstream path and SHA-256.
`npm run sync:contract-fixtures -- --server <znserver checkout>` (or `-- --tui <checkout>`,
or `ZENNOTES_SERVER_DIR` / `ZENNOTES_TUI_DIR`) writes them; `npm run check:contract-fixtures`
compares. tui's Go tests verify the hashes; znserver's do not, so only the desktop-side check
catches drift there. tui's `.gitattributes` forces LF in its testdata so the hashes match on
Windows.

Case tables in shared-domain that other repos mirror by hand:
`packages/shared-domain/src/task-where.cases.json` (the `where:` Tasks filter, ported from
tui's grammar) and `task-recurrence.cases.json` (copied into tui; not in the sync script's
list).

## Logic that exists in several copies on purpose

The biggest foot-gun in the ecosystem. Change one copy, change all of them, in the same
release, with the fixtures above proving they agree.

| Logic | Copies |
| --- | --- |
| `stripCodeContent` (masks code before scanning `#tags` and `[[links]]`) | shared-domain `tag-scan.ts`, desktop `main/vault.ts`, desktop `mcp/vault-ops.ts`, app-core `lib/wikilinks.ts`, znserver `internal/vault/parse.go`, tui `internal/vault/parse.go` |
| The task line parser | the editor, the Node CLI, the MCP server, znserver, tui |
| System folder paths (Inbox, Quick Notes, Archive, Trash can map anywhere) | shared-domain `system-folder-paths.ts` (normative), desktop `mcp/vault-ops.ts`, znserver `types.go`, tui `settings.go` |
| Trash origins (`.zennotes/trash-origins.json`) | shared-domain `trash-origins.ts` (`followMove`), desktop `vault.ts`, `mcp/vault-ops.ts`, portable-vault `vault-fs.ts`, znserver, tui |
| One line a day (`- 2026-12-21 (21:14 @ Lisbon) text`, one note per year) | shared-domain `one-line.ts` (normative), tui `internal/vault/one_line.go`; znserver `internal/vault/one_line.go` has only the folder rules |
| Database formulas (`={field}*2` in `schema.json`, results in `data.csv`) | shared-domain `database-formulas.ts` (normative), tui `internal/database/formulas.go`, `formulas_functions.go`, `formulas_values.go` |
| A note's aliases (`aliases` / `alias` in the frontmatter) | shared-domain `frontmatter.ts` (`frontmatterAliases`, `yamlListItems`; normative), znserver `internal/vault/parse.go`; tui `internal/vault/yaml_list.go` has only the list reader, for record pages |
| Workflow op fields | three copies, marked in each |
| Cloud sync protocol and paths | shared-domain `cloud-sync.ts`, `cloud-sync-filesystem.ts`; znserver `sync_protocol.go`, `sync_paths.go` (checked by znserver's sync-engine CI job against the desktop source) |

Never join a literal system folder name (`path.join(root, 'inbox')` or Go
`filepath.Join(root, "inbox")`): resolve it through the settings.

## Pinned artifacts

| Pin | Lives in | Points at |
| --- | --- | --- |
| `web-artifact/manifest.json` | znserver | the `web-<ver>` release of this repo, every file hashed |
| `vendor/zennotes/manifest.json` | both phone repos | the `core-<ver>` release of this repo |
| `resources/share-viewer/manifest.json` | website (private) | the `viewer-<ver>` release of this repo |
| `apps/desktop/terminal-release.json` | this repo | a signed `zn` release of tui |
| `tooling/server-release.json` | this repo | a znserver release, for `npm run dev:server` |
| `go.mod` `require github.com/ZenNotes/tui` | znserver | the tui tag whose `mcpserver` package znserver serves at `/mcp` |
| `integration/cloud-engine/testdata/zennotes-ref` | znserver | the desktop commit whose sync engine CI runs |

## Formats every program shares

- **The vault.** Plain `.md` files. `.zennotes/vault.json` holds vault settings (desktop,
  znserver and tui read it; a new field needs adding to the TypeScript and Go clone
  functions). Also under `.zennotes/`: templates, workflows, comments, note metadata,
  `trash-origins.json` (never synced), the server's `sync/` store.
- **`attachements`** is the misspelled legacy attachments folder name, and it is
  load-bearing. Never fix it, and never add recognition of `attachments` (Obsidian's
  default folder, so doing that would swallow Obsidian vaults).
- **`config.toml`** in the config folder holds the portable preferences, shared by the
  desktop and `zn`. Both carry through tables they do not know. `credentials.toml` and
  `workspaces.toml` beside it belong to `zn`.
- **`zennotes://` links**: `open`, `open-window`, `new`, `daily`, used by the Raycast
  extension, the web clipper, the MCP tools' `link` field and the phones' widgets.
- **Desktop integration protocol** between the desktop and `zn` is version 1; note command
  names, JSON shapes and stable task ids are part of it.
