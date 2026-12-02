# Connectors

Status: design, 2026-11-30, with Phase 1 built the same day on branch
`feat/agent-skills` and not yet committed, published or listed anywhere. "Built so far",
under Phase 1, says exactly what exists; everything else here is still design. Asked for
by Adib as "something similar to obsidian.md/help/connectors". The four decisions under
"Decided" are his. Everything this document says about other vendors' directories was
read on 2026-11-30 and moves quickly: check it again before acting on it.

## The problem

People want their AI agent to work in their vault. Today the answer is MCP: Settings →
MCP installs the server for four clients (Claude Code, Claude Desktop, Codex, OpenCode),
and a self-hosted server can serve `/mcp` over HTTPS. That leaves four groups out:

- **Agents with file access and no ZenNotes MCP.** They edit the `.md` files directly
  and guess at the formats. A guessed task token, a hand-written `.base` folder or a
  workflow with invented steps is silently wrong, and a literal `inbox/` path is wrong
  in any vault whose system folders are remapped.
- **Agents with no install button.** Cursor, Hermes, Gemini, Antigravity, Kiro and
  Copilot users set everything up by hand.
- **Agents on a vendor's computer.** Grok Bot, Muse and ChatGPT on the web run in a
  cloud machine that has no vault at all.
- **People looking in their agent's directory.** ZenNotes is in none of them.

## What Obsidian shipped

Their "Connectors" page is an install guide, not a hosted connector. Behind it is a
public MIT repository, `obsidianmd/obsidian-skills`, holding one plugin with seven
Agent Skills. A skill is a folder with a `SKILL.md` (a name, a description that tells
the agent when to load it, and instructions) plus optional reference files, following
the agentskills.io specification. Theirs teach Obsidian Markdown, Bases, JSON Canvas,
the Obsidian CLI, Obsidian Headless (sync and publish from a command line), and two
helper tools for web extraction and templates.

The plugin carries one manifest per ecosystem (`.claude-plugin/`, `.agents/plugins/`,
`.cursor-plugin/`, `.antigravity-plugin/`, `gemini-extension.json`, and a root
`plugin.json` in the agent-plugins.org format with an OpenAI block), one script that
bumps the version in all of them, and a workflow that attaches a Gemini archive to each
release. It is listed in the Claude, ChatGPT, Cursor, Hermes and Grok Bot directories.
Their own manifest says MCP comes later.

Two things follow for us. The cheap part is text: skills are Markdown, and the cost is
keeping them true. The expensive part is reach: their answer for cloud agents is a
headless sync client, and that is the piece ZenNotes Cloud does not have.

## What ZenNotes already has

| Piece | State on main (2.95.0, zn 0.20.0) |
|---|---|
| Format knowledge | In code. The best prose is `MCP_SERVER_INSTRUCTIONS` in `apps/desktop/src/mcp/instructions.ts` (361 lines). Tasks and the vault model have reference docs; databases have none |
| CLI | `zn` works on a plain folder (`--vault`) or a server (`--server`), prints `--json`, takes `--no-input`, and never needs the desktop app. Obsidian's CLI needs their app running |
| MCP | 45 tools over stdio in both engines, scoped access (`--access`, `--allow-path`, `--deny-path`), one-click install for four clients, and `/mcp` over HTTP on znserver with bearer tokens |
| Review | "Review an assistant's edits" records edits made over MCP |
| Self-hosted reach | A cloud agent can use `zn connect <url>` or the server's `/mcp` today |
| Cloud reach | Nothing outside the desktop and phone apps |
| Skills, plugins, listings | Nothing |

## Decided (Adib, 2026-11-30)

1. **The surface is called Connectors.** The Settings category "MCP" is renamed
   "Connectors", so the word the docs use is on the screen.
2. **The public repository is `ZenNotes/agent-skills`.** It must never be
   `ZenNotes/skills`: that name belongs to an existing private repository, and reusing
   it would point that repository's clones at the public one.
3. **The plugin holds skills only.** No bundled MCP server in v1. Bundling complicates
   two listings (Claude chat ignores local MCP servers, and OpenAI limits submissions
   with a local MCP server to allowlisted partners) and gives an agent two ways to do
   every operation. MCP stays where it is, one click away in the same Settings page.
4. **Cloud agents are in scope now**, as Phase 4 of this work and not as a later idea.

## The shape

Connectors is one name over three layers, and each agent uses the layers it can reach:

- **Skills teach.** The formats and the rules, for any agent that reads and writes files.
- **`zn` and MCP act.** Structural operations that must stay consistent (a rename that
  rewrites links, a database row, a task toggle) go through a tool and not a text edit.
- **Sync reaches.** A headless client puts a vault on a machine that has none.

## Phase 1: the skills bundle

Covers every agent that runs on the user's machine. No app code changes.

### Where it lives

The source of truth is `packaging/agent-skills/` in this repository, beside `aur/`,
`homebrew/` and `nix/`, and for the same reason: publishing is a separate push to a
separate clone. The generator has to import shared-domain and the MCP instructions, so
it belongs where those are. `ZenNotes/agent-skills` receives the generated output, the
manifests, an MIT license (what this repository and ZenNotes/tui carry) and a README
with the install commands.

### The six skills

| Skill | Teaches | Built from |
|---|---|---|
| `zennotes-vault` | The folder model and the rules of the road (below), templates and their variables, daily, weekly and monthly notes | `system-folder-paths.ts`, `docs/reference/vault-and-folder-model.md`, `template-render.ts` |
| `zennotes-markdown` | Wikilinks and anchors, embeds, callouts, tags and block tags, block ids, highlights, cover frontmatter, math and diagram fences, the note archetypes | Named sections of `MCP_SERVER_INSTRUCTIONS`; `callout-types.ts`, `note-cover.ts`, `block-anchors.ts`, `tag-blocks.ts` |
| `zennotes-tasks` | Checkbox states (`[ ]`, `[x]`, `[>]`, `[-]`, `[/]`), `due:`, `!high`, `@waiting`, `@key:value`, `@repeat:`, `@remind:`, task files | `tasks.ts`, `tasklists.ts`, `task-recurrence.ts` and its shared cases file, `docs/reference/tasks-reference.md` |
| `zennotes-databases` | The `.base` folder (`data.csv`, `schema.json`, record pages), field types, table and board views, Kanban as a database | `bridge-contract/src/databases.ts`, `shared-domain/src/databases.ts`, and a new `docs/reference/databases-reference.md` |
| `zennotes-workflows` | The file location, frontmatter, the `wire = step \| step` grammar, every step and its parameters | `NODE_DEFS` in `workflows/nodes.ts`, `workflows/parse.ts` |
| `zennotes-cli` | Checking for `zn`, choosing the vault, `--json` and `--no-input`, exit codes, the command groups | `zn`'s own help catalog in ZenNotes/tui |

Each `SKILL.md` stays short. Long material (archetypes, diagram scaffolds, the step
catalog, the field-type table) goes in `references/` files that the agent opens only
when it needs them.

Left out on purpose: Excalidraw drawings (the file is upstream's JSON format, not
ours), and equivalents of Obsidian's web-extraction and template tools (the Web Clipper
covers people, and an agent that wants clean Markdown from a page can use the existing
public skill for that).

### Rules every skill carries

These are the mistakes that cost a user data, so they are repeated wherever they apply:

- Never assume a folder name. Inbox, Quick Notes, Archive and Trash can map to any
  directory; ask `zn vault info --json` or read `systemFolderPaths`.
- `.zennotes/` is the app's. Write only where a skill says so (a workflow file, a
  template), and never by hand into comments, agent edits, caches or run ledgers.
- `attachements` is spelled that way on purpose. Never rename it or create a corrected
  twin.
- Rename, move and delete through `zn` or MCP, which rewrite the links that point at the
  note. A raw `mv` breaks them.
- Databases change through `zn base`. A hand-edited `data.csv` can lose row ids.
- A workflow an agent writes is always `status: draft`. The user reads the plan and
  activates it in the app; the trust ladder stays the user's.
- If ZenNotes MCP tools are present in the session, prefer them to `zn` and to raw file
  writes, because only MCP edits are recorded for review.
- Ask before anything destructive, and say which vault the command will touch.

### Generated, so it is not one more synced copy

A hand-written skill would be a new copy of the task grammar and the fence rules, in a
repository that already has to keep five copies of one function in step. So:

- **Generated where a source exists.** The Markdown skill's archetypes, formatting rules,
  self-check and diagram scaffolds are cut from `MCP_SERVER_INSTRUCTIONS` by heading. The
  tool-specific headings (Tool etiquette, Attachments, Comments, Intent mapping) are left
  out. The generator fails if a heading it expects is missing. The workflow step catalog
  is rendered from `NODE_DEFS`; recurrence examples come from the shared cases file.
- **Examples are tests where prose is hand-written.** Every fenced example in a skill is
  extracted and run through the normative parser: task lines through `tasks.ts`,
  workflows through `parse.ts` with zero error diagnostics, database samples through the
  schema types.
- **Stale output fails `npm run test:run`.** A vitest regenerates into memory and
  compares with the files on disk, so a change to the instructions or a grammar cannot
  merge without the skills moving with it.

The same generator closes a gap that exists today: no test checks that the Go `zn mcp`
instructions in ZenNotes/tui equal the desktop's. Publishing the instructions hash as a
contract fixture (the mechanism `tooling/scripts/sync-contract-fixtures.mjs` already
serves) lets ZenNotes/tui assert it.

### Manifests and versions

The published repository carries the manifests Obsidian's does, for the same reach:
Claude (`.claude-plugin/marketplace.json` and the plugin's `plugin.json`), Codex and
ChatGPT (`.agents/plugins/marketplace.json` and the root `plugin.json` with a
`com.openai` block and `requires_local_executor: true`), Cursor, Antigravity, and
`gemini-extension.json` with a release archive of real files. One bump script writes the
version everywhere. No top-level `bin/` directory: Claude chat and Cowork refuse a
plugin that has one.

The plugin has its own version. It moves when the generated output changes, not with
every desktop release. The release runbook gains one step (if `packaging/agent-skills/`
changed since the last plugin tag, bump and publish), and `npm run verify:channels`
learns to compare the published plugin version with the source.

### Getting `zn` onto a machine

The CLI skill tells the agent to check `zn --version` and, when it is missing, to offer
an install and let the user approve it. On macOS and Linux with Homebrew that is
`brew install zennotes/tap/zn`. A fresh Linux box has no good one-liner today: release
archive names contain the version, there is no install script and no npm package. One
small change in ZenNotes/tui fixes it: publish version-less archive names beside the
versioned ones, so `releases/latest/download/` has a stable URL, with the checksum file
the skill tells the agent to verify.

### Proof

1. `claude plugin validate --strict` and `agy plugin validate` on the built plugin, and
   `npx skills add <local path>` finding all six skills.
2. A headless agent run. With the plugin installed and a fixture vault, a scripted
   `claude -p` session gets about ten prompts (add a weekly recurring task due Friday,
   add a row to this database, draft a workflow that archives done tasks, rename this
   note, a vault with remapped system folders). The harness then parses what the agent
   wrote with the normative parsers and checks links still resolve. A skill that reads
   well and teaches the wrong token fails here.
3. The same prompts with the skills removed, as the baseline that shows what the skills
   change.

### Built so far

On branch `feat/agent-skills`, 2026-11-30. Not committed, not published, no repository
created.

- **The bundle**, at `packaging/agent-skills/repo/`: the six skills with their reference
  files, the manifests, the bump and Gemini packaging scripts, the release workflow,
  READMEs and license. The marketplace and the plugin are both named `zennotes`, so the
  install is `claude plugin install zennotes@zennotes`.
- **The generator and its checks**, at `apps/desktop/src/agent-skills/`: thirteen
  generated regions, a marker and parser for every example that states a format, and
  tests that fail on a stale region, a rejected example or an unchecked one.
  `npm run skills:build` renders and checks.
- **`docs/reference/databases-reference.md`**, the format doc databases did not have.
  It shares the generated tables and the example checks.
- **The agent run**, `npm run skills:eval`: eight plain requests against a fixture vault
  whose archive is remapped. On Haiku the agent got 8 of 8 right with the skills and 2 of
  8 without. Without them it escaped the brackets of the checklist it was asked to keep,
  so the checkboxes stopped being checkboxes; moved a repeating task on by one day
  instead of seven and left the finished line repeating; invented a reminder token;
  wrote no workflow; made the database as a Markdown table in a note; and gave the
  figure no fence ZenNotes renders.
- **Validators**: Claude Code's (`--strict`), Gemini CLI's and Hermes's all pass.
  Antigravity's and `npx skills` were not run.

Writing the skills corrected four things this document and the code comments had wrong
or left out, each found by running the real thing:

- A `schedule` trigger parses and never fires, so the workflow skill tells agents not to
  write one.
- An event-triggered workflow runs with no confirmation and sees only the note that
  changed.
- Record pages are written beside `data.csv`, not under `pages/`; only the Notion import
  uses `pages/`. Both are read.
- `zn` can add rows and not fields, so the database skill gives three ways to make a
  database with the fields it needs.

Still to do in Phase 1, all outside this repository or waiting on a decision:

- Create and publish `ZenNotes/agent-skills`.
- ZenNotes/tui: version-less release archive names, and the test that pins its MCP
  instructions to the desktop's. Both are written there and not yet committed, with
  the token hint that now says Settings > Connectors. The pin goes through a contract
  fixture, `packages/bridge-contract/fixtures/mcp-instructions.md`, which a desktop
  test holds to `instructions.ts`; zn's text already matched it byte for byte. The
  version-less names start with the first `zn` release cut after that change, and the
  CLI skill can give the exact download address from then on.
- The release runbook step and the `verify:channels` check, which need the published
  repository to compare against.

## Phase 2: surfaces

### Settings → Connectors

The category is renamed and gains a section above the existing ones:

- **Agent skills.** One row per agent. Where the agent documents a user skills folder,
  the row has **Install skills**, which copies the bundled skills there and keeps a
  receipt in userData, so an app update refreshes only what the app installed and never
  touches a copy the user or a marketplace put there. (The Server token setting keeps
  receipts the same way.) Where the route is a marketplace command, the row has **Copy
  command** and a link to the listing. Exact folders per client are to be confirmed when
  this is built.
- **MCP server, Server token, Instructions, Review agent edits.** Unchanged, under the
  new name.

Rules this has to meet:

- **Trust model.** The install handler takes a client id and nothing else from the
  renderer; main resolves every path, as the MCP install does.
- **Keyboard.** Settings search finds it under "connectors", "skills" and "mcp". There is
  a palette command and `:connectors`. Rows follow the existing Settings list keys.
- **Portable prefs.** No new toggle. The receipts are per machine and stay out of
  `config.toml` on purpose.
- **Verification.** Driven over CDP with `ZENNOTES_USER_DATA_PATH`, `ZENNOTES_CONFIG_DIR`
  and a temporary `HOME`, because an install writes into the home directory and a test
  must never touch the developer's real agent folders.

### Help and the website, in the same change

- `help.ts`: a how-to card ("Connect an AI agent"), and the "MCP for AI agents" card
  reworded so Connectors is the name and MCP is one of its parts.
- Website: `zennotes.org/connectors`, built like the clipper page (a config file with a
  row per agent, a null URL shows "Coming soon"), the matching docs section in
  `docs.blade.php` and `docs-sections.json`, and a privacy line that says what Obsidian's
  says: a connector sends nothing by itself, and whatever an agent reads becomes part of
  that agent's conversation under that vendor's policy.

### Built so far

The desktop side, on branch `feat/agent-skills`, 2026-11-30. Not committed.

- **The page is Connectors.** The Settings category keeps its id (`mcp`) and takes the
  new name, with the MCP sections under it labelled as MCP. Hints and help that said
  "Settings → MCP" say "Settings → Connectors".
- **Agent skills, by copy.** Seven agents with a known skills folder: Claude Code, Codex
  (the shared `~/.agents/skills`), Cursor, Gemini CLI, GitHub Copilot, Hermes Agent and
  OpenCode. The folders are the ones the `skills` installer uses for the same agents, so
  both tools agree. The skills are inlined into the main bundle as text, so there is no
  packaged path to get wrong.
- **Receipts.** `apps/desktop/src/main/agent-skills.ts` records the folder and a hash of
  each file it writes, and from that tells five states apart: not installed, installed,
  needs update, changed, already there. It never writes over skills it did not install,
  never writes through a skill folder that is a link, keeps a file somebody edited when
  uninstalling, and brings an untouched older copy up to date at launch.
- **Save a copy…** for any agent not listed. The folder comes from the system picker in
  the main process.
- **Keyboard.** Open Connectors Settings in the palette, `:connectors`, and Settings
  search under "connectors", "skills" and the agents' names.
- **Help.** A how-to card (Connect an AI agent), the `:connectors` entry, the MCP card's
  lead, and a Connectors section in `docs/reference/settings-reference.md`.
- **Checked** by 21 unit tests on a scratch home, and by driving the built app over CDP
  (32 checks: install, the edited copy, reinstall, save a copy, uninstall, the foreign
  copy left alone, the update at launch).

Different from the design above:

- "Copy command" is a line on the agent's row, not a row of its own, and only for the
  agents whose plugin install was run end to end from the public repository (Claude
  Code, Codex, Gemini CLI, Hermes; 2026-12-02). It shows only while ZenNotes has no
  copy in that folder, since both routes at once give the agent every skill twice. No
  listing links yet: none of the directory listings is live.
- The page looks again when the window regains focus, since skills change outside the
  app.

Still to do in Phase 2:

- The website: `zennotes.org/connectors`, the docs section, and "Settings → MCP" in the
  existing docs. It is a separate repository.
- ZenNotes/tui: its token hint still names "Settings > MCP".

## Phase 3: listings

Each row is an outward-facing act on one of Adib's accounts and needs his go-ahead at
the time. The repository going public is the first of them.

| Agent | Works with no approval | Official listing |
|---|---|---|
| Claude Code, Claude | `claude plugin marketplace add ZenNotes/agent-skills` | Submit at claude.ai/directory/manage. Any paid plan; automated scan, then a person reviews a new listing |
| Codex, ChatGPT | `codex plugin marketplace add ZenNotes/agent-skills` | ZIP upload at platform.openai.com/plugins. Identity verification; desktop only, because the skills need a local executor |
| Cursor | Local folder, or a team marketplace import (off by default on Enterprise) | cursor.com/marketplace/publish, reviewed by hand, as is every update |
| Grok Bot | Not verified | The same submission: the form has a Grok Bot box beside Cursor's. Nothing from xAI says what ticking it does |
| Hermes | `hermes plugins install ZenNotes/agent-skills/plugins/zennotes`, then `hermes plugins enable zennotes` | A PR adding `plugin-catalog/zennotes.yaml`, pinned to a commit, to NousResearch/hermes-agent |
| Gemini CLI | `gemini extensions install <repo>` from the latest release | Add the `gemini-cli-extension` topic; a crawler lists it |
| Antigravity | `agy plugin install <github url of the plugin's folder>` | A partner intake form |
| Kiro | Import the plugin's folder by URL in the IDE | A form at kiro.dev/powers/submit |
| Copilot, OpenCode, others | `npx skills add <github url>` | skills.sh indexes from installs; nothing to submit |

Order: Claude first, then Cursor (which appears to carry Grok Bot), then Hermes, then
OpenAI, then the rest as they open. The website page lists an agent only once its row
works.

Read again on 2026-12-01, each vendor's rules against the files in
`packaging/agent-skills/repo`. The bundle met what Cursor, Hermes, Gemini, Antigravity,
Kiro and the `skills` installer ask for, and passed `claude plugin validate`,
`hermes plugins validate` and `gemini extensions validate` on this machine. What it
lacked and now has: the fields Claude's directory builds a listing from (icon, display
name, and the documentation, support and privacy links), which were only in the OpenAI
block; no `review` block for OpenAI, which a skills-only plugin leaves out; a script
that packs the OpenAI upload with the one manifest written for it; a release workflow
that refuses a tag that is not the version; and install lines for Hermes, Antigravity
and Kiro that name the plugin's folder, since the repository's root holds no manifest
for them. One thing is outside the bundle: `zennotes.org/privacy` reads as the iPhone
app's policy and names no publisher, which OpenAI's check of the links would fail.
Each submission, with its answers drafted, is in
[packaging/agent-skills/LISTINGS.md](../../packaging/agent-skills/LISTINGS.md).

## Phase 4: agents on a vendor's computer

### Self-hosted: works today, needs a skill

A cloud agent can already reach a self-hosted vault two ways, and Phase 1's CLI skill
plus one docs section covers both:

- `zn connect <url>` with a token, then every `zn` command runs against the server with
  no files on the agent's machine.
- The server's `/mcp` with an MCP token scoped to `read`, `comment` or `write` and to
  allowed paths. Grok Bot's custom connector accepts exactly this.

What does not exist is a local mirror. The server speaks the offline-copy protocol
(`docs/ideas/remote-offline-copy.md`) and the desktop is its only client; `zn` does not
implement it. That is a possible later addition and not part of this phase.

### Cloud: a headless host

> The design document this section asks for now exists:
> [A headless Cloud client](./cloud-headless.md). Reading the code corrected three things
> said below. The desktop's host is plain Node except for one import, so most of it can
> be moved rather than rewritten. State belongs outside the vault, where the apps keep
> it, not beside it. And every app token carries all four abilities today, so a headless
> device with less access is new server code, as is limiting it to chosen vaults.

The Cloud sync engine in shared-domain is already independent of its host. The API
client takes an injected transport (`cloud-sync-api.ts`), the coordinator works against
repository and state-store interfaces (`cloud-sync-coordinator.ts`), there is a portable
filesystem (`cloud-sync-portable-filesystem.ts`), and `cloud-sync-host-service.ts` is
shared by the iOS and Android hosts. The desktop host is the Electron-bound one.

So the headless client is a fourth host, in Node, not a port:

- Node's `fs`, `fetch` and Web Crypto behind the existing interfaces, with state in a
  directory beside the vault.
- Commands in the shape people already know from the app: sign in, list vaults, link a
  folder, sync once, sync continuously, status, unlink.
- Shipped on npm, as Obsidian's is, and taught by a seventh skill, `zennotes-sync`.

A Go port inside `zn` was considered and rejected: it would add the sync engine, the
merge rules and the end-to-end encryption format to the list of synced copies.

### What it has to get right

- **Sign-in with no app and no local browser.** Desktop sign-in finishes through a
  `zennotes://auth` link or a `127.0.0.1` page, and neither exists on someone else's
  machine. This needs a device-code flow on the website: the client prints a short code
  and a URL, and the user approves it in a browser where they are signed in.
- **Its own device, with the least access.** Cloud API tokens already carry abilities
  (`sync:read`, `sync:write` and others) and every request passes an active-device check.
  A headless install is its own named device that the user can remove from the website,
  and a pull-only install can hold `sync:read` alone.
- **Folder scope.** An allowlist of folders to sync, so an agent that needs one project
  does not receive the whole vault.
- **Encrypted vaults.** Unlocking one on a vendor's machine puts the account key on that
  machine. Either v1 refuses end-to-end encrypted vaults, or it unlocks them only when
  the user types the passphrase in their own terminal and the docs say plainly what that
  means. The skill never asks for a passphrase and never passes one as a flag.
- **One sync host per folder.** It refuses to link a folder the desktop app already
  syncs, and the skill says why.
- **Honest copy.** A vault synced to a cloud agent is a readable copy on that vendor's
  computer, kept for as long as that machine exists. The page says so.

Sign-in, the device model, the encrypted-vault choice and where the package lives (an
`apps/` workspace here, or a consumer of the core package the phones use) are enough to
need a design document of their own before code. That document is the first deliverable
of Phase 4.

## Known limits

- **Review covers MCP only.** An edit made by raw file write or by a `zn` command is not
  recorded, so it does not appear in "Review an assistant's edits". Both MCP engines
  record; neither CLI does. Having `zn` record when an agent identifies itself is the
  natural follow-up.
- **Claude chat on the web** loads skills and has no local CLI, so there the format
  skills help only with text the user pastes or files the user attaches.
- **Both installed.** An agent with the plugin and the MCP server has two sets of
  instructions. The skills say which wins (MCP tools when present).

## Not part of this

- A hosted MCP endpoint with OAuth, for the Claude and ChatGPT phone apps. Parked
  earlier, still parked. Phase 4 does not need it.
- A plugin platform for ZenNotes itself. "Plugin" in this document always means the
  agent's plugin.
- Any change to a file format or to task syntax. Skills describe what the app does.

## Work by repository

- **zennotes**: `packaging/agent-skills/` (sources, generator, tests), the databases
  reference doc, the Settings rename and the Agent skills section, `help.ts`, the release
  runbook step, `verify:channels`. Phase 4: the headless host.
- **ZenNotes/agent-skills** (new, public): generated skills, manifests, bump script,
  Gemini archive workflow, README, license.
- **ZenNotes/tui**: version-less release archive names; a test that pins the MCP
  instructions to the desktop's through the contract fixture.
- **website**: the Connectors page and its config, the docs section. Phase 4: the
  device-code sign-in.
- **znserver**: nothing in these phases.

## Sources

- https://obsidian.md/help/connectors
- https://github.com/obsidianmd/obsidian-skills
- https://agentskills.io/specification and https://agent-plugins.org
- https://code.claude.com/docs/en/plugins-reference and https://claude.com/docs/directory/publish
- https://developers.openai.com/plugins/deploy/submission
- https://cursor.com/docs/reference/plugins
- https://hermes-agent.nousresearch.com/docs/developer-guide/plugins/catalog-submission
- https://geminicli.com/docs/extensions/releasing/
- https://antigravity.google/docs/build-plugins/
- https://kiro.dev/docs/powers/installation/
- https://github.com/vercel-labs/skills
