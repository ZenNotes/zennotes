---
name: zennotes-workflows
description: Write ZenNotes workflows, the small pipeline files in .zennotes/workflows that select notes and then tag, move, rename, archive or summarise them, when the user runs them or when a note changes. Use when the user wants to automate something across their ZenNotes vault, asks for a workflow, a recurring cleanup, an inbox triage, a weekly review or a generated index, or wants an existing workflow explained or fixed.
---

# ZenNotes workflows

A workflow is a Markdown file that describes a pipeline over notes: pick a set, narrow
it, then do something with it. ZenNotes shows the same file as text and as a canvas,
plans every run before writing, shows the plan, and can undo a run.

You write the file. The user runs it. Two rules follow, and they are not negotiable:

1. **Always write `status: draft`.** A draft is saved and does nothing. A file with no
   `status:` line is active, so leaving the line out arms the workflow. The user reads
   your draft and activates it in the app.
2. **Never run a workflow yourself and never edit the run records** in
   `.zennotes/workflows/.runs`.

## The file

One file per workflow, at `.zennotes/workflows/<id>.md`. The file name is the
workflow's id: lower case, words joined by hyphens.

<!-- check:workflow -->
```markdown
---
name: Archive finished projects
description: Move project notes marked done into the archive
status: draft
trigger: manual
---

# Every note tagged #project whose status is done, oldest first.
projects = tag #project
finished = projects | where status = done | sort updated asc

finished | archive
```

Frontmatter:

| Key | Value |
| --- | --- |
| `name` | The name shown in the app |
| `description` | One line saying what it does for the user |
| `status` | `draft`. Always, when you are the author |
| `trigger` | `manual` or `on <event>`. Below |
| `key` | Optional key binding, such as `<leader>wr` |

## The body

Each line is one pipeline: steps joined by `|`.

- A pipeline starts with a **source** (`tag #book`, `folder inbox`, `all`) or with the
  **name** of an earlier pipeline.
- `name = pipeline` gives the result a name. Two lines that start from the same name
  split the set in two; that is how a workflow branches.
- A line starting with `#` is a comment. Open every workflow with one that says in plain
  words what it does: it stays with the file and is what the user reads first.
- Values with spaces go in quotes: `write-section "inbox/Reading Log.md" "Finished"`.
- Lists of tags are separated by commas: `tagged #book, #paper`.
- `{{title}}`, `{{date}}`, `{{count}}` and any frontmatter key in double braces are
  filled in for each note: `rename {{date}}-{{title}}`.

`references/steps.md` lists every step with its parameters and an example. Use only
steps that are listed there, spelled as listed: an unknown step is an error, and a line
with an error does nothing at all.

## Triggers

| `trigger:` | Runs |
| --- | --- |
| `manual` | When the user runs it. Use this unless they asked for something else |
| `on <event>` | By itself, when the user makes that change to a note in the app |
| `on <event> where <condition>` | The same, only for a note matching the condition, written like a `where` step: `on note-saved where folder = inbox` |

The events are:

<!-- generated:workflow-events -->
`note-created`, `note-saved`, `note-moved`, `tag-added`
<!-- /generated:workflow-events -->

An event workflow is different from a manual one in two ways that matter:

- **It runs with no confirmation.** The user sees a receipt with Undo afterwards, not a
  plan beforehand. Say so when you hand one over.
- **It sees only the note that changed.** Every source (`all`, `folder`, `tag`,
  `search`, `current`) resolves over that one note, so `all | contains "type: topic" |
  move Topics` means "file this note under Topics when it says so".

A `schedule` trigger is accepted by the file format and does not run yet. Do not write
one: offer a manual workflow the user runs when they want it.

## Writing a good one

- Start from a recipe in `references/recipes.md` when one is close. They are the app's
  own starter workflows and each one runs as written.
- Narrow before you change. Put the filters first and the step that changes notes last,
  and cap a first run with `limit` so the user can check a small batch.
- A run that changed notes can be undone as a whole from the app. The steps marked
  "cannot be undone" in `references/steps.md` have effects outside the vault, such as a
  notification, that Undo cannot take back.
- "Not touched in a week" is the whole set minus the recent part, because `since 7d`
  keeps the notes that were touched: `resting = inbox | subtract recent`.
- Folder names: `folder inbox` means the inbox wherever the vault keeps it. For any other
  folder write its path as it is in the vault.

## After writing

Tell the user the file's name, what it will change, and that it is a draft: they open
Workflows in ZenNotes, read the plan, and activate it. Workflows are off until the user
turns them on under Settings, Workflows, so mention that if they cannot find the view.
Nothing in `zn` runs a workflow.
