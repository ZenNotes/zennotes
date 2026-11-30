# A headless Cloud client

Status: design, 2026-11-30, with step 1 of "Order of work" built the same day on branch
`feat/agent-skills` (the Node host moved into `packages/cloud-node`; see the note under
that step). Nothing else is built. This is Phase 4 of
[Connectors](./connectors.md): the piece that lets an agent on a machine with no vault,
or a server, sync a ZenNotes Cloud vault from a command line. The findings below were
read from the code on that date (this repository at 2.95.0, and the website's `main`).
"Open decisions" at the end are Adib's to make; one of them, encrypted vaults, was
already open in the Connectors document.

## The problem

A vault in ZenNotes Cloud can be reached by the desktop app and the two phone apps, and
by nothing else. An agent that runs on a vendor's cloud computer (Grok Bot, a hosted
Claude or ChatGPT session), a server that builds a site from notes, a script in CI: none
of them has a ZenNotes app, so none of them has the vault.

A self-hosted server already covers this (`zn connect <url>`, or the server's `/mcp`).
Cloud does not, and `zn` says so: it "does not connect directly to ZenNotes Cloud".

## What the code already gives us

More than the Connectors document assumed. Three findings shape the design.

**The sync engine has no host in it.** Everything in
`packages/shared-domain/src/cloud-*.ts` runs on Web platform globals that Node 22 has
built in: `fetch`, `crypto.subtle`, WebAssembly (Argon2id through `hash-wasm`),
`AbortSignal`, `Blob`. Nothing imports `node:` or `electron`. A host supplies a
transport, a repository over a folder, a state store, and credentials.

**The desktop's host is already plain Node, bar one import.** Of the Cloud files in
`apps/desktop/src/main`, every one runs under plain Node today: the client with direct
uploads (`cloud-sync-client.ts`), the repository and state store
(`cloud-sync-filesystem.ts`), streamed downloads (`cloud-sync-download.ts`), sign-in
with PKCE (`cloud-auth.ts`) and its loopback server (`cloud-auth-loopback.ts`). The one
exception is `cloud-sync-service.ts`, which imports `setVaultSettings` from `./vault`,
and `vault.ts` imports `electron`. It uses that function in one place, the answer to a
settings conflict. `cloud-e2ee.live.test.ts` already drives the whole service from
Vitest with no Electron.

**Sign-in is the real gap.** Signing in means a browser on the same machine: the
website redirects to `zennotes://auth` or to `http://127.0.0.1:<port>/auth/callback`,
and it accepts no other callback. There is no device-code flow, no pairing, nothing a
machine without a browser can complete. The exchange also accepts only `desktop`,
`ios` and `android` as a platform.

Smaller facts the design leans on:

- A sign-in creates one device row and one token. The token is a Sanctum token that
  lasts 365 days with no refresh, and every app token carries all four abilities
  (`sync:read`, `sync:write`, `share:manage`, `backup:manage`): the client does not
  choose.
- The token identifies the device. No header is involved. Removing a device on the
  website deletes its token, and its next request is refused.
- Nothing scopes a token to one vault or one folder. `VaultPolicy` checks ownership.
- A client that does not send `X-ZenNotes-Encryption: zne1` is refused on an encrypted
  vault with 409 `E2EE_CLIENT_REQUIRED`. Encrypted vaults still appear in the vault list,
  marked by a non-null `encryption` field and the placeholder name "Encrypted vault".
- A link and its sync state live in app data, keyed by a hash of the folder's path, not
  in the vault. Inside the vault, sync writes only `.zennotes/vault.cloud-conflict.json`.
- No lock stops two processes syncing one folder. The desktop relies on being a single
  process.
- A conflict never produces a copy by itself. An overlapping edit becomes a pending
  conflict kept in the sync state; that path pauses and everything else keeps syncing.
- The sync rate limit is 120 requests a minute per user, shared by all of that user's
  devices.
- Nothing from this repository is published to npm. The phones consume vendored
  tarballs.

## The shape

A command line, `zn-cloud` (the name is an open decision), that is a fourth host of the
engine the three apps already share. It signs in, links a folder to a Cloud vault, and
syncs it: once and exit, or continuously.

It is not a port. A Go version inside `zn` was considered in the Connectors document
and rejected, and the reason is stronger now that the Node pieces are known to exist:
the alternative to reusing them is a third implementation of the sync run, the merge
rules and the encryption format.

### Where the code lives

1. **A package for the Node host**, `packages/cloud-node` (working name). The plain-Node
   Cloud files move there out of `apps/desktop/src/main`, unchanged: the client, the
   repository and state store, download staging, the upload source, atomic writes, the
   PKCE sign-in and its loopback server, the backup archive rewriter, and the service
   itself. The service takes `setVaultSettings` as a dependency instead of importing it.
   The desktop imports the package and keeps what is the app's: the wiring in
   `index.ts`, the secret store over `safeStorage`, the window barrier, IPC.
2. **The command line**, `apps/headless`: argument parsing, a file-based credential and
   state directory, the device-code sign-in, a folder lock, run-once and watch modes,
   JSON output. It bundles to one file with its dependencies inside, like the Node `zn`
   does, so it has no `node_modules` layout to get wrong.

Moved, not copied. The move is its own change with no behavior change, proved by the
desktop's existing Cloud tests moving with the files and staying green.

Rejected: building on `CloudSyncHostService` with the portable repository over Node's
`fs`. It works, but without the staging hooks every file travels inline as base64 in
memory and nothing over 5 MiB can upload. The desktop repository already streams.

### Commands

```text
zn-cloud login                     sign in with a code shown here and approved in a browser
zn-cloud login --browser           sign in through a browser on this machine
zn-cloud logout                    sign this device out and forget its token
zn-cloud status                    account, device, linked folders, last sync, waiting conflicts
zn-cloud vaults                    the account's vaults, encrypted ones marked unavailable
zn-cloud link <folder> --vault <name>      link a folder to a vault (--create makes the vault)
zn-cloud unlink <folder>
zn-cloud sync <folder>             sync once and exit
zn-cloud sync <folder> --watch     keep syncing until stopped
zn-cloud conflicts <folder>        files waiting for a decision
zn-cloud resolve <folder> <path> --keep local|cloud|both
```

Every command takes `--json` and `--no-input`, like `zn`. Exit codes tell a script what
happened without parsing text: synced, synced with conflicts waiting, not signed in,
refused.

Not in the first version: backups, sharing and publishing, encryption setup, and
encrypting an existing vault. The token a headless device gets cannot do them anyway
(see Access).

### Where it keeps things

- **The token**: `cloud.json` in the config folder `zn` already uses
  (`~/.config/zennotes`), mode 0600. That is the trust level of the tokens
  `zn connect` saves there: any program running as the user can read it. A headless box
  has no OS keychain to do better with, and the file says so.
- **Links and sync state**: a state folder outside the vault
  (`~/.local/state/zennotes-cloud`, or `ZENNOTES_CLOUD_HOME`), laid out as the desktop
  lays out its own, keyed by a hash of the folder's real path.
- **In the vault**: nothing new. The Connectors document said "beside the vault"; the
  apps keep state out of the vault so that it never syncs, and this client does the
  same.

## Sign-in for a machine with no browser

A device-code flow on the website, in the shape of RFC 8628, added beside the existing
sign-in and reusing its parts.

1. `zn-cloud login` asks the website for a code pair, naming itself: device name
   (`zn-cloud on <hostname>`), platform `cli`, version.
2. It prints a short code and an address, `zennotes.org/app/device`, and starts polling.
3. The user opens the address in a browser where they are signed in, types the code,
   and sees what they are approving: the device's name, what it will be able to do, and
   which vaults. They approve or cancel.
4. The next poll returns the token, user and device, in the shape the existing exchange
   returns.

On the server this is one new table in the pattern of `app_connect_codes` (codes stored
hashed, an expiry, single use), two API routes, one page in the style of
`/app/connect`, `cli` added to the platform rule, and the token-minting step shared
with `AppExchangeController`.

What it has to get right, because here the person approving did not start the flow in
the app they are looking at:

- **The approval page names the request.** The existing Authorize page shows only the
  account, because the app that asked is the one in the user's hand. This page shows the
  device name and where the request came from, and says plainly to approve only a
  sign-in you started yourself.
- **Short life, one use, limited guesses.** Ten minutes, single use, a per-user and
  per-address limit on wrong codes, and a polling interval the server enforces.
- **No secret passes through a chat.** The code the user reads is useless without the
  secret the client holds. That is the reason to prefer this over a code generated on
  the website and pasted into a terminal, which an agent would have to be handed in its
  conversation. The website once had a copyable connect code and removed it.

`zn-cloud login --browser` uses the sign-in that exists today, with the loopback
callback. It needs no website change, which matters for the order of the work: the whole
client can be built and tested before the device-code flow exists.

## Access

A headless device should be able to do less than an app, because it may sit on a
machine the user does not own.

- **Fewer abilities.** Minted with `sync:read` and `sync:write` only: no sharing, no
  backups. A read-only device (`sync:read`) is offered on the approval page, for a
  machine that only needs to read; the client then runs pull-only.
- **One vault, or a chosen few.** The approval page asks which vaults this device may
  sync, and the server enforces it. This is new server code: a restriction on the device,
  checked where `VaultPolicy` checks ownership and in the vault list. It is the control
  that limits what a compromised or careless remote machine can reach, so it belongs in
  the first version.
- **A shorter token.** 90 days, not 365, with the same sign-in again at the end.
- **Visible and removable.** The device appears under Connected apps with its platform,
  so a headless device is recognisable. Removing it there ends its access at the next
  request, which is what already happens for an app.

A folder filter on the client (`--only "Projects/**"`) is worth having and is not a
security control: the server cannot enforce a path filter, so it limits what a
well-behaved client downloads and nothing more. The document says so wherever it is
described.

## Encrypted vaults

The open decision carried over from Connectors. The facts that bear on it:

- Unlocking means the **account key**, and the account key opens every encrypted vault
  the account has, not only the one being linked.
- The security page promises that keys never leave your devices, and that end-to-end
  encryption cannot protect notes on a device someone else can unlock. A vendor's cloud
  computer is that device.
- A headless box has nowhere good to keep a key. The desktop uses the OS secret store;
  here it would be a file, or memory for as long as a process lives.

**Recommendation: the first version does not open encrypted vaults.** It never sends
the encryption header, so the server refuses it on an encrypted vault whatever the
client does. `zn-cloud vaults` lists them as encrypted and unavailable here, and `link`
refuses with one sentence saying why. A readable vault that another device later
encrypts retires its link with the message the apps already show.

The alternative, typing the passphrase into the client on a real terminal (never a flag,
never an environment variable, refused when input is not a terminal), puts the account
key on that machine. It is honest only on a machine the user owns, and it cannot be
told apart from one they do not.

The right answer later is narrower than either: a trusted device grants one vault's key
to one headless device (wrapped to a key pair the headless device made), so neither the
passphrase nor the account key ever reaches it. That is a new piece of the encryption
design with its own review, and it is not part of this work.

## One host per folder

Two sync hosts on one folder each read the other's writes as edits. Nothing prevents it
today because the desktop is a single process, and the desktop already refuses a folder
that is an offline copy of a self-hosted server for exactly this reason.

- `zn-cloud` takes a lock per linked folder in its state folder (a process id and a
  heartbeat), so two of its own processes never run on one folder, and a stale lock from
  a crashed run is recognised.
- It refuses to link a folder the desktop app on the same machine has linked, by reading
  the desktop's link records, and refuses an offline-copy folder the way the desktop
  does.
- Full protection needs the desktop to honor a shared marker too. That is a small
  follow-up in the desktop, noted here and not part of the first version.

## Conflicts without a screen

The engine never picks a winner and never writes a conflict copy by itself, and a
headless client must not change that.

- `sync` reports conflicts and exits with the "conflicts waiting" code. The rest of the
  vault has synced.
- `conflicts` lists them with both versions' details; `resolve` applies a decision, the
  same four the apps offer.
- The first sync of a folder that already has files against a vault that already has
  files works as it does in the apps: identical files are adopted, files on one side
  are copied to the other, and files that differ wait for a decision.
- The skill tells an agent never to resolve a conflict without asking the user, and to
  show them both versions.

## Running continuously

`--watch` is the shared auto-sync controller the apps use (a change debounced by two
seconds, a periodic run every minute, a cheap check for remote changes) driven by a
file watcher. Run-once needs nothing new: everything durable (cursor, conflicts,
refused paths) is already on disk.

The rate limit is per user and shared. A watching headless device spends part of the
budget the user's own apps use, so its remote check runs less often than an app's, and
the 429 handling the engine already has applies.

## The seventh skill

`zennotes-sync`, added to the bundle when the client ships. It teaches: signing in by
showing the user the address and the code (and never asking for a password or
passphrase), linking, syncing once or watching, what to do with a conflict, that
encrypted vaults are unavailable, and never to point it at a folder the desktop app
syncs. Its command table is generated from the client's own command registry, which
lives in this repository, so unlike the `zn` skill it cannot drift.

The page and the skill both carry the sentence that makes the trade plain: a vault
synced to a machine is a readable copy on that machine, for as long as that machine
keeps it.

## Order of work

Each step is useful by itself and the first two need nothing from the website.

1. **Extract.** Move the Node host into `packages/cloud-node`, with the one seam cut. No
   behavior change. Proof: the desktop's Cloud tests and the live encryption test, and
   the packaged app still launches.

   Built 2026-11-30. Twenty-three files moved with `git mv`, seventeen of them byte for
   byte. Two seams were cut, not one: the service is handed `setVaultSettings`, and the
   shape of a finished sign-in moved in from the app's deep-link module. The test counts
   reconcile exactly (thirteen test files moved, none lost), the packaged app launches,
   and the moved code was exercised through its real bridge in the packaged build,
   including the settings conflict that crosses the new seam. Not run: the live
   encryption test, which needs a local website and object store; it moved with the
   rest and is still skipped without them. The class names still say Desktop, on
   purpose: renaming them is a change of its own.
2. **The client on today's sign-in.** `login --browser`, `vaults`, `link`, `sync`,
   `status`, `conflicts`, `resolve`, the lock, `--watch`. Proof: two clients and the
   desktop app against a local website, the way the live test already runs.
3. **The website.** The `cli` platform, the device-code flow, reduced abilities, the
   vault restriction, Connected apps showing the platform, behind a flag in the style of
   `CLOUD_E2EE` (off, internal, beta, default).
4. **Ship.** `login` by device code, the `zennotes-sync` skill, the docs and the security
   page paragraph, the npm package, and an end-to-end run in a container with no browser
   and no app.

## Open decisions

1. **Encrypted vaults in the first version.** Recommended: unavailable, as above.
2. **The name.** `zn-cloud` for the command and `zennotes-cloud` for the package are
   working names. A hyphenated `zn-cloud` on the path lets `zn cloud ...` hand over to it
   later, the way `git` runs `git-<name>`, with one small change in ZenNotes/tui.
3. **Publishing to npm.** This would be the first package ZenNotes publishes there. The
   boundary documents left the scope and its ownership unsettled.
4. **The vault restriction.** Recommended in the first version. It is the largest piece
   of new server code here, and the one that most limits what a remote machine can
   reach.
5. **Who gets it.** Every Cloud plan, with a headless device counted like any other
   device (there is no device limit today), or a plan feature.
6. **Token lifetime and default access.** Recommended: 90 days, and read and write unless
   the user picks read-only when approving.

## Not part of this

- A hosted MCP endpoint with OAuth for the phone apps. Still parked.
- A local mirror of a self-hosted server from the command line. The server speaks the
  offline-copy protocol and the same engine drives it in the desktop app, so the package
  from step 1 makes it possible later. It is a different client for a different service.
- The browser version of Cloud, which is paused. Nothing here depends on it.
