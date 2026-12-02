# Runtime and Package Map

This document describes the repo layout and what each major app/package is responsible for.

## Top-level layout

```text
apps/
  desktop/
  web/
  headless/
  share-viewer/
  quicklook/
  share-extension/
packages/
  app-core/
  bridge-contract/
  cloud-node/
  portable-vault/
  shared-domain/
  shared-ui/
tooling/
  scripts/
packaging/
docs/
```

The Go server is no longer in this repository: it lives in
[ZenNotes/znserver](https://github.com/ZenNotes/znserver) (see below). For every
repository in the ecosystem, read [the ecosystem handbook](../ecosystem/README.md).

## apps/desktop

`apps/desktop` is the Electron shell.

Responsibilities:

- BrowserWindow lifecycle
- preload bridge
- native menus
- updater
- desktop packaging
- local vault access
- remote workspace client in the main process
- desktop-only integrations such as floating windows and local file reveal

Important scripts:

- `npm run dev:desktop`
- `npm run build --workspace @zennotes/desktop`
- `npm run dist:mac`
- `npm run dist:win`
- `npm run dist:linux`

## apps/web

`apps/web` is the browser frontend shell.

Responsibilities:

- Vite development/build pipeline
- browser bootstrapping
- HTTP bridge that implements the same `window.zen` API shape for the shared UI

Important point:

The web app does not reimplement the product UI. It mounts the shared UI from `packages/app-core`.

## The Go server (ZenNotes/znserver)

The Go backend for self-hosted and future hosted modes lives in its own
repository, [ZenNotes/znserver](https://github.com/ZenNotes/znserver). It
embeds the browser artifact this repository publishes.

Responsibilities:

- HTTP API
- WebSocket watch stream
- vault access on the server host
- directory browsing and vault selection
- auth/session flow
- security headers and CORS/origin checks
- serving the embedded web bundle

Important scripts here:

- `npm run dev:server` runs the pinned release (or a checkout via `ZENNOTES_SERVER_DIR`)
- `npm run server:binary` prints the resolved server binary path

## packages/app-core

`packages/app-core` is the source of truth for user-facing product behavior.

Responsibilities:

- React app shell
- Zustand store
- editor panes
- preview
- command palette
- sidebar
- settings modal
- tags/tasks/archive/trash views
- quick notes
- folder icons and sidebar customization
- shared app behavior across desktop and web

If a feature should behave the same on desktop and browser, it should usually live here.

## packages/bridge-contract

`packages/bridge-contract` defines the runtime contract between the shared UI and the host.

It describes:

- app info and capabilities
- vault operations
- remote workspace operations
- session operations
- update state
- watchers and events

The UI depends on this interface instead of depending directly on Electron or raw fetch calls.

## packages/shared-domain

`packages/shared-domain` contains shared types and models that are not renderer-specific.

Examples:

- tasks
- MCP client state
- shared domain types used across runtimes

## packages/cloud-node

`packages/cloud-node` is the Node host of ZenNotes Cloud sync: everything a
process with a filesystem needs to sign in, link a folder to a Cloud vault and
sync it, and nothing that needs Electron.

It holds:

- the API client with direct uploads and rate limiting
- the repository and sync-state store over a folder on disk
- streamed, verified downloads
- sign-in with PKCE and its loopback callback server
- the sync service that ties those together
- atomic file writes, which the rest of the desktop main process uses too
- a download transport on Node's own `http` modules, which the command line client
  uses in place of the built-in `fetch` (`cloud-download-fetch.ts` says why)
- where each of the two programs keeps its links, and the mark the client leaves in a
  folder, so each can refuse a folder the other syncs (`cloud-sync-hosts.ts`)

The sync engine itself (planning, merging, conflicts, encryption) is in
`packages/shared-domain`. The desktop app supplies what is the app's: the secret
store, the window barrier, IPC, and the vault layer the service is handed for
the one case where sync applies vault settings.

It exists as its own package so that a second Node host, the headless client in
`apps/headless`, can use the same code instead of a copy.

## apps/headless

`apps/headless` is `zn-cloud`, a command line that signs in to ZenNotes Cloud,
links a folder to a Cloud vault and syncs it, on a machine with no ZenNotes app.
It is the fourth host of the sync engine, after the desktop app and the two
phones. It is built and tested here and not released yet: see
`docs/ideas/cloud-headless.md` for the design and what is left.

It holds only what a command line adds to `packages/cloud-node`:

- the commands, in one table that the parser, `--help`, the agent skill and the
  package's page all read (`src/commands.ts`)
- where things are kept: the token in a file only its owner can read, links and
  sync state in a state folder outside any vault
- one sync client per folder: a lock, and a refusal for a folder the desktop app
  on the same machine syncs (the app refuses the client's folders in turn, in
  `apps/desktop/src/main/cloud-other-host.ts`)
- a mark left in each linked folder, without which nothing in the folder is read
  or written: an empty folder left by a disk that is not mounted has none
- sync once or `--watch`, the list of files waiting for a decision, and
  `resolve`, which a running watch carries out for the command that asks
- a device that may only read: it pulls, and lists what was changed on the
  machine instead of uploading it
- answers as text or `--json`, and exit codes a script can branch on

`npm run build -w @zennotes/headless` bundles it to one file,
`apps/headless/dist/zn-cloud.mjs`, that needs Node 22 and nothing else.
`npm run pack:zn-cloud` turns that file into the package people install (its page
and fields are in `apps/headless/npm`), and `npm run test:zn-cloud-package`
installs the packed file and runs the installed command. Nothing publishes it:
see "Publishing" in `docs/ideas/cloud-headless.md`.

## packages/shared-ui

`packages/shared-ui` is intentionally small today.

It exists as the place for UI primitives that are reusable without dragging in the whole app.

## tooling/scripts

`tooling/scripts` contains repo-level helpers used by workspaces and CI.

Examples:

- server build helpers
- web stack orchestration
- dist syncing/preparation scripts
- Windows-safe Go/Node wrapper scripts

## Runtime model

ZenNotes effectively runs in three product modes.

### Desktop

- UI from `app-core`
- host bridge from Electron preload
- local filesystem or remote server backend

### Self-hosted web

- UI from `app-core`
- host bridge from the HTTP implementation
- backend from the Go server

### Future hosted mode

- same web/server stack
- additional auth/storage/deployment layers

## What should go where?

As a rule:

- shared user-facing behavior -> `packages/app-core`
- runtime contract -> `packages/bridge-contract`
- desktop-only shell concerns -> `apps/desktop`
- browser-only bootstrapping -> `apps/web`
- server-side vault/network/security behavior -> ZenNotes/znserver

## Related docs

- [Monorepo Architecture](../monorepo-architecture.md)
- [Web Architecture](../web-architecture.md)
- [How ZenNotes Works](../explanation/how-zennotes-works.md)
