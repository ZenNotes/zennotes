# Workflow recipes

The starter workflows that ship with ZenNotes, as complete files. Each one parses and
runs as written. Copy the nearest one, rename it, and change the tags, folders and
paths to the user's. Keep `status: draft`.

<!-- generated:workflow-recipes -->
### Reading log

Turns your #book notes into a rated table in one reading log note.. You rate books as you finish them but never see them together. This keeps one note up to date so you can look back over a year of reading without hunting through tags.

File: `.zennotes/workflows/reading-log.md`

```markdown
---
name: Reading log
description: Keep the reading log in sync
status: draft
trigger: manual
key: <leader>wr
---

# Every note tagged #book goes onto the `books` wire, which then splits in two:
# the ones you rated 4 or better and the ones you did not. The good ones become
# a table in your reading log and the rest pick up a #someday tag so they are
# easy to find later. Two statements reading `books` is what makes it a fork.
books   = tag #book
good    = books | where rating >= 4 | sort finished desc
someday = books | where rating < 4

good    | render table title, rating, finished | write-section "inbox/Reading Log.md" "Finished"
someday | add-tag #someday
```

### Inbox triage

Tags the inbox notes you have not touched in a week so you can deal with them.. Capturing is easy and filing is not, so the inbox grows quietly. This turns "my inbox is a mess" into a short list of 25 notes to work through.

File: `.zennotes/workflows/inbox-triage.md`

```markdown
---
name: Inbox triage
description: Tag the inbox notes that have gone quiet
status: draft
trigger: manual
key: <leader>wi
---

# `since 7d` keeps the notes that WERE touched in the last week, so the way to
# say "not touched in a week" is to take the whole inbox and subtract the recent
# part. What is left, minus anything already filed, gets a #triage tag: oldest
# first and capped at 25 so the first run is a batch you can actually finish.
inbox   = folder inbox
recent  = inbox | since 7d
resting = inbox | subtract recent
loose   = resting | not-tagged #project | not-tagged #triage
batch   = loose | sort created asc | limit 25

batch | add-tag #triage
```

### Weekly review

Lists everything you changed in the last seven days in your review note.. Sitting down to review the week usually starts with trying to remember what you did. This writes that list for you before you start.

File: `.zennotes/workflows/weekly-review.md`

```markdown
---
name: Weekly review
description: List what changed this week in your review note
status: draft
trigger: manual
key: <leader>ww
---

# Everything in the vault that changed in the last seven days, newest first,
# written as a bullet list under one heading. `write-section` replaces only that
# heading's section, so the rest of the review note stays yours to write.
touched = all | since 7d | sort updated desc

touched | render list | write-section "inbox/Weekly Review.md" "Touched this week"
```

### Open loops

Collects every note that still says TODO into one list.. Half-finished thoughts get left inside notes you never reopen. This gathers them in one place so nothing you meant to come back to goes missing.

File: `.zennotes/workflows/open-loops.md`

```markdown
---
name: Open loops
description: Gather every note that still says TODO
status: draft
trigger: manual
key: <leader>wo
---

# `contains` reads the text of each note rather than its metadata, so this one
# is slower than the rest and is worth running by hand rather than on a trigger.
# The 50 most recently changed matches are listed as links you can click through.
loose = all | contains TODO | sort updated desc | limit 50

loose | render links | write-section "inbox/Open Loops.md" "Notes with TODOs"
```

### Archive finished projects

Moves the project notes marked done into the archive.. Finished projects keep turning up in searches long after they stopped mattering. Archiving clears the noise, and the whole run can be undone if you change your mind.

File: `.zennotes/workflows/archive-done.md`

```markdown
---
name: Archive finished projects
description: Archive the project notes marked done
status: draft
trigger: manual
key: <leader>wa
---

# `where` reads frontmatter, so this matches notes whose file carries
# `status: done`. Archiving keeps the file and moves it out of the way, and
# ZenNotes records the inverse of every run so you can put them all back.
done = tag #project | where status = done

done | archive
```

### Unfiled notes

Finds the notes that none of your main tags have claimed.. Notes that belong to no project and no area are the ones that quietly disappear. This lists them in a vault health note so you can file them or let them go.

File: `.zennotes/workflows/unfiled-notes.md`

```markdown
---
name: Unfiled notes
description: Find the notes no top-level tag has claimed
status: draft
trigger: manual
key: <leader>wu
---

# `union` puts two wires together and `subtract` takes one away, so "everything
# except what is filed" is a two-step sum. This is as close to "notes nothing
# links to" as the engine gets today: it reasons about tags, not links. Change
# #project and #area to whichever tags you really file under.
projects = tag #project
areas    = tag #area
filed    = projects | union areas
unfiled  = all | subtract filed | sort updated desc | limit 50

unfiled | render list | write-section "inbox/Vault Health.md" "Unfiled"
```

### Tag cleanup

Replaces one tag with another everywhere in the vault.. Two spellings of the same tag split your notes into two piles that never meet. Change the two tag names here and one run merges them.

File: `.zennotes/workflows/tag-cleanup.md`

```markdown
---
name: Tag cleanup
description: Merge one tag into another across the vault
status: draft
trigger: manual
key: <leader>wc
---

# The new tag is added before the old one is removed and both steps run over the
# same wire, so no note is ever left untagged in between. Swap #todo and #task
# for the pair you want to merge.
strays = tag #todo

strays | add-tag #task | remove-tag #todo
```

### Meeting index

Keeps one note listing every meeting note, newest first.. Meeting notes are easy to write and hard to find again. One index note that is always current means you never scroll a tag list looking for a date.

File: `.zennotes/workflows/meeting-index.md`

```markdown
---
name: Meeting index
description: Keep one note listing every meeting
status: draft
trigger: manual
key: <leader>wm
---

# Meetings newest first, written as wikilinks so the index is clickable. Swap
# `render links` for `render table date, title` if you would rather read the
# dates in a column.
meetings = tag #meeting | sort date desc | limit 100

meetings | render links | write-section "inbox/Meetings.md" "All meetings"
```
<!-- /generated:workflow-recipes -->
