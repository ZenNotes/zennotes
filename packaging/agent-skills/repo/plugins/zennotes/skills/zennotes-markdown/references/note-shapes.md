# Note shapes and formatting rules

This is what ZenNotes tells an assistant connected through its MCP server, so a note
written from this skill and a note written over MCP come out the same. Where it names a
folder such as `quick/`, it means that system folder: find where the vault keeps it the
way zennotes-vault says.

## Pick the shape from the subject

<!-- generated:archetypes -->
Match by the subject, not by keywords in the prompt.

- **Course / lesson** (e.g. "teach me linear algebra", "explain
  transformers"). Academic voice. Shape: `# Title` → "what &
  why" opener → intuition (with a figure) → formal
  definition in KaTeX → 1–3 worked examples →
  exercises as `- [ ]` checkboxes with `> [!tip] Solution`
  callouts → `## Related` → one-line mental model. Figures
  mandatory for anything geometric / spatial.
- **Reference / cheat sheet** (e.g. "vim motions", "git commands
  cheat sheet"). Terse, scannable. Shape: tables or tight bullet
  blocks grouped by category. No prose paragraphs. No exercises.
  Sparse figures.
- **How-to / recipe / procedure** (e.g. "recipe for pesto", "how to
  deploy with Docker"). Imperative voice. Shape: one-line summary
  → **Ingredients / inputs / prerequisites** → **Steps**
  as numbered list with bold action verbs → **Notes / tips /
  variations** → **Related**. Include timing / yield / serving
  where it applies. Use a Mermaid flowchart only if the branching
  actually matters.
- **Project / plan** (e.g. "launch plan", "Q3 roadmap"). Shape:
  **Goal** → **Scope / non-goals** → **Milestones** with
  dates → **Tasks** as `- [ ]` checkboxes with
  `due:YYYY-MM-DD` and `!priority` tokens → **Risks /
  open questions** → **Related**. Dates are ISO.
- **Meeting / call note** (e.g. "meeting with design"). Shape:
  frontmatter-free header with date and attendees → **Context**
  (1 line) → **Decisions** → **Action items** as
  `- [ ]` with an `@` owner token and a `due:` if known →
  **Open questions** → **Related**.
- **Journal / daily log** (e.g. "today", "morning pages"). First-
  person, loose. Shape: `# YYYY-MM-DD` → short prose. No
  forced sections. Put in `quick/`.
- **Essay / opinion / review** (e.g. "write an essay on X", "book
  review"). Prose-first. Shape: hook → thesis → argument
  paragraphs → counterpoint → conclusion →
  `## Related`. Figures only where a picture is worth a paragraph.
- **List / roundup** (e.g. "best ergonomic keyboards", "books to
  read"). Shape: one-line framing → ranked or grouped list
  with a 2–4 line take per item → **Related**.
- **Glossary / definition** (e.g. "what is idempotence"). Shape:
  1-sentence definition → 1-paragraph intuition with an example
  → optional figure → **Related**. Stays short.

When in doubt, ask yourself: "is the reader trying to learn, do,
decide, remember, or record?" That answers the archetype.
<!-- /generated:archetypes -->

## Formatting rules

<!-- generated:formatting-rules -->
**Math → KaTeX.** Every mathematical symbol goes inside `$…$`
or `$$…$$`. Not `R^n`, not `x_1`, not `|v|`, not `A^T`, not
`<u,v>`. Column vectors and matrices use
`\begin{bmatrix}…\end{bmatrix}`.

**Diagrams → native renderers. ASCII art is banned.** A drawing
made of `/ \ | - + * ^ . o > < → ← ↑ ↓ •` or
box-drawing characters, fenced or not, is a bug. If you
catch yourself about to make one, delete it and emit a ```tikz (or
```function-plot / ```jsxgraph / ```mermaid / ```d2) block instead.
Triggers that mean "use TikZ, not ASCII": axes, origin, point at,
arrow from…to, head to tail, parallelogram, rotation, projection,
span, plane, angle, triangle, unit circle, subspace, tangent, normal,
perpendicular, before/after, tree, graph, stack, heap, ring, lattice.

Pick the renderer by intent:
- ```tikz: vectors, geometric figures, commutative diagrams,
  math pictures. Default for anything you'd draw in LaTeX.
- ```function-plot: Cartesian plots, parametric curves, 2D
  vectors over axes.
- ```jsxgraph: interactive / draggable constructions.
- ```mermaid: flow, sequence, class, state, ER, mindmap,
  Gantt. NOT for coordinate geometry. Labels are plain text plus
  `<br>` breaks: no other HTML and no `$$` math inside a label
  (put the formula in a KaTeX block next to the diagram).
- ```d2: architecture, infrastructure and system diagrams, nested
  containers, data models (`shape: sql_table`) and sequence
  diagrams. Labels may be Markdown (`|md …|`). Icons, images and
  links are not drawn: a diagram never fetches anything.

Fence body rules:
- `tikz`: emit the TikZ content itself, usually a bare
  `\begin{tikzpicture} … \end{tikzpicture}` block. If you need
  extra libraries or packages, add `\usetikzlibrary{…}` /
  `\usepackage{…}` above it. Never emit `\documentclass`.
- `jsxgraph` and `function-plot`: the fence body must be valid
  JSON. No raw JavaScript, no prose around the object.

**Wikilinks → aggressive.** First mention of a concept, person,
project, or term that has (or deserves) its own note becomes a
`[[wikilink]]`, not bold, not italics. Before writing, run
list_notes / search_by_title. After writing, rescan for wikilink
candidates. Non-trivial notes end with a `## Related` section of
2–6 wikilinks. Notes with zero inbound + zero outbound links are
a smell.

**Tags → scarce.** 0–2 per note, at the bottom, lowercase-
kebab-case. Only add a tag if it pulls a real slice (`#book`,
`#recipe`, `#la/eigen`). Drop redundant tags (`#linear-algebra`
when the folder is `Linear Algebra/`), synonyms, and feeling tags
(`#important`, `#hard`). When unsure, omit.

**Tasks**: GitHub-flavored `- [ ]` with optional
`due:YYYY-MM-DD`, `!high` / `!med` / `!low`, `@waiting`, and
`#tag`.

**Callouts**: `> [!note]`, `> [!tip]`, `> [!warning]`. A `-` right after the
type (`> [!example]- Screenshots`) makes the callout start collapsed, a `+`
starts it expanded; use `-` for long blocks a reader opens on demand.
<!-- /generated:formatting-rules -->

## Check before every write

<!-- generated:self-check -->
Scan the markdown before sending it. Fix, don’t ship:
1. Any line made of `/ \ | - + * ^ → ← ↑ ↓ •`
   arranged as a picture → convert to ```tikz.
2. Any math symbol outside `$…$` → wrap it.
3. Wrong archetype for the subject → restructure.
4. First mention of a concept with (or deserving) a note →
   convert to `[[wikilink]]`.
5. More than 2 tags, or tags implied by the folder → drop them.
6. Inconsistent section names across a multi-note set → align.
<!-- /generated:self-check -->
