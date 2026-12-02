# The ZenNotes ecosystem

ZenNotes started as one Electron app and is now a family of apps, tools and services that
share one product core and one vault format. This folder describes all of it as it stands
on 2026-12-02 (desktop 2.96.0), so that a person or an AI agent on a new machine can find
every piece, build it, test it and release it without asking.

Read this page first, then the page for the piece you are working on.

| Page | Covers |
| --- | --- |
| [Development setup](./dev-setup.md) | Tools to install, where to clone each repo, first build and test of each |
| [Desktop monorepo](./desktop-monorepo.md) | `ZenNotes/zennotes`: every workspace, command, workflow and artifact |
| [Server and command line](./server-and-cli.md) | `ZenNotes/znserver` (self-hosted server, Docker) and `ZenNotes/tui` (`zn`) |
| [Phone apps](./phone-apps.md) | `ZenNotes/zennotesios` and `ZenNotes/zennotesandroid` |
| [Cloud and the website](./cloud-and-website.md) | zennotes.org and ZenNotes Cloud, as the apps see them |
| [Satellites](./satellites.md) | Web Clipper, agent skills plugin, zn-cloud, Raycast, Quick Look, Share extension |
| [Shared contracts](./contracts.md) | What several repos must agree on, and how each agreement is enforced |
| [Releasing](./releasing.md) | What ships where, in what order, through which workflow |
| [Conventions](./conventions.md) | Product and engineering rules that hold in every repo |

## The pieces

```mermaid
flowchart LR
  subgraph mono["ZenNotes/zennotes (this repo)"]
    core["packages/app-core\n+ shared-domain, bridge-contract,\nportable-vault, cloud-node"]
    desktop["apps/desktop\nElectron app, MCP, Node CLI"]
    web["apps/web\nself-hosted web client,\nCloud web client"]
    headless["apps/headless\nzn-cloud (npm)"]
    viewer["apps/share-viewer"]
  end
  core --> desktop
  core --> web
  core --> headless
  core -- "core artifact\n(core-X.Y.Z-core.h…)" --> ios["ZenNotes/zennotesios\niPhone + iPad"]
  core -- "core artifact" --> android["ZenNotes/zennotesandroid"]
  web -- "web artifact" --> server["ZenNotes/znserver\nself-hosted server + Docker"]
  viewer -- "viewer artifact" --> site["ZenNotes/website (private)\nzennotes.org + ZenNotes Cloud"]
  tui["ZenNotes/tui\nzn CLI + TUI"] -- "signed zn binaries\n(terminal-release.json)" --> desktop
  tui -- "mcpserver package" --> server
  desktop <-- "Cloud sync API" --> site
  ios <-- "Cloud sync API" --> site
  android <-- "Cloud sync API" --> site
  headless <-- "Cloud sync API" --> site
  desktop <-- "HTTP + websocket" --> server
  clipper["ZenNotes/web-clipper"] -- "zennotes:// links" --> desktop
  skills["ZenNotes/agent-skills"] -. "mirrored from\npackaging/agent-skills/repo" .- mono
```

| Repository | Visibility | What it is | Language |
| --- | --- | --- | --- |
| [ZenNotes/zennotes](https://github.com/ZenNotes/zennotes) | public | The desktop app, the shared core, the web clients, `zn-cloud`, the share viewer, packaging sources | TypeScript, React, Electron |
| [ZenNotes/znserver](https://github.com/ZenNotes/znserver) | public | The self-hosted server: HTTP API, websocket watch, offline-copy sync, embedded web client, `/mcp`. Docker image `adibhanna/zennotes` | Go |
| [ZenNotes/tui](https://github.com/ZenNotes/tui) | public | `zn`: command line, terminal UI, stdio MCP server, managed local servers, self-update | Go |
| [ZenNotes/zennotesios](https://github.com/ZenNotes/zennotesios) | public | The iPhone and iPad app: a Capacitor 7 shell around the shared core, plus Swift plugins, widgets and a Share extension | TypeScript, Swift |
| [ZenNotes/zennotesandroid](https://github.com/ZenNotes/zennotesandroid) | public | The Android app: a Capacitor 8 shell around the shared core, plus Java plugins and widgets | TypeScript, Java |
| [ZenNotes/website](https://github.com/ZenNotes/website) | **private** | zennotes.org (marketing, docs, releases, Connectors page) and ZenNotes Cloud (accounts, billing, sync, E2EE, sharing, backups) | PHP, Laravel |
| [ZenNotes/web-clipper](https://github.com/ZenNotes/web-clipper) | public | The browser extension that clips pages into ZenNotes (Chrome, Edge, Firefox, Safari) | TypeScript, React |
| [ZenNotes/agent-skills](https://github.com/ZenNotes/agent-skills) | public | The `zennotes` agent plugin (six skills) for Claude Code, Codex, Cursor, Gemini, Copilot, Grok, Antigravity, Kiro, Hermes, OpenCode. A mirror of `packaging/agent-skills/repo` | Markdown |
| [ZenNotes/homebrew-tap](https://github.com/ZenNotes/homebrew-tap) | public | `brew install --cask zennotes/tap/zennotes` and `brew install zennotes/tap/zn` | Ruby |
| [ZenNotes/.github](https://github.com/ZenNotes/.github) | public | The organisation profile page | Markdown |
| [ZenNotes/flathub](https://github.com/ZenNotes/flathub) | public | Left over from a Flathub submission that was dropped for good. Do not revive it | |
| ZenNotes/skills | **private** | The maintainer's agent kit: release and triage skills, agent memory, local-only instruction files, and the operations guide for a new machine | Shell, Markdown |

Outside the organisation: the AUR package `zennotes-bin` (its own git remote on
aur.archlinux.org) and `zennotes-desktop` in nixpkgs (maintained upstream, bumped by a fork
of nixpkgs).

## What talks to what

- **One core, many shells.** `packages/app-core` is almost the whole React app. The desktop
  bundles it from source. The phones consume it as a published, hash-pinned "core"
  artifact. The self-hosted server embeds the web client built from it as a "web"
  artifact. The website embeds the share viewer as a "viewer" artifact.
- **The vault is the contract.** Every program reads and writes the same plain folder of
  Markdown files and the same `.zennotes/` metadata. Where two programs parse the same
  thing, the parsing is either shared code or a deliberate copy kept honest by shared
  fixture tables. See [Shared contracts](./contracts.md).
- **Three ways to reach a vault that is not on this disk:**
  1. A self-hosted **znserver**, over HTTP and a websocket, with an optional offline copy.
  2. **ZenNotes Cloud** at zennotes.org, through the `/api/v1` sync API, with optional
     end-to-end encryption.
  3. **zn-cloud**, the headless Cloud client for a machine with no app (an agent's server).
- **Agents** reach a vault through the MCP server (bundled in the desktop and in `zn mcp`,
  and at `/mcp` on znserver) or through the agent skills, which teach an agent to edit the
  files directly. Settings, Connectors in the desktop app sets up both.

## For an AI agent picking up the work

1. Read [Conventions](./conventions.md). The rules there (no long dash anywhere, approval
   before every commit and push, keyboard-first features, the verification ladder) apply in
   every repo and are not written anywhere else in the public repos.
2. If you have access to the private `ZenNotes/skills` repo, install it as its README says.
   It brings the release runbook, the agent memory for each repo, the local-only
   `CLAUDE.md` files and the operations guide (accounts, machines, secrets).
3. Check out the repo you need at its `main`, not a stale local branch: several local
   clones on the maintainer's machine lag `main`, and a few sit on feature branches.
4. Before a release, read [Releasing](./releasing.md) and then the release runbook.
