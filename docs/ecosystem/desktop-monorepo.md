# The desktop monorepo: ZenNotes/zennotes

Public. The Electron desktop app and everything that shares its code: the product core,
the web clients, the headless Cloud client, the share viewer, and the packaging sources
for every installer channel. npm workspaces (`apps/*`, `packages/*`) driven by turbo.

The Go server moved out to [ZenNotes/znserver](./server-and-cli.md) on 2026-09-16. There
is no `apps/server` any more; older documents that mention it describe the past.

## Workspaces

| Path | Package | What it is | Output |
| --- | --- | --- | --- |
| `apps/desktop` | `@zennotes/desktop` | The Electron app. electron-vite builds main, preload and renderer, plus two extra main entries: the MCP server (`src/mcp/index.ts`) and the Node CLI (`src/cli/index.ts`) | `apps/desktop/out/`; installers in the root `dist/` |
| `apps/web` | `@zennotes/web` | The browser shell. `vite.config.ts` builds the self-hosted web client that znserver embeds; `vite.cloud.config.ts` builds the Cloud web client ("ZenNotes in your browser", paused) | `apps/web/dist`, `apps/web/dist-cloud` |
| `apps/headless` | `@zennotes/headless` | `zn-cloud`: syncs a ZenNotes Cloud vault to a folder on a machine with no app. Published to npm as `zn-cloud` | `apps/headless/dist/zn-cloud.mjs`; `npm run pack:zn-cloud` writes `dist/zn-cloud/` |
| `apps/share-viewer` | `@zennotes/share-viewer` | The read-only renderer for shared notes, embedded by the website | the "viewer" artifact |
| `apps/quicklook` | `@zennotes/quicklook` | macOS Quick Look preview for Markdown: a web page rendered with app-core's Preview plus a Swift `.appex` | built and signed in `afterPack` |
| `apps/share-extension` | (no package.json) | macOS Share extension `ZenNotesShare.appex`; drops a JSON capture that the app files | built in `afterPack` |
| `packages/app-core` | `@zennotes/app-core` | Almost the whole React app: views, the zustand store, the CodeMirror editor, libraries. Its subpath exports (`./main`, `./editor`, `./tasks`, `./host`, ...) are what the phones consume | consumed from source; packed as the "core" artifact |
| `packages/shared-domain` | `@zennotes/shared-domain` | Pure TypeScript domain logic: tasks, tags, trash origins, MCP scope, workflows, the Cloud sync engine and encryption. Alias `@shared` | consumed from source |
| `packages/bridge-contract` | `@zennotes/bridge-contract` | The typed contract between the UI and its host (IPC names in `src/ipc.ts`), plus the cross-repo fixtures in `fixtures/`. Alias `@bridge-contract` | consumed from source |
| `packages/cloud-node` | `@zennotes/cloud-node` | The Node host for Cloud sync: API client, PKCE loopback sign-in, sync service, atomic writes. Used by desktop main and by `zn-cloud` | consumed from source |
| `packages/portable-vault` | `@zennotes/portable-vault` | The vault layer and Cloud glue for the phones and the browser. Its typecheck also enforces its import boundary | consumed from source; part of the core artifact |
| `packages/shared-ui` | `@zennotes/shared-ui` | Effectively empty | |

Other top-level folders:

- `tooling/scripts/`: about fifty `.mjs` helpers (artifact packing, contract fixture sync,
  perf harnesses, smoke drivers, launch checks, channel verification).
  `tooling/server-release.json` pins the znserver release that `npm run dev:server` runs.
- `packaging/`: AUR, Homebrew cask, Nix, and the agent skills plugin. Editing them
  publishes nothing; see [Releasing](./releasing.md).
- `integrations/raycast/`: the Raycast extension, shipped inside the app and installed
  from Settings, CLI.
- `docs/`: user docs (Diataxis), design records in `docs/ideas/`, specs in `docs/specs/`,
  and this ecosystem handbook. `docs/releases/` is gitignored and holds each release's
  local notes, X post and media.
- `src/shared/` at the root is dead code from 1.x. `@shared` points at
  `packages/shared-domain/src`.
- `vault/` is a tiny sample vault; `docker-compose.yml` pulls the published server image.

## Commands

Root scripts (verified against `package.json`):

| Command | Does |
| --- | --- |
| `npm run dev` | electron-vite dev for the desktop app |
| `npm run dev:web` | the web client in Vite |
| `npm run dev:server` | the pinned znserver binary (`tooling/server-release.json`); `ZENNOTES_SERVER_DIR=<checkout>` runs `go run` from a znserver checkout instead, `ZENNOTES_SERVER_BINARY` a binary you built |
| `npm run dev:web-stack` | server and web together |
| `npm run typecheck` | turbo, every workspace. Must be clean before any handoff |
| `npm run test:run` | turbo, every vitest suite (non-interactive) |
| `npm run build` / `npm run build:prod` | build; `build:prod` is typecheck + test:run + build. Turbo's cache can make it pass falsely in CI |
| `npm run pack` | electron-builder `--dir`: a real packaged app in `dist/` |
| `npm run dist:mac` / `dist:win` / `dist:linux` | installers; each runs `build:prod` first |
| `npm run artifact:web` / `artifact:cloud-web` / `artifact:app-core` / `pack:share-viewer` | the boundary artifacts |
| `npm run pack:zn-cloud` / `test:zn-cloud-package` | the npm package for `zn-cloud`, and its install test |
| `npm run check:contract-fixtures` / `sync:contract-fixtures` | compare or copy the cross-repo fixtures into znserver and tui checkouts |
| `npm run skills:build` / `skills:eval` | regenerate the agent skills' generated regions; the opt-in eval spends tokens |
| `npm run test:sidebar-vim` / `test:vim-editor` / `test:editor-improvements` | CDP smoke suites against the built app |
| `npm run perf:desktop-runtime` (and `perf:bench`, `perf:editor-scroll`, `perf:web-runtime`, `perf:runtime-repeat`) | performance harnesses; budgets only fail with `ZEN_PERF_ENFORCE=1` |
| `npm run verify:channels -- X.Y.Z` | checks AUR, Homebrew, Nix and the website serve a release |

## Toolchain

Node 22.22 or later, npm 10.9, turbo 2, Vite 6 (forced to one copy by a root override),
Vitest 3, TypeScript 5.7. Electron is pinned at 42.11.18 with electron-builder 26.18.0 and
electron-updater 6. Go is only needed to run a server from source or the CI
server-contract job.

## GitHub Actions

| Workflow | Trigger | Does |
| --- | --- | --- |
| `ci.yml` | push to main, every PR | `npm audit` (production, high); **server-contract** on Linux and macOS (builds `ZenNotes/znserver@main` and runs the desktop's scoped-backend link tests against it); **build** on Linux x64 and arm64, macOS, Windows x64 and arm64 (terminal tests, shared packages, app-core package and browser tests, web-dist lock test, `build:prod`, and on Windows arm64 a packaged launch check) |
| `release.yml` | tag `v[0-9]*`; manual (tag, platform, keep) | creates the release (not latest), builds every platform, uploads installers then the five update feeds; `promote-latest` marks it latest once all five feeds exist. Signing secrets: `MACOS_CERTIFICATE_P12`, `MACOS_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`, `WINDOWS_CERTIFICATE_*` (a stub: Windows builds ship unsigned) |
| `boundary-artifact-release.yml` | manual (core, web or viewer; full source commit) | typecheck, tests, artifact tests, then a draft pre-release tagged `<target>-<version>` (environment `boundary-artifacts`) |
| `zn-cloud-package.yml` | PRs touching the headless client and its packages; manual with a version | install check on three OSes; with a version, run from tag `v<version>`, stages the npm package (`npm stage publish`, OIDC, environment `npm`) for a maintainer to approve on npmjs.com |
| `web-artifact.yml`, `share-viewer-artifact.yml` | PRs; manual | build candidate artifacts |
| `verify-release-channels.yml` | daily 09:00 UTC; manual | `verify-release-channels.mjs` |
| `nix-build.yml` | changes to the flake or `packaging/nix` | `nix build .#zennotes-desktop` and checks |
| `nix-update.yml` | manual (version) | recomputes `packaging/nix/release-data.json` and opens a PR |
| `aur-check.yml` | changes to `packaging/aur` | `makepkg` in Arch, `.SRCINFO` in sync |
| `codeql.yml` | push and PR to main; weekly | CodeQL for JavaScript and TypeScript |

## What a release of this repo produces

- **Installers** named `ZenNotes-<version>-<os>-<arch>.<ext>`: macOS dmg and zip (arm64,
  x64; signed with Developer ID and notarized), Windows nsis and zip (x64, arm64), Linux
  AppImage, deb, pacman, rpm and tar.gz. Five update feeds: `latest.yml`,
  `latest-arm64.yml`, `latest-mac.yml`, `latest-linux.yml`, `latest-linux-arm64.yml`. The
  app registers `zennotes://` and opens `.md` and `.markdown` files.
- **The bundled `zn`**: `afterPack` downloads the Go `zn` binaries pinned in
  `apps/desktop/terminal-release.json` (SHA-256 checked) into `resources/zn-cli`, macOS and
  Linux only. The Node CLI also ships, as a fallback.
- **macOS extras**: the Quick Look and Share extensions in `Contents/PlugIns`.
- **Boundary artifacts** (GitHub pre-releases, never "latest"): `core-<ver>-core.h<hash>`
  (app-core, bridge-contract, shared-domain and portable-vault tarballs, for the phones),
  `web-<ver>-web.h<hash>` (for znserver), `viewer-<ver>-viewer.h<hash>` (for the website).
- **zn-cloud** on npm, at the desktop version.
- **The agent skills plugin**, mirrored to `ZenNotes/agent-skills` with its own version.

The version lives in the root and every workspace `package.json`, the lockfile, and the
packaging files. The release runbook's `bump-version.mjs` changes exactly those lines.

## Runtime architecture

- **Main** (`apps/desktop/src/main`): vault and watcher, updater, tray, deep links,
  Cloud sync, remote servers, MCP and CLI installation, imports, workflows. Every IPC
  handler takes the vault root from main-process state and validates vault-relative paths;
  the renderer is untrusted.
- **Preload** exposes one object, `window.zen`. **Renderer** installs the bridge and
  renders `@zennotes/app-core/main`. There is deliberately no global store handle; tests
  assert through the DOM.
- **MCP server** (`src/mcp/server.ts`): new installs run it through `zn mcp`; scope flags
  `--allow-path`, `--deny-path`, `--read-only`, `--access` (rules in
  `shared-domain/src/mcp-scope.ts`). It can import `@shared/*` but not app-core, and it
  does not hot-reload in dev.
- **CLI** (`src/cli`): the command is `zn` (it was `zen` before #126). On macOS and Linux
  the installed `zn` prefers the bundled Go binary.
- **Remote servers** (`main/remote/`, `main/remote-mirror/`): HTTP plus a websocket watch,
  and an optional offline copy. Tokens live in `credentials.toml`, whose format belongs to
  the Go `zn`.
- **ZenNotes Cloud**: `packages/cloud-node` plus the engine in shared-domain;
  `cloud-sync-hosts.ts` stops the desktop and `zn-cloud` from syncing one folder twice.
- **Configuration**: `config.toml` in `$ZENNOTES_CONFIG_DIR`, else
  `$XDG_CONFIG_HOME/zennotes`, else `~/.config/zennotes` (`%APPDATA%\zennotes` on Windows).
  It holds the portable preferences (`PORTABLE_PREF_KEYS`) and is shared with `zn`.
  Electron's `userData` holds the session and vault pointer.

## Tests

- Vitest in every workspace (`*.test.ts` beside the code): roughly 400 files in app-core,
  100 each in shared-domain and desktop.
- The agent skills checks run inside the desktop suite, so a stale generated region fails
  `test:run`.
- `node --test` for the tooling scripts.
- CDP smoke drivers in `tooling/scripts/` launch the built app against an isolated
  userData, config folder and vault, and assert on the DOM.
- `packaged-launch-check.mjs <exe>` is the honest launch check of a packaged app: a CDP page
  target must exist and the app must have drawn. `verify-packaged-cli.mjs` runs on every
  desktop build.

## Pitfalls

1. Older docs describe `apps/server`. Go is optional here now.
2. A packaged app ignores `ZENNOTES_USER_DATA_PATH` without `ZEN_PERF=1`, so a test run can
   open the real vault.
3. `npm test` is watch mode; use `npm run test:run`.
4. Main-process and CLI dependencies that are pure ESM must be bundled, not externalized.
   2.20.0 shipped unable to launch because of one. See `electron.vite.config.ts`.
5. Never add a named `manualChunks` rule for a dynamically imported stack; the renderer has
   one entry shared by every window.
6. `release.yml` fires on any `v[0-9]*` tag; boundary artifacts use `core-`, `web-`,
   `viewer-` tags so they never trigger it.
7. A fixture change is not done until it is synced into znserver and tui and their tests
   pass. See [Shared contracts](./contracts.md).
8. `docs/releases/` is ignored, yet a few old release folders are still tracked from before
   the rule.
9. The zn-cloud version comes from `apps/headless/package.json`; the `0.0.0` in
   `apps/headless/npm/package.json` is a placeholder.
