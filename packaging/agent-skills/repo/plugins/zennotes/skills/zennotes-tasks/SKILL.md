---
name: zennotes-tasks
description: Write, read and update tasks in a ZenNotes vault, including checkbox states, due dates, priorities, planned days, waiting, custom fields such as status, repeating tasks and reminders, and whole-note task files. Use when adding or changing a to-do, checklist, action item, deadline, recurring chore or reminder in ZenNotes, when asked what is due or overdue, when moving work between Kanban columns, or when checking a task off.
---

# ZenNotes tasks

A task is a Markdown checkbox line in any note. Everything about it is written on that
line as short tokens, so the line is the whole record: no hidden database, nothing to
keep in step. ZenNotes reads the same lines in its Tasks list, Kanban board, calendar
and home screen.

## The line

<!-- check:tasks -->
```markdown
- [ ] Send the report due:2026-12-04 !high #work
- [x] Book the venue
- [/] Draft the agenda @status:review
- [-] Print handouts
- [>] Call the caterer
1. [ ] Numbered lists work too
```

| Box | State |
| --- | --- |
| `[ ]` | Open |
| `[x]` | Done |
| `[/]` | In progress: started, still open |
| `[-]` | Cancelled: dropped on purpose |
| `[>]` | Forwarded to another note, usually a later daily note |

A checkbox inside a code fence is not a task. An indented checkbox under a task is its
subtask.

## Tokens

Write tokens after the task's words, separated by spaces, in any order.

| Token | Meaning |
| --- | --- |
| `due:YYYY-MM-DD` | The deadline. Lateness and reminders count from it |
| `@scheduled:YYYY-MM-DD` | The planned day: when the work will be done, apart from when it is due |
| `!high`, `!med`, `!low` | Priority |
| `@waiting` | Blocked on someone or something else |
| `@key:value` | A field of your own, such as `@status:review` or `@owner:ana`. The value is one word of letters, digits, `/`, `_` and `-` |
| `@repeat:rule` | The task repeats. Rules below |
| `@remind:when` | A reminder, relative to the due date. Forms below |
| `#tag` | A tag on the task |

<!-- check:tasks -->
```markdown
- [ ] Send the report due:2026-12-04 @scheduled:2026-12-02 !high
- [ ] Review the contract @waiting @owner:legal #client
- [ ] Water the plants @repeat:weekly due:2026-12-06
- [ ] Renew the passport due:2027-03-01 @remind:2d-6pm
```

Rules that are easy to get wrong:

- Dates are always `YYYY-MM-DD`. Turn "Friday" or "next week" into a date yourself.
- Use the canonical priority words. `!h`, `!m`, `!medium` and `!l` are read, but the app
  writes `!high`, `!med`, `!low`.
- A field value has no spaces: `@status:in-progress`, not `@status:in progress`.
- `@status:` is the field the Kanban board groups by unless the user chose another.
- A line that ends in a block id (`^some-id`) must keep it last. Put new tokens before it.
- A reminder needs a due date. Without one it does nothing.

### Repeat rules

<!-- generated:task-repeat-rules -->
| Token | Repeats |
| --- | --- |
| `@repeat:daily` | Daily |
| `@repeat:weekly` | Weekly |
| `@repeat:monthly` | Monthly |
| `@repeat:yearly` | Yearly |
| `@repeat:3d` | Every 3 days |
| `@repeat:2w` | Every 2 weeks |
| `@repeat:weekdays` | Weekdays |
| `@repeat:mon/thu` | Mon, Thu |
| `@repeat:after-3d` | 3 days after done |
| `@repeat:after-2w` | 2 weeks after done |
<!-- /generated:task-repeat-rules -->

A number and a unit (`d`, `w`, `m`, `y`) repeats on that interval from the due date.
`after-` in front counts from the day the task is finished instead. Weekdays are
`sun mon tue wed thu fri sat`, joined with `/`.

### Reminders

<!-- generated:task-remind-rules -->
| Token | Reminds |
| --- | --- |
| `@remind:9am` | On the due date, 09:00 |
| `@remind:930am` | On the due date, 09:30 |
| `@remind:1730` | On the due date, 17:30 |
| `@remind:17h30` | On the due date, 17:30 |
| `@remind:1d` | Day before, at the default time |
| `@remind:2d-6pm` | 2 days before, 18:00 |
<!-- /generated:task-remind-rules -->

A time never has a colon in it: write `930am` or `1730`, not `9:30`.

## Checking a task off

Changing `[ ]` to `[x]` by hand is right for an ordinary task. It is wrong for a
repeating one. Checking off a `@repeat:` task has to write the next occurrence above the
finished line, move its date on, reset its subtasks and strip the repeat from the
record. Let ZenNotes make that edit:

- `zn task list --json` gives each task an `id` (`path#index`), then `zn task toggle <id>`.
- With the ZenNotes MCP tools: `list_tasks`, then `toggle_task`, or `update_task` to
  change a due date, priority, state or text.

The index in an id counts the task's position in its note, so list the tasks again after
the note changes.

## Finding tasks

- `zn task list --json` lists open tasks across the vault. `--all` includes finished
  ones and `--tag <t>` narrows to a tag.
- Reading files directly, scan for checkbox lines outside code fences. A task with no
  `due:` may still have a date: one from the note's frontmatter, or the date of the daily
  note it sits in.

## Defaults for a whole note

Frontmatter gives every task in the note a default, which a token on the line overrides:

<!-- check:tasks -->
```markdown
---
due: 2026-12-04
priority: high
status: review
---

- [ ] Inherits the due date, the priority and the status
- [ ] Has its own date due:2026-12-11
```

`tasks:` in frontmatter turns checkboxes back into plain checklists:

| Value | Effect |
| --- | --- |
| `tasks: false` (or `off`) | Nothing in this note is a task. Use it for a packing list or a recipe |
| `tasks: note` | The note itself stays a task (see below) and its checkboxes are a plain checklist |

A vault can also exclude whole folders from Tasks in its settings. When the user says a
checklist keeps showing up in their tasks, `tasks: false` on that note is the fix.

## A note that is a task

A note tagged `task` in its frontmatter is one task, with its details in frontmatter and
the body free for notes. Its checkboxes are its subtasks.

<!-- check:task-file -->
```markdown
---
title: Plan the offsite
tags: [task]
status: in-progress
due: 2026-12-11
scheduled: 2026-12-08
priority: high
---

Venue shortlist and budget notes go here.

- [ ] Book the venue
- [ ] Send invitations
```

`status` decides the state: `done` (also `complete`, `completed`) is finished,
`cancelled` is dropped, `in-progress` (also `doing`, `started`, `wip`) is started,
`waiting` is blocked, and anything else, or no status, is open. `priority` is `high`,
`med` or `low`.

## Where tasks go

- An action item belongs in the note it came from: the meeting note, the project note.
- A loose to-do with nowhere to live goes in today's daily note when the vault has daily
  notes (see zennotes-vault for finding it), otherwise in a quick note.
- Do not collect copies of tasks into a second note. The Tasks views already gather
  every task in the vault.
