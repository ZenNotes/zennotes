---
name: zennotes-vault
description: How a ZenNotes vault is laid out on disk and the rules for changing it safely. Use before reading, creating, moving, renaming or deleting anything in a ZenNotes vault, when a path such as inbox/ or archive/ has to be worked out, when the user mentions the .zennotes folder, templates, daily, weekly or monthly notes, or attachments, or whenever another ZenNotes skill is about to write files.
---

# ZenNotes vault

A ZenNotes vault is a folder of plain Markdown files. There is no database: the files
are the notes, and the app watches the folder, so a change you make on disk shows up in
the app at once. That also means a wrong change is live at once. Read this before
writing.

## Find the vault first

- With the `zn` CLI: `zn status --json` names the selected vault and where the choice
  came from, and `zn vault info --json` gives its root (a folder, or a server URL) and
  note counts. See the zennotes-cli skill.
- With files only: the vault root is the folder that holds `.zennotes/`.

Say which vault you are about to change before you change it.

## The four system folders are ids, not paths

ZenNotes files every note into one of four areas: `inbox`, `quick`, `archive`, `trash`.
By default these are four folders at the vault root. Two settings in
`.zennotes/vault.json` move them:

- `primaryNotesLocation` is `inbox` or `root`. With `root` (the layout of an imported
  Obsidian vault) ordinary notes sit directly at the vault root, with no `inbox/` in
  their path.
- `systemFolderPaths` maps an id to another top-level folder name, for example
  `{ "archive": "99 Archive", "quick": "Scratch" }`.

So never build a path from a folder name you assume. Instead:

- Pass the id and let the tool resolve it: `zn create --folder inbox --subpath "Projects"`,
  `zn move <path> --folder archive`.
- Use the `path` a tool returned (`zn list --json`, `zn create --json`) exactly as given.
- Working from files alone, read `primaryNotesLocation` and `systemFolderPaths` from
  `.zennotes/vault.json` and resolve the folder yourself. A key that is absent means the
  default name.

`zn vault mode` with no argument prints the layout. With an argument it moves every
note to the other layout, so never pass one unless the user asked to switch.

## What lives where

| On disk | What it is |
| --- | --- |
| `*.md` under the notes area | Notes. See zennotes-markdown and zennotes-tasks |
| `<Name>.base/` | A database: one folder per database. See zennotes-databases |
| `*.excalidraw` | A drawing, in Excalidraw's own JSON. Leave its contents to the app |
| `assets/` | Where new attachments go. A file anywhere in the vault can be embedded |
| `attachements/`, `_assets/` | Older attachment folders, still read. The first is spelled that way on purpose: never rename it, and never create a corrected `attachments/` beside it |
| `.zennotes/` | The app's own data. Rules below |

## `.zennotes/` belongs to the app

| Path | What it holds | You may |
| --- | --- | --- |
| `vault.json` | This vault's settings | Read it. Change one key only when the user asked for that setting, and keep every other key as it is |
| `templates/` | Note templates | Read them, and add one when asked (below) |
| `workflows/` | Workflow files | Add a draft. See zennotes-workflows |
| `comments/` | Comment threads, one file per note | Read. Write only through `zn comment` or the MCP comment tools |
| Everything else | Caches, review records, run ledgers, deleted attachments | Nothing. Do not read meaning into them and never write them |

## Renaming, moving, deleting

Do these through `zn` (or the ZenNotes MCP tools when your session has them), not with
`mv` and `rm`:

- `zn rename <path> --to "New title"` also rewrites the `[[links]]` that point at the
  note. A raw rename leaves every one of them broken.
- `zn move`, `zn archive` and `zn trash` take the note's comments and other sidecar
  files along.
- Delete with `zn trash <path>`, which the user can undo. `zn delete <path> --yes` is
  permanent: use it only when the user asked for a permanent delete of that note.

Ask before anything destructive, and before any change that touches more than a few
notes.

## Templates

A template is a Markdown file in `.zennotes/templates/`. Its frontmatter describes the
template and is not copied into the notes it makes:

<!-- check:template -->
```markdown
---
name: Meeting
description: Agenda, decisions and action items
category: Custom
titleTemplate: "Meeting {{date}}"
targetFolder: inbox
targetSubpath: Meetings
---
# {{title}}

Date: {{date}}

## Decisions

{{cursor}}
```

Only `name` matters; the other keys are optional. `category` is `Engineering`,
`Personal` or `Custom`, and `targetFolder` is a system folder id.

A vault may also name a template folder of its own (`templates.folder` in
`vault.json`). A note in that folder is a template as it stands: the whole file,
frontmatter included, is what a new note receives.

Variables, filled in when a note is made from the template:

| Variable | Becomes |
| --- | --- |
| `{{title}}` | The new note's title |
| `{{date}}` | Today as `YYYY-MM-DD` |
| `{{date:FORMAT}}` | Today in a custom format, for example `{{date:dddd D MMMM}}` |
| `{{time}}` | The time as `HH:mm` |
| `{{week}}` | The ISO week number, two digits |
| `{{cursor}}` | Nothing. It marks where the caret lands |
| `{{modified_date}}`, `{{modified_time}}`, `{{modified_datetime}}` | Stay in the note and always show when it was last changed |

Anything else in double braces is left exactly as written.

## Daily, weekly and monthly notes

Each kind is optional and configured in `vault.json` under `dailyNotes`, `weeklyNotes`
and `monthlyNotes`: `enabled`, a `directory` inside the notes area, and a
`titlePattern`. The defaults are `Daily Notes` with `yyyy-MM-dd`, `Weekly Notes` with
`yyyy-'W'ww` and `Monthly Notes` with `yyyy-MM`. Both `directory` and `titlePattern` may
hold date tokens (`yyyy`, `yy`, `M`, `MM`, `MMM`, `MMMM`, `d`, `dd`, `EEE`, `EEEE`, `w`,
`ww`), with literal words in single quotes.

Never guess where today's note is:

- With the ZenNotes MCP tools, call `daily_note`. It returns the path, and what to create
  the note with when it does not exist yet.
- Otherwise read the settings and build the path from them. When daily notes are not
  enabled, ask the user where the entry should go.

By default a task written in a daily note counts as due on that note's date
(`dailyNotes.tasksDueOnNoteDate`), so do not add a `due:` that repeats it.
