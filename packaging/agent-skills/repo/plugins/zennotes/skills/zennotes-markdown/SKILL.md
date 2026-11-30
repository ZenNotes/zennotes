---
name: zennotes-markdown
description: Write and edit notes in ZenNotes Markdown, with wikilinks, heading and block links, embeds and image sizes, callouts, tags, highlights, cover images, KaTeX math and diagram fences (TikZ, function-plot, JSXGraph, Mermaid, D2). Use when creating or changing a .md note in a ZenNotes vault, when asked for a note, course, recipe, plan, meeting note or diagram there, or when the user mentions wikilinks, backlinks, callouts, embeds, frontmatter or tags in ZenNotes.
---

# ZenNotes Markdown

Notes are standard Markdown (CommonMark and GitHub tables, strikethrough and task
lists) with the additions below. ZenNotes renders math and five kinds of diagram live,
so a figure is always a fence and never a drawing made of characters.

Before writing a new note, read `references/note-shapes.md`: it holds the shape each
kind of note takes, the formatting rules and a check to run before saving. Tasks have
their own skill, zennotes-tasks. Where things go in the vault is zennotes-vault.

## Links

| Write | Links to |
| --- | --- |
| `[[Note Title]]` | A note, by its title (the file name without `.md`) |
| `[[Note Title\|shown text]]` | The same note, displayed as the text after the bar |
| `[[Note Title#Heading]]` | A heading in that note |
| `[[Note Title^block-id]]` | One block in that note. `[[Note Title#^block-id]]` means the same |
| `[[#Heading]]`, `[[^block-id]]` | A heading or a block in this note |
| `[[Folder/Note Title]]` | A note by path, when two notes share a title |

In a table cell, write the bar of an alias as `\|`.

Link the first mention of anything that has, or deserves, its own note. A link to a
note that does not exist yet is fine: it shows as unresolved until the note is made.

### Block ids

A block gets an id from `^id` at the very end of its line: letters, digits and hyphens.

<!-- check:block-ids -->
```markdown
- The decision was to ship on Friday ^ship-decision
```

Nothing may follow the id on that line. When you add a token to a line that has one,
put the token before the `^id`.

## Embeds

| Write | Shows |
| --- | --- |
| `![[Note Title]]` | That note's content, inline |
| `![[diagram.png]]` | An image from the vault, found by name |
| `![[diagram.png\|600]]` | The image 600 pixels wide |
| `![[diagram.png\|600x400]]` | The image at that width and height |
| `![[diagram.png\|A caption\|600]]` | A caption and a width |
| `![A caption\|600](assets/diagram.png)` | The standard form, with a width |
| `![[paper.pdf]]`, `![[talk.mp4]]`, `![[sketch.excalidraw]]` | A PDF, media file or drawing, inline |

New attachment files go in `assets/` at the vault root.

## Tags

- Inline: `#tag`, after a space or at the start of a line. The first character is a
  letter; after it letters, digits, `_`, `-` and `/` are allowed. `#area/health` is a
  nested tag.
- In frontmatter: `tags: [book, fiction]`, or a list under `tags:`.
- A tag inside inline code or a code fence is not a tag.
- A tag on a list item, paragraph or heading also files that block under the tag, so put
  a tag on the line it describes.

Keep tags scarce: none, one or two per note.

## Callouts

A callout is a blockquote whose first line names its type:

<!-- check:callouts -->
```markdown
> [!warning] Check the backup first
> The migration rewrites every file.

> [!example]- Long output
> Starts collapsed. A `+` instead of `-` starts it expanded.
```

`references/callouts.md` lists every type.

## Highlights, math, code

- `==highlighted==` text.
- Inline math `$a^2 + b^2$`, display math on its own lines between `$$` and `$$`. Every
  mathematical symbol goes in math, never in plain text.
- Code in fences with a language. A `#` or `[[` inside code is plain text.

## Diagrams

Five fences render as figures: `tikz`, `function-plot`, `jsxgraph`, `mermaid` and `d2`.
`references/diagrams.md` says which to pick and gives a working scaffold for each. The
bodies of `function-plot` and `jsxgraph` are JSON and nothing else.

## Frontmatter

Optional, at the very top, between `---` lines: flat `key: value` pairs, with lists
written inline (`[a, b]`) or as indented `- item` lines. Keys the app reads:

| Key | Meaning |
| --- | --- |
| `tags` | The note's tags |
| `banner`, `banner_y` | The cover image and its vertical focal point, 0 (top) to 1 (bottom) |
| `banner_credit`, `banner_credit_url` | Who made the cover image |
| `due`, `priority`, `status`, `tasks`, `scheduled` | Task settings. See zennotes-tasks |

A cover is written as an embed so the image counts as used and follows a rename:

<!-- check:cover -->
```markdown
---
banner: "![[assets/lisbon.jpg]]"
banner_y: 0.35
---
```

A note that already uses `cover:` instead of `banner:` keeps that key.

When you edit a note, keep its frontmatter and every key you do not recognise exactly
as they are.

## Working with existing notes

- Read a note before changing it, and change the part that needs changing. Replace a
  whole note only when the user asked for a rewrite.
- Look for an existing note before creating one (`zn search-title`, `zn search`), and add
  to it instead of starting a second note on the same subject.
- Comments on a note are not in its Markdown. They live beside it and are read and
  written with `zn comment` or the MCP comment tools.
- The references name some ZenNotes MCP tools (`list_notes`, `search_by_title`,
  `create_note`, `append_to_note`). Use them when your session has them. Otherwise the
  matching `zn` commands do the same: `zn list`, `zn search-title`, `zn create`,
  `zn append`.
