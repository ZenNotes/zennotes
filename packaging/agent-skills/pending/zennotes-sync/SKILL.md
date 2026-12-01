---
name: zennotes-sync
description: Sync a ZenNotes Cloud vault to a folder on this machine with the zn-cloud command line, so notes can be read and edited where no ZenNotes app is installed, such as a server, a container or an agent's cloud computer. Use when the user asks to get their ZenNotes Cloud notes onto this machine, to keep a folder in step with ZenNotes Cloud, to sign in to ZenNotes Cloud from a terminal, or when zn-cloud says files are waiting for a decision.
---

# Syncing a Cloud vault with `zn-cloud`

`zn-cloud` signs this machine in to ZenNotes Cloud, links a folder to a Cloud vault and
keeps the two in step. It needs no ZenNotes app. Once a folder is synced it is an
ordinary ZenNotes vault: work in it with `zn` (the `zennotes-cli` skill) or as Markdown
files (the `zennotes-vault` skill), then sync again.

It is for ZenNotes Cloud only. A self-hosted ZenNotes server needs no sync client:
`zn --server <url>` works on it directly.

## Rules that come before everything else

1. A synced folder is a readable copy of the vault on this machine, for as long as this
   machine keeps it. If the machine is not the user's own, say so before the first sync.
2. Never ask the user for a password, a passphrase or a token, and never type one.
   Signing in shows a short code that the user approves in their own browser.
3. Never settle a waiting file without asking the user. Show them both versions first.
4. When a sync is refused because the folder lost its mark (`FOLDER_NOT_MARKED`), stop
   and tell the user. It usually means a disk is not mounted. Do not put the mark back
   yourself, and do not unlink and link the folder again unless the user decides to.
5. Never point it at a folder the ZenNotes app on the same machine syncs. The client
   refuses; do not look for a way around it.
6. End-to-end encrypted vaults cannot be opened by `zn-cloud`. That is deliberate. Tell
   the user to use the ZenNotes app for those, and stop.

## Before the first command

```bash
zn-cloud --version        # is it installed?
zn-cloud status --json    # signed in? which folders are linked? anything waiting?
```

When `zn-cloud` is missing, say so and offer to install it. Do not install without a
yes.

<!-- todo:install -->

## Signing in

```bash
zn-cloud login --json
```

The command prints one line of JSON at once and a second when it is over (the second
is shortened here):

```json
{"event":"code","user_code":"BCDF-GHJK","verification_uri":"https://zennotes.org/app/device","verification_uri_complete":"https://zennotes.org/app/device?code=BCDF-GHJK","expires_at":"2026-11-30T12:10:00.000Z","resumed":false}
{"ok":true,"account":{"email":"ada@example.com"},"access":{"vaults":null,"expires_at":"2027-02-28T12:00:00.000Z"}}
```

- Show the user the address and the code from the first line, exactly as given, and
  ask them to open the address on any device, type the code and approve. The code is
  not a secret: it is useless without a second half that never leaves this machine.
- On the approval page the user chooses which vaults this machine may sync, and whether
  it may change notes or only read them. Do not choose for them. The device can sync
  notes and nothing else.
- The command then waits, up to ten minutes. If your own time limit for a command ends
  first, run `zn-cloud login --json` again: it picks the same code up (`"resumed": true`)
  and goes on waiting. Do not show the user a second code unless the code changed.
- Exit code 0 means signed in, and `access` says which vaults and until when. Exit code
  4 means the user cancelled or the code ran out: ask before trying again.
- `zn-cloud login --browser` is only for a user sitting at this machine with a browser.

`zn-cloud logout` signs the machine out and revokes its token. Linked folders keep
their files.

## Linking a folder and syncing it

```bash
zn-cloud vaults --json                                # what this machine may sync
zn-cloud link ~/notes --vault "Work" --json           # once per folder
zn-cloud sync ~/notes --json                          # every time
```

- Use a new, empty folder unless the user names one. Never the home folder, and never a
  folder inside another linked folder: the client refuses both.
- `--vault` takes a name or an id. Add `--create` only when the user asked for a new
  vault.
- `sync` runs once and exits. Sync before reading, so what you read is current, and
  again after writing, so what you wrote reaches the user's other devices.
- `sync --watch` keeps going until it is stopped, for a machine that should stay in
  step by itself. Run it as a background process, not as a command you wait on.

## On a read-only device

When the user approved the device as read only, `sync` only pulls. Its answer has
`"read_only": true` and a `local_only` list: files that were changed, added, moved or
deleted on this machine. Those stay on this machine and are not uploaded while the
device is read only.

- Never tell the user a change is saved to their notes when it is in `local_only`. Say
  that it exists on this machine only.
- If they want it in their notes, they change the device to "Can change notes" under
  Connected apps on zennotes.org. The next `sync` then uploads the files that were
  added or changed here. Files that were deleted here are held back: that sync stops
  with `DELETIONS_HELD` and sends nothing until the user decides. Do not try to get
  around a read-only device.
- A file changed here and in Cloud still waits for a decision. `--keep local` and
  `--merged` keep that version on this machine, and Cloud keeps its own.

## Commands

<!-- generated:sync-commands -->
| Command | What it does |
| --- | --- |
| `zn-cloud login [--browser] [--no-open]` | Sign this machine in to ZenNotes Cloud |
| `zn-cloud logout` | Sign this machine out and forget its token |
| `zn-cloud status` | The account, the linked folders, their last sync and what is waiting |
| `zn-cloud vaults` | The Cloud vaults on the account |
| `zn-cloud link <folder> [--vault <name>] [--create]` | Link a folder to a Cloud vault |
| `zn-cloud unlink <folder>` | Stop syncing a folder |
| `zn-cloud sync <folder> [--watch] [--send-deletions]` | Sync a linked folder with its Cloud vault |
| `zn-cloud conflicts <folder> [path]` | Files waiting for a decision, or both versions of one |
| `zn-cloud resolve <folder> <path> [--keep <local\|cloud\|both>] [--as <path>] [--merged <file>] [--local-sha <sha256>] [--cloud-revision <number>]` | Settle one waiting file, then sync |

Every command also takes `--json` and `--no-input`, and `zn-cloud <command> --help` shows one command in full.
<!-- /generated:sync-commands -->

## What the exit code says

<!-- generated:sync-exit-codes -->
| Exit code | Meaning |
| --- | --- |
| 0 | Done. For sync: everything is in step |
| 1 | Failed: no network, or something unexpected |
| 2 | The command line was wrong |
| 3 | Done, and files are waiting for a decision |
| 4 | Not signed in |
| 5 | Refused: a busy folder, a folder another client syncs, a folder that lost its mark, an encrypted vault |
<!-- /generated:sync-exit-codes -->

With `--json`, a failure is `{"ok": false, "error": {"code": "...", "message": "..."}}`
on standard output. The `message` is written for the user: pass it on as it is.

| `error.code` | What to do |
| --- | --- |
| `NOT_SIGNED_IN`, `SIGNED_OUT` | Sign in again, with the user. |
| `NOT_AVAILABLE_YET` | ZenNotes Cloud does not sign in command line devices yet, or not for this account. Nothing on this machine fixes it, and no other way of signing in works. Tell the user and stop. |
| `FEATURE_NOT_ENTITLED`, `ACCOUNT_SUSPENDED`, `CLOUD_ACCESS_NOT_ENABLED` | The account cannot sync: its plan has no sync or has ended, it is suspended, or Cloud is invite-only and it has no invitation. Only the user can change that, on zennotes.org. Tell them what it said and stop; trying again gets the same answer. |
| `NOT_LINKED` | Link the folder first. |
| `FOLDER_BUSY` | Another `zn-cloud` run has the folder. Wait for it, or stop it. |
| `DESKTOP_SYNCS_FOLDER`, `OFFLINE_COPY` | The ZenNotes app owns this folder. Use another folder. |
| `VAULT_ENCRYPTED` | An end-to-end encrypted vault. Not available here; stop. |
| `VAULT_NOT_ALLOWED` | The user did not tick this vault when approving. Only they can change that, under Connected apps or by signing in again. |
| `READ_ONLY_DEVICE` | The device may only read. Only the user can change that, under Connected apps. |
| `DELETIONS_HELD` | Files were deleted on this machine while it was read only, and it may now write. Nothing was sent. Show the user the list and ask: `sync --send-deletions` deletes them everywhere; `unlink` then `link` brings the files back. Never choose for them. |
| `FOLDER_NOT_MARKED`, `NO_FOLDER` | The folder is gone, empty or not the one that was linked, as when a disk is not mounted. Nothing was changed in Cloud. Tell the user; do not force it. |
| `WATCH_SILENT` | A watch is holding the folder and did not take the request up. Nothing was changed. Tell the user. |
| `WATCH_ENDED`, `HANDED_OVER` | The watch had taken the decision up, and how it ended is not known. Run `zn-cloud conflicts` on the folder to see what is still waiting before doing anything else, and do not send the same decision again blind. |
| `OFFLINE` | No network. Nothing was lost; try again later. |

## When files are waiting for a decision

Exit code 3 from `sync` means everything else synced and some files could not: they
were changed on this machine and somewhere else. Sync never picks a winner and never
makes a copy by itself. Both versions are kept until the user decides.

```bash
zn-cloud conflicts ~/notes --json                     # what is waiting
zn-cloud conflicts ~/notes "Plans/Trip.md" --json     # both versions of one file
```

The second command gives `local.text`, `cloud.text`, `local.sha256` and
`cloud.revision`. Show the user both versions (a short summary of how they differ, and
the full text if they want it) and ask which to keep. Then pass their answer, with the
two values you were given, so that the decision applies to exactly what they saw:

```bash
zn-cloud resolve ~/notes "Plans/Trip.md" --keep cloud \
  --local-sha <local.sha256> --cloud-revision <cloud.revision> --json
```

- `--keep local` keeps this machine's version everywhere, `--keep cloud` takes Cloud's,
  and `--keep both` keeps the two as separate files.
- When the user wants a combination, write it to a file, show it to them, and after a
  yes use `--merged <file>` in place of `--keep`.
- If it answers `CHANGED_SINCE_COMPARED`, one side changed after you looked. Fetch both
  versions again and ask again.
- `resolve` syncs when it is done. While `sync --watch` is running on the folder, the
  watch carries the decision out and `resolve` still prints the answer. Do not stop a
  watch in order to settle a file.
