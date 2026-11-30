# zn-cloud

Sync a [ZenNotes Cloud](https://zennotes.org) vault to a folder from a command line,
on a machine with no ZenNotes app: a server, a container, an agent's cloud computer.

Once a folder is synced it is an ordinary ZenNotes vault, plain Markdown files on disk.
Read and edit them with anything, then sync again.

It is for ZenNotes Cloud only. A self-hosted ZenNotes server needs no sync client.

## Install

It needs Node.js 22 or newer and nothing else.

```bash
npm install -g zn-cloud
zn-cloud --version
```

## First run

```bash
zn-cloud login                          # shows a short code to approve in a browser
zn-cloud vaults                         # the vaults this machine may sync
zn-cloud link ~/notes --vault "Work"    # once per folder
zn-cloud sync ~/notes                   # every time
zn-cloud sync ~/notes --watch           # or keep it in step until stopped
```

`login` prints an address and a short code. Open the address on any device, type the
code and approve. On that page you choose which vaults this machine may sync, and
whether it may change notes or only read them. No password is typed on the machine,
and the device you approved can be removed at any time under Connected apps.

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

## Exit codes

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

With `--json`, every answer is JSON on standard output, and a failure is
`{"ok": false, "error": {"code": "...", "message": "..."}}`.

## When a file was changed in two places

Sync never picks a winner and never makes a copy by itself. A file changed on this
machine and somewhere else waits, with both versions kept, until you decide:

```bash
zn-cloud conflicts ~/notes                               # what is waiting
zn-cloud conflicts ~/notes "Plans/Trip.md"               # both versions of one file
zn-cloud resolve ~/notes "Plans/Trip.md" --keep cloud    # or local, or both
```

## What it keeps on the machine

- **The sign-in token**, in `cloud.json` in the ZenNotes settings folder
  (`~/.config/zennotes`, or `%APPDATA%\zennotes` on Windows), readable by its owner
  only. The token can sync notes and nothing else, and it expires after 90 days.
  `zn-cloud logout` revokes it.
- **Links and sync state**, in a state folder outside every vault.
  `ZENNOTES_CLOUD_HOME` moves it.
- **One small file in each linked folder**, `.zennotes/zn-cloud.json`, naming the
  vault the folder is linked to. Nothing in the folder is read or written without it,
  so an empty folder left by a disk that is not mounted is never taken for a vault
  whose notes were all deleted. The file never syncs.

A synced folder is a readable copy of the vault on that machine, for as long as the
machine keeps it.

## What it will not do

- **Open an end-to-end encrypted vault.** Those stay in the ZenNotes apps.
- **Share a folder with another sync client.** One run per folder at a time, and never
  a folder the ZenNotes app on the same machine syncs.
- **Upload from a read-only device.** Changes made on one stay on that machine and are
  listed by every sync. They are uploaded only if the device is later allowed to change
  notes, and files deleted on it are held back even then, until you run
  `zn-cloud sync <folder> --send-deletions`.

## More

- The manual: <https://zennotes.org/docs/cloud-cli>
- Source and issues: <https://github.com/ZenNotes/zennotes> (`apps/headless`)

MIT License.
