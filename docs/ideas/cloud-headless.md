# A headless Cloud client

Status: design, 2026-11-30, with all four steps of "Order of work" built the same day,
short of releasing anything. Steps 1, 2 and the client's side of step 4 are on branch
`feat/agent-skills` in this repository: the Node host in `packages/cloud-node`, the
client in `apps/headless`. Step 3, the website's side, is on branch
`claude/cloud-headless-sign-in-85c8bc` in the website repository. Neither branch is
pushed or merged. The two sides were built apart from the contract below and proved
together; see the notes under each step. Nothing is published, and the feature is off
by default on the website. This is Phase 4 of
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
zn-cloud conflicts <folder> <path> both versions of one of them
zn-cloud resolve <folder> <path> --keep local|cloud|both
zn-cloud resolve <folder> <path> --merged <file>
```

Every command takes `--json` and `--no-input`, like `zn`. Exit codes tell a script what
happened without parsing text: 0 done (for a sync, everything in step), 1 failed, 2 a
wrong command line, 3 done with files waiting for a decision, 4 not signed in, 5
refused. An error in JSON carries a `code` that says which refusal it was.

The table of commands is `apps/headless/src/commands.ts`; `--help` prints it, and the
agent skill's command table is generated from it.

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
- **In the vault**: one small file, `.zennotes/zn-cloud.json`, which says which vault
  the folder is linked to and never syncs (see "A folder that vanishes"). Everything
  else stays out. The Connectors document said "beside the vault"; the apps keep state
  out of the vault so that it never syncs, and this client does the same.

As built, the state folder holds `account/` (who is signed in), `cloud-sync/` (links and
sync state, in the desktop's layout), `locks/`, and `folders/`: one small record per
linked folder with its path and how its last run went. The engine files a link under a
hash of the path, so without that record nothing could list the linked folders.
`ZENNOTES_CONFIG_DIR` moves the token and `ZENNOTES_CLOUD_HOME` the rest, and
`zn-cloud status` prints both places.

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

### The contract between the client and the website

Written down before either side was built, so that the two can be built apart and
still meet. Errors use the envelope the API already has,
`{ "error": { "code": "...", "message": "..." } }`.

**Start.** `POST /api/v1/app/device/start`, no sign-in, limited per address.

```json
{ "device_name": "zn-cloud on buildbox", "platform": "cli", "app_version": "2.96.0" }
```

answers 200 with

```json
{
  "device_code": "a long secret only the client ever holds",
  "user_code": "BCDF-GHJK",
  "verification_uri": "https://zennotes.org/app/device",
  "verification_uri_complete": "https://zennotes.org/app/device?code=BCDF-GHJK",
  "expires_in": 600,
  "interval": 5
}
```

The user code is eight letters from `BCDFGHJKLMNPQRSTVWXZ`, shown as two groups of
four. Typed back, case and the hyphen do not matter. With the feature off the route
answers 404 `HEADLESS_UNAVAILABLE`.

**Poll.** `POST /api/v1/app/device/token` with `{ "device_code": "..." }`, no sign-in.
Until the user decides it answers 400 with one of four codes: `AUTHORIZATION_PENDING`
(ask again after `interval` seconds), `SLOW_DOWN` (asked too soon: add five seconds to
the interval), `ACCESS_DENIED` (the user cancelled, or may not use this feature), and
`EXPIRED_TOKEN` (ten minutes passed, or the code was never issued or was already used;
one answer for all three, so the route cannot be used to test codes). Once approved it
answers 200, one time only:

```json
{
  "token": "...",
  "user": { "name": "Ada", "email": "ada@example.com" },
  "device": { "id": "...", "name": "zn-cloud on buildbox", "platform": "cli" },
  "access": {
    "abilities": ["sync:read", "sync:write"],
    "vaults": null,
    "expires_at": "2027-02-28T12:00:00Z"
  }
}
```

`access.vaults` is `null` for every vault, or a list of `{ "id", "name" }` for the ones
chosen on the approval page.

**The approval page.** `/app/device`, signed in. The user types the code and is shown
the device's name, its version, the address the request came from and when, what it
will be able to do, and a choice of vaults: all of them, or the ones ticked. Approve or
cancel. Wrong codes are limited per account and per address.

**The browser sign-in.** `POST /api/v1/app/exchange` accepts `"platform": "cli"`, mints
the same reduced token for every vault, and adds the same `access` object to its
answer. `zn-cloud` always names itself `cli`, in both sign-ins. It also adds
`platform=cli` to the `/app/connect` address it opens, so the Authorize page can say
what a command line device gets, and a code issued from that page can be exchanged
only as `cli`. Apps send no such parameter, and a code issued without it cannot be
exchanged as `cli`.

**What a `cli` device may call.** A short list, and everything else is refused with 403
`NOT_ALLOWED_FOR_DEVICE`: the account, the vault list, creating a vault (only when the
device has every vault), and for a vault it has: manifest, changes, revisions and
their downloads, mutations and uploads. And signing itself out. Not: deleting a vault,
replacing one with an encrypted one, the encryption keyset, shares, backups. A vault
outside the device's list answers 403 `VAULT_NOT_ALLOWED`, and the vault list leaves it
out. `GET /api/v1/account` carries the same `access` object, so a client can learn that
its list changed.

**The flag.** `CLOUD_HEADLESS`, with the values `CLOUD_E2EE` has: off, internal (the
accounts in `CLOUD_HEADLESS_USERS`), beta, default.

Not in this version: a read-only device. The token could be minted with `sync:read`
alone, but the sync engine has no pull-only run, so the client could not use it
honestly yet.

## Access

A headless device should be able to do less than an app, because it may sit on a
machine the user does not own.

- **Fewer abilities.** Minted with `sync:read` and `sync:write` only: no sharing, no
  backups. A read-only device (`sync:read` alone), for a machine that only needs to
  read, is the natural next step and is not in this version: the sync engine has no
  pull-only run, so the client could not use such a token honestly yet.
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

As built: the lock is a file named for the folder, and the heartbeat is a touch of that
file, never a rewrite, so a holder that wakes up late cannot write its own name back
over a run that has taken the folder. The desktop check runs before every sync, not
only at `link`, so a folder the app links later stops syncing here. Two linked folders
may not sit one inside the other, and the home folder and the top of a disk are refused
outright, because linking uploads everything in the folder.

One consequence to know: `sync --watch` holds the lock for as long as it runs, so
`resolve`, and the two-version view of one file, are refused while it does. The plain
list of what is waiting reads stored state and always answers. See open decision 7.

## A folder that vanishes

Found while building, and not in the first draft of this design. To the sync engine a
folder is whatever is at a path. On a server, what is at the path can stop being the
folder that was linked: a disk that is not mounted leaves an empty folder where the
notes were, and a restore can put a different folder there. To the engine either one is
every note deleted, and it would delete them from Cloud and then from every other
device. The apps do not meet this (their vault is a folder someone is looking at), so
the engine has no opinion about it.

The client has one. `link` leaves one small file in the folder,
`.zennotes/zn-cloud.json`, naming the vault the folder is linked to. Before the engine
does anything in the folder, the file has to be there and name that vault; otherwise
the run stops with `FOLDER_NOT_MARKED` and nothing is changed anywhere. An empty mount
point does not have the mark. A folder swapped for another does not have it. Deleting
notes, all of them even, leaves it where it is, and that syncs as the deletion it is.

Two details carry the weight:

- **It is asked for at every step, not once per run.** The check sits between the
  engine and the folder, so it runs before the scan a run plans from and before each
  file a pull writes. A disk that goes away in the middle of a run is caught at the
  next step, before the emptied folder is read as a deletion and before a pulled note
  is written into what is now the mount point.
- **The way out deletes nothing.** `unlink` sets the folder's sync state aside with the
  link, so `link` after it meets the folder afresh: files are matched, copied across, or
  left waiting for a decision, and nothing is deleted on one side for being absent from
  the other. An already linked folder that has lost its mark cannot be "linked again"
  around the refusal.

The first version of this was weaker, and is worth recording because a test failure on
Windows is what exposed it. It refused a folder that had files and was now completely
empty, judged once before a run, with a flag to override. A folder that emptied while a
run was in flight slipped through: that run recorded the folder as empty, and the next
run deleted the vault. A mark that must be present at every step has no such window,
and needs no override.

The mark is the one thing the client keeps inside a vault. It lives under `.zennotes`,
where the engine syncs only the files it knows by name, so it never leaves the machine
it was written on.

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

As built: files that differ on a first sync are ordinary waiting files (the engine no
longer keeps a separate list for them). `conflicts <folder> <path>` prints both
versions and the two values that identify them, this machine's hash and Cloud's
revision; passing those to `resolve` (`--local-sha`, `--cloud-revision`) makes it
refuse if either side changed after the user saw it, so a decision is never applied to
a version nobody looked at. `resolve` syncs afterwards, which is what carries the
decision to Cloud. Vault settings that differ wait in the same list and are settled
whole, `--keep local` or `--keep cloud`.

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

   Built 2026-11-30 in `apps/headless`: about 2,600 lines of client and 84 tests, on
   top of `packages/cloud-node` with two additions there (the sync service can list
   what is waiting from stored state, and exports the name it files a folder under).
   It bundles to one 457 KB file that imports nothing but Node's own modules.

   Proved, with that one file run from a folder with no `node_modules`, against the
   real website served locally on SQLite: two machines signed in through the
   website's own Authorize page in a browser; one made a vault and pushed two notes
   and a 300 KB binary file; the other linked it and pulled them, the binary byte for
   byte; an edit went back the other way; both edited one note, and the second sync
   exited 3 with both versions kept and no copy made, while an unrelated file still
   went up; `resolve` refused a decision made about a version that had since changed,
   then kept both, and the two folders ended identical. `sync --watch` with the real
   file watcher pushed a saved file within 2 seconds and pulled a change made elsewhere
   after 32 (the half-minute look at Cloud), refused a second run on its folder, and
   left no lock behind when stopped with a TERM signal. Signing out revoked the token
   on the website, and a kept copy of it was then refused with exit 4.

   That run also confirmed two findings above on the real service: a device that signs
   in this way is recorded as platform `desktop`, and its token carries all four
   abilities, including the two a headless device should not have. Step 3 changes both.

   Not proved at that point, and proved since under step 4: the desktop app as a
   third client in the same run; an encrypted vault
   against the real service (the refusal is covered with an in-memory Cloud, where the
   client refuses before any request); uploads over 5 MiB, which the local website does
   not accept without direct uploads turned on; and Windows, where the tests are
   written to run but no run has happened yet.
3. **The website.** The `cli` platform, the device-code flow, reduced abilities, the
   vault restriction, Connected apps showing the platform, behind a flag in the style of
   `CLOUD_E2EE` (off, internal, beta, default).

   Built 2026-11-30 in the website repository, in its own session, from the contract
   above: three migrations (sign-in requests, the vault restriction, the list of a
   device's vaults), the two routes, the approval page, the reduced 90 day token, the
   list of routes a command line device may call, Connected apps showing such devices
   with their vaults and expiry, and the `CLOUD_HEADLESS` flag, off by default. Its
   suite passes with about 180 new tests. The check that a device may call a route runs
   where every signed-in request already passes, so a route added later is refused to
   a command line device until someone lists it.

   Where it settled what the contract left open: the address shown to the user is
   built from the host the request came in on; a `cli` sign-in refused at the exchange
   answers 403 `HEADLESS_UNAVAILABLE`; every device's answers carry `access`, apps
   with their four abilities and a year; a command line device cannot make an
   encrypted vault; wrong codes are limited to five per account and ten per address
   in ten minutes. And one addition agreed after the first run: the client adds
   `platform=cli` to the address of the browser sign-in, the Authorize page then says
   what a command line device gets, and the code it issues can only be exchanged as
   `cli`.

   The migrations ran on SQLite and on PostgreSQL 17, with tests of two requests
   racing for one code; the last small changes, to the Authorize page and the code it
   issues, ran on SQLite only.

   Not done there: the privacy page does not yet mention the address a sign-in
   request came from (see open decision 10), and a device's list of vaults cannot be
   edited after approval.
4. **Ship.** `login` by device code, the `zennotes-sync` skill, the docs and the security
   page paragraph, the npm package, and an end-to-end run in a container with no browser
   and no app.

   Built 2026-11-30, short of publishing. `zn-cloud login` is the code sign-in. A run
   that is cut short leaves its pending code on disk and the next run picks the same
   code up, because an agent's limit on one command is often shorter than a person
   takes to approve. The client names itself `cli` in both sign-ins, keeps what the
   service says it may sync and shows it in `status`, and words the two refusals only
   it meets. The skill is written, with its command table and exit codes generated
   from the client's table; it waits in `packaging/agent-skills/pending/` and is not in
   the bundle the app installs, because a skill must not teach an agent a program the
   user cannot get yet.

   Proved, with the one bundled file and the website's branch served locally:

   - **Code sign-in, three systems.** macOS, a bare Node 22 container on Linux with no
     browser and no app, and Windows 11, each approved from a browser on another
     machine. The website recorded each as `cli`, with the two sync abilities and an
     expiry 90 days out.
   - **One vault, four clients.** Notes written on each of the three reached the
     others, and the desktop app, signed in as an app, synced the same vault both ways
     with them. The watcher ran on real inotify and on Windows: a note saved in a
     folder made that moment arrived in 3 seconds, a change made elsewhere in 33.
   - **The restriction.** A machine approved for one vault saw one vault, could not
     link the other or make a new one, and the service itself, asked directly with that
     machine's token, answered 403 on every route tried outside its list and on every
     route that is not sync.
   - **The app's folder.** Pointed at the folder the desktop app was syncing, the
     client refused, reading the app's real link record.
   - **Encryption.** The desktop app turned the shared vault into an end-to-end
     encrypted one. The clients then listed it as unavailable, refused to link it, and
     on their next sync unlinked the folder and left its files alone.
   - **A large file.** 8.5 MB went up from macOS by direct upload and came down in the
     Linux container with the same hash.
   - **Removal.** A device disconnected on Connected apps was refused at its next
     request, with exit code 4.

   The client's tests (105) also run on Linux and on Windows 11, where they found
   three things macOS had hidden: a folder removed between two checks surfaced as a
   raw file error, shared error sentences ended in a button only the app has, and one
   test passed on macOS by timing alone. All three are fixed.

   Left for the release itself: publishing the client (open decisions 2 and 3), how to
   install it, written where the skill has its marker, moving the skill into the
   bundle, the website's documentation and the security page paragraph, and a read-only
   device, which needs a pull-only run in the sync engine first.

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
7. **Settling a file while a watch runs.** As built, `resolve` is refused while
   `sync --watch` holds the folder: stop the watch, settle, start it again. Simple and
   safe, and awkward for a watch that is meant to run for weeks. The alternative is for
   the running watch to take the decision from the second command, which is a small
   protocol between two processes and more to get wrong. Recommended: ship as built,
   and add the handover if people run into it.
8. **The mark, and the refusal without it.** Built as described under "A folder that
   vanishes". It is this document's one behavior the apps do not share, and the one
   file the client keeps inside a vault, so it is listed here to be agreed and not only
   found in the code.
9. **What was built on a recommendation.** Decisions 1, 4 and 6 were open when steps 3
   and 4 were built, and they were built as recommended so the work could be judged
   whole: encrypted vaults unavailable, the vault restriction in, 90 days, read and
   write. Each can still be changed; the vault restriction is the costly one to undo.
   Decision 5 is answered for now by the flag: off for everyone until it is turned on.
10. **The privacy page.** The address a code sign-in was requested from is shown on the
    approval page. It is kept while the request is open, cleared when the request is
    approved or cancelled, and removed with the request, within a day, when nobody
    answers. The page should say so before the flag is turned on for anyone.

## Not part of this

- A hosted MCP endpoint with OAuth for the phone apps. Still parked.
- A local mirror of a self-hosted server from the command line. The server speaks the
  offline-copy protocol and the same engine drives it in the desktop app, so the package
  from step 1 makes it possible later. It is a different client for a different service.
- The browser version of Cloud, which is paused. Nothing here depends on it.
