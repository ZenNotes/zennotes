# The server and the command line

Two public Go repositories. Both work on the same vault folder the desktop does, and both
mirror some of the desktop's parsing; see [Shared contracts](./contracts.md).

## znserver: ZenNotes/znserver

The self-hosted ZenNotes server: a REST API, a websocket watch, sign-in and sessions, the
offline-copy sync protocol, an optional `/mcp` endpoint, and the browser app, embedded from
a pinned, prebuilt web artifact. Published as GitHub releases (binaries) and as the Docker
image `adibhanna/zennotes`.

**Layout.** Module `github.com/ZenNotes/znserver`, Go 1.26. Entry points
`cmd/zennotes-server` (also `zennotes-server healthcheck`, used by Docker) and
`cmd/prepare-web`. `internal/config` (environment and `server.json`), `internal/httpserver`
(routes, security, sync, MCP mount, workflows), `internal/vault` (file operations, parsing,
tasks, sync store, trash), `internal/watcher`, `internal/webartifact`. `web/embed.go` embeds
`web/dist` under the build tag `embed_web`. `release.json` holds the version and the Nix
`vendorHash`. `integration/cloud-engine/` runs the desktop's sync engine against this
server. It imports `github.com/ZenNotes/tui/mcpserver` for `/mcp`.

**Build and run.**

```bash
go vet ./... && go test ./...
go run ./cmd/zennotes-server                                   # API only
go run ./cmd/prepare-web -manifest web-artifact/manifest.json -output web/dist
go build -tags=embed_web -trimpath -o bin/zennotes-server ./cmd/zennotes-server
docker build .
```

Main settings (environment, overriding `server.json`): `ZENNOTES_VAULT_PATH`,
`ZENNOTES_DEFAULT_VAULT_PATH`, `ZENNOTES_CONFIG_PATH`, `ZENNOTES_BIND` (default
`127.0.0.1:7878`; any other address needs a token), `ZENNOTES_AUTH_TOKEN` or
`ZENNOTES_AUTH_TOKEN_FILE`, `ZENNOTES_DEV=1` (accepts a Vite dev origin), and the
`ZENNOTES_MCP_*` family. The README's Configuration table is complete. For local web work
from the desktop repo: `npm run dev:web` plus a server on :7878 started with
`ZENNOTES_DEFAULT_VAULT_PATH` (not `ZENNOTES_VAULT_PATH`, which refuses vault switching)
and a known `ZENNOTES_AUTH_TOKEN`.

**What it takes from the desktop repo.**

- The web artifact, pinned with per-file hashes in `web-artifact/manifest.json`. The
  manifest is the trust anchor, so a pin change goes through review.
- Fixtures copied from `packages/bridge-contract/fixtures/` into `internal/*/testdata/`
  beside a `.source.json` naming the upstream hash.
- Deliberate logic copies, each marked with a comment naming its TypeScript twin.
- CI's `sync-engine` job checks out the desktop's sync engine at the commit in
  `integration/cloud-engine/testdata/zennotes-ref` and runs it against this server.

**CI and release.** `ci.yml` runs Go on three OSes, an MCP contract job against the tui
tag that `go.mod` pins, the sync-engine job, Docker builds and a Nix build. A release is
manual: bump the web manifest and `release.json`, run "Prepare server release"
(`release.yml`, inputs `source_commit` and `tag`, environment `server-release`), which
cross-compiles five binaries with `SHA256SUMS` into a draft release; publish it; then run
"Publish Docker image" (`docker-publish.yml`) **from the tag**, in environment
`server-docker-publisher`, which pushes `X.Y.Z`, `X.Y` and `latest` for amd64 and arm64.
Releases are not signed; integrity comes from the checksums and the manifest.

**Data.** Host config `~/.zennotes/server.json` (`/data/server.json` in Docker). In the
vault: `.zennotes/vault.json` (settings shared with the desktop), `.zennotes/sync/` (the
offline-copy store, safe to delete), templates, workflows, comments, `trash-origins.json`.

**Pitfalls.** `prepare-web` refuses a `web/dist` that does not match the manifest: delete it
after a bump. `go install ...@latest` builds API only. A tui change that the server's
`/mcp` needs must be tagged in tui first. MCP is on only with both an auth token and a
vault path, and its token must differ from the auth token.

## zn: ZenNotes/tui

`zn` is the command line and terminal UI. It works on a folder vault or a ZenNotes server,
serves MCP over stdio (`zn mcp`), runs managed local servers (`zn server ...`), and updates
itself (`zn update`). The desktop bundles a pinned `zn`; Homebrew ships it as
`zennotes/tap/zn`.

**Layout.** Module `github.com/ZenNotes/tui`, Go 1.26. `cmd/zn`. `internal/` holds `cli`,
`tui` (Bubble Tea), `vim`, `vault`, `backend` (local and remote behind one interface),
`remote`, `mcp`, `server`, `selfupdate`, `releases`, `database`, `config`, `keymaps`,
`templates`, `search`, `themes`, and more. `mcpserver/` is the one public package; znserver
imports it and it must not import TUI libraries.

**Build and test.**

```bash
go test -race ./... && go vet ./... && go build ./cmd/zn
bash scripts/sandbox.sh            # --smoke, --server, --server --smoke
ZENNOTES_SERVER_CONTRACT_BINARY=/abs/zennotes-server go test ./internal/remote ./internal/mcp ./internal/backend
```

Environment: `ZENNOTES_VAULT`, `ZENNOTES_SERVER`, `ZENNOTES_REMOTE_TOKEN`,
`ZENNOTES_REMOTE_HEADERS`, `ZENNOTES_WORKSPACE_SOURCE` (`app` or `terminal`),
`ZENNOTES_CONFIG_DIR`. Vault choice: `--server`, then `--vault`, then the environment, then
the terminal default, then the desktop's workspace.

**Release.** Pushing tag `v*` runs goreleaser (archives `zn_<ver>_<os>_<arch>` plus
unversioned copies whose names are a contract with the desktop, Homebrew and the website),
then signs `terminal-release.json` with Ed25519 key `zn-release-1` (secret
`ZN_RELEASE_SIGNING_KEY`; public key `packaging/release-signing/zn-release-1.pub`, also
compiled into the desktop) and uploads it with its `.sig`. Homebrew is a manual step:
`python3 packaging/homebrew/update_formula.py X.Y.Z`, then copy `Formula/zn.rb` to the tap.
The desktop picks up a new `zn` only when `apps/desktop/terminal-release.json` is bumped
in a desktop release.

**Self-update.** `zn update` follows the install's owner: `brew upgrade` for Homebrew,
`go install` for Go, refusal (pointing at Settings, CLI) for the desktop's copy, refusal for
Nix and system packages, and a verified atomic swap for a standalone binary. It checks
SHA-256; the desktop checks the Ed25519 signature. Rotating the key means shipping the new
public key in a desktop release first.

**Configuration on a user's machine.** The config folder (see the desktop page) holds
`config.toml` (shared with the desktop), `workspaces.toml` (vault and server registry),
`credentials.toml` (tokens by URL, mode 0600), themes and the TeX preamble. Managed servers
live under the desktop's userData in `servers/<name>/`.

**Pitfalls.** A protocol change or a key rotation needs a desktop release first.
`mcp-scope.json` in tui is deliberately ahead of the desktop's copy: do not sync over it.
`zn tui` defaults to terminal-source mode; commands launched by the desktop set
`ZENNOTES_WORKSPACE_SOURCE=app`. The comment in `internal/vault/types.go` still names
`apps/server`, which is now znserver.
