# Workflow steps

Every step a workflow can use, from the app's own step registry. A step is written as
its name followed by its parameters, separated by spaces. `<name: type>` is required and
`[name: type]` is optional; `= value` shows the value an optional parameter takes when
it is left out. A step marked "confirmed before it runs" makes a manual run show its
plan and wait for the user's yes.

## Parameter types

<!-- generated:workflow-param-types -->
| Type | Written as |
| --- | --- |
| `number` | A whole number |
| `tag` | One tag, with or without `#` |
| `tags` | One tag or a comma-separated list: `#book, #paper` |
| `path` | A vault-relative note path, in quotes when it has spaces: `"inbox/Reading Log.md"` |
| `folder` | A vault-relative folder. The names `inbox`, `quick`, `archive` and `trash` mean those folders wherever the vault keeps them |
| `field` | A frontmatter key, or one of the built-ins `title`, `path`, `folder`, `created`, `updated` |
| `compare-op` | `=` `!=` `>` `>=` `<` `<=` `contains` `matches` |
| `direction` | `asc` or `desc` |
| `duration` | A whole number and a unit, `h`, `d`, `w` or `m`: `12h`, `7d`, `2w` |
| `glob` | A path pattern, where `*` stays inside one folder and `**` crosses them: `inbox/**/*.md` |
| `heading` | The text of a heading in the target note, in quotes when it has spaces |
| `template` | A template, by its file name without `.md` |
| `wire` | A name an earlier line gave a pipeline |
| `workflow` | The id of another workflow: its filename without `.md` |
| `render-style` | `table` `list` `count` `links` |
| `rest` | Everything to the end of the step |
<!-- /generated:workflow-param-types -->

## Steps

<!-- generated:workflow-steps -->
### Sources: open a pipeline

- `all`
  Starts a pipeline with every note in the vault, except the Trash and the Archive. Reach those explicitly with `folder trash` or `folder archive`.
  Example: `notes = all`
- `folder <folder: folder>`
  Starts a pipeline with the notes in a folder, subfolders included. The four system names (inbox, quick, archive, trash) mean those folders wherever the vault keeps them: on a vault whose notes live at the root, `folder inbox` is the vault root.
  Example: `inbox = folder inbox`
- `tag <tag: tags>`
  Starts a pipeline with the notes carrying a tag, or any tag of a comma-separated list. Trashed and archived notes stay out, like `all`.
  Example: `books = tag #book`
- `search <query: rest>`
  Starts a pipeline with the notes whose title or body contains the text. Reads the whole vault, so it is the slowest way to open one.
  Example: `hits = search reading list`
- `current`
  Starts a pipeline with the note you have open, and with nothing at all when none is.
  Example: `here = current`
- `selection`
  Starts a pipeline with the notes you have selected in the list, in the order they are shown.
  Example: `picked = selection`

### Filters: keep some notes

- `where <field: field> <op: compare-op> <value: rest>`
  Keeps only the notes whose field compares true. Reads frontmatter, plus title, path, folder, created and updated.
  Example: `where rating >= 4`
- `tagged <tag: tags>`
  Keeps only the notes carrying a tag, or any tag of a comma-separated list. Tags nest, so #project also keeps #project/compiler.
  Example: `tagged #book, #article`
- `not-tagged <tag: tags>`
  Drops the notes carrying a tag, or any tag of a comma-separated list, and keeps the rest. Nested tags count as carrying it.
  Example: `not-tagged #someday, #reference`
- `no-tags`
  Keeps only the notes that carry no tag at all, in the frontmatter or the text.
  Example: `no-tags`
- `in <folder: folder>`
  Keeps only the notes that live inside a folder, subfolders included. The four system names mean the system folders wherever the vault keeps them, as with `folder`.
  Example: `in inbox/projects`
- `matching <glob: glob>`
  Keeps only the notes whose path matches a pattern, where * stays inside one folder and ** crosses them.
  Example: `matching inbox/**/*.md`
- `contains <text: rest>`
  Keeps only the notes whose text contains what you wrote, ignoring case. Reads every note on the wire, so narrow the set first.
  Example: `contains TODO`
- `since <duration: duration>`
  Keeps only the notes updated within the last stretch of time.
  Example: `since 7d`

### Order

- `sort <field: field> [direction: direction = asc]`
  Reorders the notes by a field. Ascending unless you say desc.
  Example: `sort finished desc`
- `limit <count: number>`
  Keeps the first few notes and drops the rest, so sort before it or which few you get is arbitrary.
  Example: `limit 25`
- `dedupe`
  Drops any note that already appeared earlier on the wire, keeping the first of each.
  Example: `dedupe`

### Shape: combine and cut the set

- `union <wire: wire>`
  Adds the notes another wire carries, skipping the ones already here. The wire has to be named on an earlier line.
  Example: `union areas`
- `subtract <wire: wire>`
  Drops every note another wire also carries, which is how you say "all of these except those".
  Example: `subtract recent`

### Edits: change the notes in the set

- `set <field: field> <value: rest>` (confirmed before it runs)
  Writes a frontmatter field on every note, replacing whatever it held. {{date}} and any other field expand per note.
  Example: `set status done`
- `add-tag <tag: tag>` (confirmed before it runs)
  Adds a tag to every note that does not already carry it, so running the workflow twice adds nothing the second time.
  Example: `add-tag #triage`
- `remove-tag <tag: tag>` (confirmed before it runs)
  Deletes a tag from the text of every note that carries it. A tag listed in the frontmatter is left alone.
  Example: `remove-tag #todo`
- `move <folder: folder>` (confirmed before it runs)
  Moves every note into a folder, keeping its filename. This moves the file on disk, and the folder is created if it is missing.
  Example: `move archive/2026`
- `rename <pattern: rest>` (confirmed before it runs)
  Gives every note a new filename in the folder it already sits in, keeping its extension. {{date}} and any field expand per note.
  Example: `rename {{date}}-{{title}}`
- `append <text: rest>` (confirmed before it runs)
  Adds a line to the end of every note, one blank line clear of what is there. It appends again on every run, so it stacks up.
  Example: `append Reviewed {{date}}`
- `prepend <text: rest>` (confirmed before it runs)
  Adds a line at the top of every note, below its frontmatter rather than above it. It prepends again on every run.
  Example: `prepend > Reviewed {{date}}`
- `apply-template <template: template>` (confirmed before it runs)
  Puts a template at the top of every note, below its frontmatter, without removing anything already written there.
  Example: `apply-template book-review`
- `archive` (confirmed before it runs)
  Moves every note into the archive folder. The file is kept, its path is not, and Undo puts it back.
  Example: `archive`
- `trash` (confirmed before it runs)
  Moves every note into the trash folder. Nothing is erased, but the notes leave the vault you browse.
  Example: `trash`

### Render: turn the set into text

- `render <style: render-style> [columns: rest]`
  Turns the notes into text for the sink that follows it. Does not change the notes themselves.
  Example: `render table title, rating`

### Outputs: put the result somewhere

- `write <path: path>` (confirmed before it runs, ends the pipeline)
  Replaces the whole of one note with the rendered text, so point it at a note this workflow owns rather than one you write in.
  Example: `write "inbox/Reading Log.md"`
- `write-section <path: path> <heading: heading>` (confirmed before it runs, ends the pipeline)
  Replaces what sits under one heading and leaves the rest of the note alone, adding the heading at the end when it is not there yet.
  Example: `write-section "inbox/Reading Log.md" "Finished"`
- `create-each <pattern: rest>` (confirmed before it runs, ends the pipeline)
  Creates one empty note per note on the wire, at a path you spell out with {{title}} and the like. It does not copy any rendered text in.
  Example: `create-each "inbox/{{title}} - notes.md"`
- `notify <message: rest>` (confirmed before it runs, cannot be undone, ends the pipeline)
  Shows a notification, with {{count}} standing for how many notes reached it. Once it has been shown there is nothing to undo.
  Example: `notify {{count}} notes are waiting in the inbox`
- `clipboard` (confirmed before it runs, cannot be undone, ends the pipeline)
  Puts the rendered text on the clipboard, over whatever was there. Undo cannot bring the old clipboard back.
  Example: `clipboard`

### Compose

- `call <workflow: workflow>` (confirmed before it runs)
  Runs another workflow as part of this one and folds its changes into the same run. It starts from its own sources, not from this wire.
  Example: `call archive-done`
<!-- /generated:workflow-steps -->
