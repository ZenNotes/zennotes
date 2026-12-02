# A headless Cloud client

Status: design, 2026-11-30, with all five steps of "Order of work" built the same day,
short of releasing anything. Steps 1, 2 and the client's side of step 4 are on branch
`feat/agent-skills` in this repository (pull request ZenNotes/zennotes#1133): the Node
host in `packages/cloud-node`, the client in `apps/headless`. Step 5 follows it on
`feat/zn-cloud-followups`. Step 3, the website's side, is ZenNotes/website#151, with
the manual page in ZenNotes/website#152. Nothing is merged. The two sides were built
apart from the contract below and proved together; see the notes under each step.
Nothing is published, and the feature is off by default on the website. This is Phase 4 of
[Connectors](./connectors.md): the piece that lets an agent on a machine with no vault,
or a server, sync a ZenNotes Cloud vault from a command line. The findings below were
read from the code on that date (this repository at 2.95.0, and the website's `main`).
"Open decisions" at the end are Adib's to make; one of them, encrypted vaults, was
already open in the Connectors document.

Update, 2026-12-01. Both pull requests here and ZenNotes/website#151 are merged, and the
website runs it in production with `CLOUD_HEADLESS` at `internal`. That day the client
met the real service for the first time, from a Mac and from a clean Node 22 container
on Linux, on an account made for the purpose. What ran and passed: signing in by code;
`link --create`; a 30 MB file up, then down on both machines with the same checksum
(the download path against real object storage, which no local run had covered); a
conflict, and settling it with `--merged` through a running watch; the watch pushing
and pulling; a rename and a deletion; a read-only device pulling, pushing nothing and
listing what stays local; deletions held after the device was allowed to write, then
sent with `--send-deletions`; a device limited to one vault refused the other, and
refused `--create`; a vault deleted from the dashboard, which unlinked the folder and
kept its files; and signing out, which removed the device. What it found is recorded
where it applies: the refusal of a sign-in while the feature is off (under "Sign-in for
a machine with no browser"), and an account that may not sync, which ended as a plain
failure and now ends as refused under the service's code (`FEATURE_NOT_ENTITLED`,
`ACCOUNT_SUSPENDED`, `CLOUD_ACCESS_NOT_ENABLED`). Two more were fixed after the run,
from tests and not run against production again: `status` called a refusal a run that
failed, and it now says "was refused" and says held deletions once; and a device made
read only that had nothing to send was never refused, so it never learned, and
`status` went on saying it could change notes. A sync now asks what the device may do
before it starts, once a run and every ten minutes under a watch. Two requests in about
150 ended because the connection to the service was never made within ten seconds, both
in `link --create`, on a network that answered the next request in under one; every
request now gets one more try in that case and only that case, since nothing was sent
(`connect-retry.ts`). And the client's long sentences, each printed as one line, were
folded by the terminal in the middle of words: on a terminal they are now broken
between words, a command is never broken, and output that is piped or read by a
program is left exactly as it was (`wrap.ts`). Seen and left: a sign-in that picks up
a pending code even with under a minute left on it. Nothing is published yet.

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
agent skill's command table and the package's own page are generated from it.

It needs Node 22 or newer. On an older one it says so in one line and exits, before
anything else is loaded: npm only warns about a package's `engines`.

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

As built, the state folder holds `account/` (who is signed in and what the device may
do), `cloud-sync/` (links and sync state, in the desktop's layout), `locks/`,
`requests/` (decisions handed to a running watch, see "Conflicts without a screen"),
and `folders/`: one small record per linked folder with its path and how its last run
went. The engine files a link under a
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
answers 404 `HEADLESS_UNAVAILABLE`. The client then says that ZenNotes Cloud does not
sign in command line devices yet (`NOT_AVAILABLE_YET`, exit 5) and names no other way
in: the browser sign-in of a command line device is behind the same switch, and a
refusal there (403 `HEADLESS_UNAVAILABLE` at the exchange) gets the same answer, said
of the account. Found against production on 2026-12-01, where the first wording sent
people to `login --browser`.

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
  backups. Or with `sync:read` alone, for a machine that only needs to read: the
  approval page asks "Can change notes" or "Read only".
- **One vault, or a chosen few.** The approval page asks which vaults this device may
  sync, and the server enforces it. This is new server code: a restriction on the device,
  checked where `VaultPolicy` checks ownership and in the vault list. It is the control
  that limits what a compromised or careless remote machine can reach, so it belongs in
  the first version.
- **A shorter token.** 90 days, not 365, with the same sign-in again at the end.
- **Visible and removable.** The device appears under Connected apps with its platform,
  so a headless device is recognisable. Removing it there ends its access at the next
  request, which is what already happens for an app.

As built, a read-only device is real on both sides. The service refuses every write
from its token with 403 `READ_ONLY_DEVICE`. The client does not rely on being refused:
it runs the sync engine in a pull-only mode added for this (`pullOnly` on the
coordinator), which pulls, plans no upload at all, and reports what was added, changed,
moved or deleted on the machine as `local_only`. Every run lists those files and says
they stay on this machine, so nobody is left believing an edit reached their notes. A
file changed here and in Cloud still waits for a decision, and settling it changes this
machine only: Cloud keeps its own version.

What a device may do can be changed after approval, under Connected apps: the list of
vaults, and read only or not. The website asks for the password again first, and the
change applies at the device's next request. The client follows without a second
sign-in. A device recorded as read only asks before each run whether that is still so;
one recorded as able to write that is refused as read only learns it and does the run
again as a reader; `vaults` asks for the current list; and a sync refused with
`VAULT_NOT_ALLOWED` refreshes the record, so that `status`, which the refusal points
at, says what is true. A device made able to write uploads the files that were added
or changed on it at its next sync. Files that were deleted on it are held back until
`sync --send-deletions` (open decision 11 says why).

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
- The desktop app refuses the other way round. Before it links its vault folder to a
  Cloud vault, makes a vault for it, syncs it, or does anything else that writes into
  the folder or sends what is in it (settling a waiting file, restoring a backup,
  encrypting the vault), it looks in the folder for the client's mark and refuses with
  a sentence that says to run `zn-cloud unlink` first, or to delete the mark if the
  client is gone from the computer. The mark decides because it is in the folder: an
  app started from the Dock does not see a variable a shell profile sets, so the two
  programs can disagree about where the client keeps its records, and they cannot
  disagree about a file in the folder. The client's record is read only to name the
  vault. Where each program keeps its records, and the mark's name, are in one module,
  `packages/cloud-node/src/cloud-sync-hosts.ts`.
- What is still one-sided: the app leaves no mark of its own, so the client finds the
  app's links only through the app's records, in the app's usual data folder. See open
  decision 12.

As built: the lock is a file named for the folder, and the heartbeat is a touch of that
file, never a rewrite, so a holder that wakes up late cannot write its own name back
over a run that has taken the folder. The desktop check runs before every sync, not
only at `link`, so a folder the app links later stops syncing here. Two linked folders
may not sit one inside the other, and the home folder and the top of a disk are refused
outright, because linking uploads everything in the folder.

`sync --watch` holds the lock for as long as it runs. A second `sync` on the folder is
refused while it does. `resolve` and the two-version view of one file are not: the
watch does them for the second command (see "Conflicts without a screen").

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

While a watch runs, it is the one process allowed in the folder, and a watch is meant
to run for weeks, so "stop it, settle, start it again" was not good enough. A command
that needs the folder and finds a watch holding it leaves a small request file in the
state folder (`requests/<folder>/<id>.request.json`): show both versions of this file,
or settle it this way. The watch looks for requests between its runs, carries one out
exactly as the command would have alone, writes the answer beside it, and the command
prints that answer and exits with the same code. Nothing about the decision changes:
the same two values guard it, and the same sync follows.

What makes this safe to rely on is that a command always knows who has its request.
The watch takes a request by renaming its file, and the command takes one back by
removing it. Both are one step on the same file, so exactly one of them wins:

- A command that gives up (the watch did not take the request up in two minutes, or
  the command was stopped) takes its request back. If that succeeds, the watch never
  had it, and "nothing was changed" is true: `WATCH_SILENT`, or `STOPPED`.
- If it does not succeed, the watch has the request and is carrying it out. The
  command then waits for the answer for as long as the watch is alive, however long
  the sync takes, and never says nothing was changed. Stopped at that point, it says
  the watch has it (`HANDED_OVER`).
- If the watch ends before taking the request, the command takes the folder and does
  the work itself. If the watch dies in the middle of it, the command says that how
  far it got is not known (`WATCH_ENDED`) and points at `conflicts`, and does not do
  the work a second time on top of half of the first.

A decision is never carried out unobserved. A request names the command that left it,
and the watch drops one whose command has ended or that is older than a command ever
waits. What an earlier watch took and never answered is cleared when a watch starts,
answers nobody collected are cleared once they are old, and a file in a request's
place that is not a request this client could have written is removed.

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

   Added since, in the same pull request (ZenNotes/website#151): a device's list of
   vaults and its read-only setting can be changed after approval under Connected
   apps, behind a password confirmation; the read-only device itself (a fifth
   migration, the choice on the approval page, 403 `READ_ONLY_DEVICE` on every write);
   and the privacy page line about the address a sign-in request came from, which is
   now also cleared when the request is answered. The manual page for the client
   (`/docs/cloud-cli`) and the security page paragraph are a separate draft,
   ZenNotes/website#152, held until the client can be installed.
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

   Left for the release itself at that point: publishing the client, the install
   line in the skill, moving the skill into the bundle, the website's documentation,
   and a read-only device. Step 5 built all of it that can be built before the
   decision to publish.
5. **What the first review left.** Read-only devices, settling a file while a watch
   runs, the desktop app refusing a folder the client syncs, following a device whose
   access is changed on the website, and the package.

   Built 2026-11-30, after the first pull request was open. Each piece is described
   where it belongs above (Access, One host per folder, Conflicts without a screen)
   and under Publishing below. The client now has 149 tests.

   Proved, with the package installed by npm from the packed file (not the
   repository's build) against the website's branch served locally:

   - **A read-only device.** Approved as "Read only" on the real approval page, its
     token carried `sync:read` alone. Its first sync pulled the vault. A file added, one
     changed and one deleted on it were listed by every run and not uploaded, and the
     other machine received nothing. Asked directly with that token, the service
     answered 403 `READ_ONLY_DEVICE` to a push, an upload and a new vault. A file changed
     on both sides waited; `resolve --keep local` kept this machine's version here and
     left Cloud's alone.
   - **Access changed on the website.** Made able to write under Connected apps, the
     device uploaded its three waiting changes at the next sync and the other machine
     received them. Made read only again while its own record said otherwise, it was
     refused once, learned it, and finished the run as a reader. A device approved for
     one vault could not see, link or make another; given a second vault on the
     website it listed, linked and pulled it with no second sign-in; with the first
     taken away its sync was refused with exit 5 and its files were left alone.
   - **Settling under a watch.** With `sync --watch` holding a folder, a second `sync`
     was refused, and `conflicts`, the two-version view and `resolve --keep both` were
     answered through the watch, which went on running. The other machine received both
     files, the watch stopped cleanly on a signal, and no request file was left behind.
   - **The mark.** An empty folder in the linked folder's place, another vault's folder
     there, and the folder emptied under a running watch were each refused with
     `FOLDER_NOT_MARKED`, the watch stopping with exit 5. Cloud held the same four files
     after each, nothing was written into the empty folder, and linking again was not a
     way round. `unlink`, `link`, `sync` then filled a fresh folder and deleted nothing.
   - **The app's side of one host per folder.** The built desktop app, signed in
     through the Authorize page, was asked to link, to make a vault for, and to sync a
     folder the client had linked first. It refused all three with the sentence that
     names the vault, and made no vault. After `zn-cloud unlink` it linked and synced,
     and the client was then the one refused.
   - **The package.** The packed file had the same SHA-256 built on macOS, in a Linux
     container and on Windows 11. A plain `npm install -g` of that file, offline,
     worked on all three, on Node 22 and Node 24, and the installed command ran. On
     Node 18 and Node 20 the program printed its one line about Node 22 and exited 1.
     The client's tests and the Cloud host package's tests passed on all three systems,
     and were run there again on the final state of this step, after the review.

   That run found three things, all fixed: refusals that told people to sign in again
   for what Connected apps now changes; `status` still showing a vault after the sync
   that was refused for it; and a restricted device being told that `--create` would
   make the vault it could not see.

   An independent review of this step's changes then found no difference for a host
   that does not ask for a pull-only run (the desktop app and the phones), and eleven
   things in the rest, all fixed with tests. The ones that mattered:

   - A `resolve` handed to a watch could say "nothing was changed" after its two
     minutes while the watch went on and made the decision. The handover is now the
     take-or-take-back described under "Conflicts without a screen".
   - A command stopped with Ctrl-C left its request for the watch to carry out with
     nobody there. It now takes the request back, and the watch drops a request whose
     command has ended.
   - `resolve` on a device made read only since it last asked was refused each time
     and never learned. It now learns and settles on the machine, as `sync` did.
   - The app's refusal read the client's records where the app's own environment said
     they were. It now goes by the mark in the folder, and covers every action of the
     app that writes into the folder, not only linking and syncing.
   - Two ways a read-only host could still have written to Cloud, neither reachable by
     this client today, are closed in the engine: sending its version of a file that
     differed at a first sync, and retiring a vault that another replaces.
   - The check that the bundle needs nothing but Node could be passed by six ordinary
     ways of writing an import. The build now refuses on the bundler's own list.

   The fixed handover and the app's refusal were then run again against the website,
   with the package installed from its packed file:

   - A decision handed to a watch and carried to the end, eight times in a row.
   - The asking command interrupted while the watch was busy with a large upload and
     had not taken the request up: it said it had stopped and nothing was changed, the
     file was still waiting, and no request was left behind.
   - The asking command interrupted after the watch had taken the request up: it said
     the watch had it, and the watch finished the decision.
   - The app started without being told where the client keeps its records, as an app
     started from the Dock is: it refused to link, to make a vault for, to sync and to
     restore a backup into the folder, by the mark alone. With the mark deleted it
     linked and synced, and the client, which still had its record, would not touch the
     folder and could not link it again.

   That run found one more thing, and the worst of the day. Pulling a 45 MB file from
   the local website killed the client about half the time, with an assertion inside
   Node's own `fetch`. PHP's built-in server ends a download by closing the connection,
   with no length and no chunks, and the built-in `fetch` does not survive that when
   nobody is waiting for the last piece as it arrives, which is how anything that
   writes each piece to disk reads. It reproduces alone, in a dozen lines, on Node 22.23
   and Node 24.22. The client now fetches a file's contents over Node's `http` and
   `https` modules (`packages/cloud-node/src/cloud-download-fetch.ts`), which read such
   a body correctly: ten large pulls out of ten after the change, on both Nodes, where
   three of ten had survived before. The apps keep the built-in `fetch`; see open
   decision 13.

   Not done: nothing is published, the skill is still out of the installed bundle, and
   the tests have not run in this repository's CI on these changes, which are not
   pushed.

## Publishing

Prepared, and not done. Publishing is one command or one click once the name and the
registry account are settled (open decisions 2 and 3).

- **What is published** is four files: the bundled program, a page, the license, and a
  `package.json` with no dependencies and no scripts, so installing it runs nothing and
  fetches nothing else. `apps/headless/npm/` holds the page and the fields; that folder
  is marked private and has no program in it, so it cannot be published by mistake.
- **The build** refuses to write the file if anything but Node's own modules was left
  outside it, going by the bundler's own list (`apps/headless/only-node-imports.ts`).
- **`npm run pack:zn-cloud`** builds the client, reads the built file once more for
  imports, for anything loaded at run time (`import()`, `require`) and for the version
  it was built from, and writes `dist/zn-cloud/package/` and the packed file with its
  SHA-256 beside it. The two text files go in with LF line endings whatever the
  checkout holds them with.
- **`npm run test:zn-cloud-package`** packs, installs the packed file with npm into a
  scratch folder, offline, and runs the installed command. The workflow
  `zn-cloud-package.yml` runs it on Linux, macOS and Windows for every pull request that
  touches the client.
- **The first publish** is by hand, from the maintainer's machine, because a package
  that does not exist yet has no settings page to trust a workflow on:
  `npm run pack:zn-cloud`, then `npm publish --access public` in `dist/zn-cloud/package`,
  signed in to npm as the account that will own `zn-cloud`.
- **After that**, the same workflow stages each version when it is started by hand from
  the release's tag with the version typed in. It refuses any other version and any
  other ref. It uses npm's trusted publishing, so the repository holds no npm token,
  and staged publishing (`npm stage publish`, npm 11.15.0 or later), so nothing reaches
  users until the maintainer approves the staged version on npmjs.com (Staged Packages
  tab) with a security key. Two approvals, then: the GitHub environment `npm` (required
  reviewer: Adib) holds the run, and npm holds the version.
- **The trusted publisher** on npmjs.com (zn-cloud, Settings, Trusted Publisher, GitHub
  Actions) names organization `ZenNotes`, repository `zennotes`, workflow
  `zn-cloud-package.yml`, environment `npm`, with "Allow npm publish" and "Allow npm
  dist-tag" both off (staging is always allowed). A new connection expires unless it
  publishes within 2 days of being created, so it is made on the day of the first
  workflow publish (the 2.97.0 release), not earlier; an expired one is deleted and made
  again. Decided 2026-12-02.
- **The version** is the workspace's, so the release's version bump covers it:
  `apps/headless/package.json` is one of the files to align.
- **With the first publish** go the things that must not come earlier: the install
  line where the skill has its marker and the skill's move into the bundle
  (`packaging/agent-skills/README.md` says how), and the website's manual page
  (ZenNotes/website#152), whose install step is waiting for the same line.

## Open decisions

1. **Encrypted vaults in the first version.** Recommended: unavailable, as above.
2. **The name.** Decided 2026-11-30: `zn-cloud` for the command and for the package,
   with no scope, so the install line is `npm install -g zn-cloud`. The name was free
   on npm that day. A hyphenated `zn-cloud` on the path lets `zn cloud ...` hand over
   to it later, the way `git` runs `git-<name>`, with one small change in ZenNotes/tui.
3. **Publishing to npm.** This will be the first package ZenNotes publishes there. An
   unscoped name is published from a user's account; the organization `lumarylabs`
   exists as well. Done: the first publish was 2.96.0, by hand (2026-12-02). Later
   versions are staged by the workflow and approved on npmjs.com (see Publishing).
4. **The vault restriction.** Recommended in the first version. It is the largest piece
   of new server code here, and the one that most limits what a remote machine can
   reach.
5. **Who gets it.** Every Cloud plan, with a headless device counted like any other
   device (there is no device limit today), or a plan feature.
6. **Token lifetime and default access.** Recommended: 90 days, and read and write unless
   the user picks read-only when approving. Built that way: "Can change notes" is the
   choice already made on the approval page, and "Read only" is the other.
7. **Settling a file while a watch runs.** Decided 2026-11-30: kept as built. The
   running watch takes the decision from the second command (see "Conflicts without a
   screen"). The first form of this was a refusal: stop the watch, settle, start it
   again.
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
    answers. The page says so in ZenNotes/website#151, which has to be merged before the
    flag is turned on for anyone.
11. **A deletion made on a read-only device.** Decided 2026-11-30: held back. When such
    a device is later allowed to write, its next sync stops before sending anything
    if files were deleted on it meanwhile, lists them (`DELETIONS_HELD`), and waits:
    `sync --send-deletions` sends them, and `unlink` then `link` brings the files back.
    A file that was put back is no longer held. Files added or changed there go up
    with the same run once the deletions are decided. A deletion spreads to every
    device, and whoever made it on a read-only machine, often an agent tidying a
    folder, was not deleting anyone's note.
12. **A mark from the app.** Decided 2026-11-30: no. The client leaves a mark in a
    folder it links, and the app refuses a folder that has one. The app leaves none,
    so the client knows the app's folders from the app's records in its usual data
    folder, which is fixed for the released app on every system. Only a build pointed
    at another data folder is missed, and that is not worth a new file in the
    `.zennotes` folder of every vault the app syncs with Cloud.
13. **How the apps fetch a file's contents.** Decided 2026-11-30: left as it is. The
    desktop app reads downloads with the built-in `fetch` that failed for the client
    (see step 5). The website's code shows why that is not a problem in production:
    a file's contents are served by object storage through a signed address, which
    sends a length, so the real service does not answer in the way that fails. Only a
    website on a developer's machine does. Giving the app the client's transport is
    one line where the app builds its sync service, should that ever change.

## Not part of this

- A hosted MCP endpoint with OAuth for the phone apps. Still parked.
- A local mirror of a self-hosted server from the command line. The server speaks the
  offline-copy protocol and the same engine drives it in the desktop app, so the package
  from step 1 makes it possible later. It is a different client for a different service.
- The browser version of Cloud, which is paused. Nothing here depends on it.
