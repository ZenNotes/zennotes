---
name: zennotes-cli
description: Use the ZenNotes command line tool, zn, to search, read, create, edit, move and organise notes, tasks, tags, comments and databases in a ZenNotes vault, on a local folder or a self-hosted ZenNotes server. Use when the user asks to do something in their ZenNotes vault and a shell is available, when notes must be found or changed reliably, when a self-hosted ZenNotes server is involved, or when zn itself has to be installed, connected or diagnosed.
---

# The `zn` command line

`zn` is ZenNotes in a terminal. It works on a plain folder and on a self-hosted
ZenNotes server, and it does not need the desktop app to be running or even installed.
Prefer it to editing files by hand for anything structural: it resolves the vault's
folders, rewrites links on a rename, keeps ids stable and returns JSON.

If your session has the ZenNotes MCP tools (`vault_info`, `read_note`, `list_tasks` and
the rest), use those instead of `zn` for the same job. They do the same things, and
edits made through them can be reviewed by the user in the app.

## Before the first command

```bash
zn --version          # is it installed?
zn status --json      # which vault is selected, and why
zn doctor --json      # configuration, access and server connectivity
```

When `zn` is missing, say so and offer to install it. Do not install without a yes.

- macOS and Linux with Homebrew: `brew install zennotes/tap/zn`
- Anywhere: the archive for the platform from
  https://github.com/ZenNotes/tui/releases/latest, checked against its `checksums.txt`
- The ZenNotes desktop app installs it from Settings, CLI

When no vault is selected, ask the user which folder or server to use. `zn setup` is an
interactive wizard: ask the user to run it themselves, since it cannot run unattended.

## Choosing the vault

Be explicit, so a command never lands in the wrong vault:

| Target | Write |
| --- | --- |
| A folder | `zn --vault ~/Notes <command>` or `ZENNOTES_VAULT=~/Notes` |
| A server | `zn --server https://notes.example.com <command>`, with the token in `ZENNOTES_REMOTE_TOKEN` |
| The saved default | Nothing. `zn status` says what it is |

- Never put a server token on the command line or in a file you write. Read it from the
  environment. To save a server for later, ask the user to run `zn connect <url>`, which
  asks for the token without showing it.
- `zn use`, `zn init`, `zn connect` and `zn vault add` change the user's saved default.
  Do not run them unless the user asked to change it.
- `zn vault mode root` or `zn vault mode inbox` moves every note to the other layout.
  Never pass an argument to it unless the user asked for exactly that.

## Scripting rules

- Add `--json` to every command whose result you will read, and `--no-input` so nothing
  ever waits for a prompt.
- Exit code 0 is success. On failure the error is on standard error, as JSON when
  `--json` is set.
- Note paths are relative to the vault and use `/`. Pass back the `path` a command
  returned, exactly. Do not build one from a folder name and a title.
- A long body goes on standard input: `zn create --title "Plan" --body - < plan.md`.
- `zn --help` lists every command and `zn <command> --help` its flags. Check there
  before using a flag this page does not show.

## Notes

```bash
zn list --json --limit 20                       # most recent first
zn list --folder inbox --tag book --json
zn search "quarterly review" --json             # full text
zn search-title "Reading" --json                # by title
zn read "inbox/Reading Log.md"                  # the body, to standard output
zn read "inbox/Reading Log.md" --meta --json    # with metadata
zn backlinks "inbox/Reading Log.md" --json      # notes that link here

zn create --title "Meeting with design" --folder inbox --subpath Meetings --body - --json
zn append "inbox/Reading Log.md" --body "- Finished [[Dune]]"
zn prepend "inbox/Reading Log.md" --body "Updated today."
zn capture "Idea: a reading tracker" --json     # one line in, a new note out
```

- `--folder` takes a system folder id, `inbox`, `quick` or `archive`. `--subpath` is the
  folder inside it. The vault decides where that is on disk.
- `zn create` writes the title as the note's first heading, so start the body below it
  and do not repeat the title there.
- `zn write <path> --body -` replaces the whole note. Read the note first, and prefer
  `append` or `prepend` for an addition.
- For a change in the middle of a note, read it, edit the text, and `zn write` it back,
  keeping the frontmatter and everything you did not mean to change.

## Organising

```bash
zn rename "inbox/Draft.md" --to "Launch plan"     # also rewrites links to the note
zn move "inbox/Launch plan.md" --folder inbox --subpath Projects
zn archive "inbox/Projects/Old plan.md"
zn trash "inbox/Scratch.md"                       # reversible
zn restore "trash/Scratch.md"
zn folder list --json
zn folder create "inbox/Projects/Website"
zn tag list --json
zn tag find book --json
```

`zn delete <path> --yes` and `zn folder delete <path> --yes` are permanent. Use them
only when the user asked for a permanent delete of that note or folder.

## Tasks, comments, databases

```bash
zn task list --json                  # open tasks, each with an id
zn task toggle "inbox/Plan.md#2"     # check off, or uncheck, by id
zn comment list "inbox/Plan.md" --json
zn comment reply "inbox/Plan.md" <thread-id> "Done, see the second paragraph." --author "Claude"
zn base list --json
zn base add "Reading list" --set Title="Dune" --set Status="To read" --json
```

The grammar behind each of these is in its own skill: zennotes-tasks and
zennotes-databases. To review a note with the user, answer in its comment threads with
`zn comment reply` instead of editing the body, and sign with your name through
`--author`.

## What `zn` does not do

Workflows, sync with ZenNotes Cloud, sharing and the Atlas graph live in the desktop
app. `zn open <path>` opens a note in the app when it is installed on this machine.

## On a machine with no vault

`zn` does not copy a vault from one machine to another. On a machine that has no vault
folder, point it at a self-hosted server with `--server`: every command above then runs
against the server and no files are kept locally. A vault that lives only in ZenNotes
Cloud, or only on the user's own devices, cannot be reached this way.
