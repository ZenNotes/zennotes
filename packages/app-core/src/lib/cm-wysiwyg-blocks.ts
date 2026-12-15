/**
 * WYSIWYG block rendering that the base live-preview plugin doesn't cover:
 * Obsidian-style blockquote bars, unordered-list bullets, and horizontal
 * rules. Like the rest of live preview, the raw source is revealed on the
 * line the cursor is on; everything else renders.
 *
 * WYSIWYG-only: registered via `wysiwygExtensions()`; never loads in Split.
 */
import { foldEffect, syntaxTree, unfoldEffect } from '@codemirror/language'
import { RangeSetBuilder } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType
} from '@codemirror/view'
import { revealedSelectionRanges, sourceRevealChanged } from './cm-source-reveal'
import { calloutGroupFor } from './callout-types'
import { CALLOUT_HEAD_RE, CalloutFoldChevron } from './cm-callout-fold'
import { foldedExactly } from './cm-list-fold'

const quoteLine = Decoration.line({ class: 'cm-wq-quote' })
const quoteInListBody = Decoration.mark({ class: 'cm-wq-quote-body' })

/** A round bullet that replaces a `-` / `*` / `+` list marker. */
class BulletWidget extends WidgetType {
  eq(): boolean {
    return true
  }
  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = 'cm-wq-bullet'
    span.textContent = '•'
    return span
  }
  ignoreEvent(): boolean {
    return true
  }
}

/** Preserve the bullet's advance when the task folds. Vertical movement
 * hit-tests this row before it reveals the source under the new caret. */
class TaskBulletWidget extends WidgetType {
  constructor(private readonly marker: string) {
    super()
  }

  eq(other: TaskBulletWidget): boolean {
    return this.marker === other.marker
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.dataset.taskSource = this.marker
    span.setAttribute('aria-hidden', 'true')
    return span
  }
}

/** A horizontal rule rendered in place of `---` / `***` / `___`. */
class HrWidget extends WidgetType {
  eq(): boolean {
    return true
  }
  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = 'cm-wq-hr'
    return span
  }
  ignoreEvent(): boolean {
    return true
  }
}

const bullet = Decoration.replace({ widget: new BulletWidget() })
const hrRule = Decoration.replace({ widget: new HrWidget() })
/** Hide a fence line's ``` ```lang ``` / ``` ``` ``` text (inline, keeps the
 *  line + its card styling) when the cursor is outside the code block. */
const hideInline = Decoration.replace({})

/** Collapse callout type aliases onto one color group, mirroring the Preview
 *  renderer (markdown.ts) via the shared `callout-types` table. */
const calloutGroup = calloutGroupFor

/** Default title for a callout with no custom title: the capitalized type. */
function calloutTitle(type: string): string {
  return type.charAt(0).toUpperCase() + type.slice(1).toLowerCase()
}

/** Styled label shown in place of a `[!type]` token when the callout has no
 *  custom title (e.g. renders "Note"). */
class CalloutTitleWidget extends WidgetType {
  constructor(
    private readonly label: string,
    private readonly group: string
  ) {
    super()
  }
  eq(other: CalloutTitleWidget): boolean {
    return other.label === this.label && other.group === this.group
  }
  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = `cm-callout-title cm-callout-${this.group}`
    span.textContent = this.label
    return span
  }
  ignoreEvent(): boolean {
    return true
  }
}

function activeLineSet(view: EditorView): Set<number> {
  const lines = new Set<number>()
  for (const r of revealedSelectionRanges(view.state)) {
    const from = view.state.doc.lineAt(r.from).number
    const to = view.state.doc.lineAt(r.to).number
    for (let l = from; l <= to; l++) lines.add(l)
  }
  return lines
}

type Pending = { from: number; to: number; deco: Decoration; line: boolean }

function buildDecorations(view: EditorView): DecorationSet {
  const { state } = view
  const active = activeLineSet(view)
  const pending: Pending[] = []
  const quotedLines = new Set<number>()
  // The leading frontmatter is not part of the markdown tree (note grammar,
  // cm-markdown-language.ts), so its fences never show up as HorizontalRule
  // here; the properties widget owns those lines.

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        if (node.name === 'Blockquote') {
          const first = state.doc.lineAt(node.from).number
          // A fold splits the viewport into ranges and the tree walk meets a
          // quote once per range: its line classes are guarded by
          // `quotedLines`, and its title decorations must not come twice.
          if (quotedLines.has(first)) return
          const last = state.doc.lineAt(Math.max(node.from, node.to - 1)).number
          const firstLine = state.doc.line(first)
          const callout = firstLine.text.match(CALLOUT_HEAD_RE)
          if (callout) {
            // Obsidian-style callout: a colored card with a typed title. Tag
            // each line for the box (head/foot round the top/bottom). A folded
            // callout is its title line alone, so that line closes the box.
            const group = calloutGroup(callout[2])
            const marker = callout[3] ?? ''
            const range = node.to > firstLine.to ? { from: firstLine.to, to: node.to } : null
            const folded = range !== null && foldedExactly(state, range) !== null
            for (let n = first; n <= last; n++) {
              if (quotedLines.has(n)) continue
              quotedLines.add(n)
              const ln = state.doc.line(n)
              let cls = `cm-callout cm-callout-${group}`
              if (n === first) cls += ' cm-callout-head'
              if (n === last || (n === first && folded)) cls += ' cm-callout-foot'
              pending.push({
                from: ln.from,
                to: ln.from,
                deco: Decoration.line({ class: cls }),
                line: true
              })
            }
            // Header: render the title. Off the line, hide the `[!type]` token
            // and its fold marker; the custom title stays (styled), or we show
            // the type name. A foldable callout (#853) gets its chevron after
            // the title.
            if (!active.has(first)) {
              const bStart = firstLine.from + callout[1].length
              const bEnd = bStart + `[!${callout[2]}]${marker}`.length
              if (marker && range) {
                pending.push({
                  from: firstLine.to,
                  to: firstLine.to,
                  deco: Decoration.widget({ widget: new CalloutFoldChevron(folded), side: -1 }),
                  line: false
                })
              }
              if (callout[4].trim()) {
                let to = bEnd
                if (state.doc.sliceString(to, to + 1) === ' ') to += 1
                pending.push({ from: bStart, to, deco: hideInline, line: false })
              } else {
                pending.push({
                  from: bStart,
                  to: bEnd,
                  deco: Decoration.replace({
                    widget: new CalloutTitleWidget(calloutTitle(callout[2]), group)
                  }),
                  line: false
                })
              }
            }
            return
          }
          // Plain blockquote: a left bar on every line it spans. A quote inside
          // a list item (`- > text`) has its bar after the bullet, where Preview
          // draws it: on the line's edge it read as a list inside a quote.
          const insideListItem = node.node.parent?.name === 'ListItem'
          for (let n = first; n <= last; n++) {
            if (quotedLines.has(n)) continue
            quotedLines.add(n)
            const line = state.doc.line(n)
            const column = insideListItem ? line.text.indexOf('>') : -1
            if (column < 0) {
              pending.push({ from: line.from, to: line.from, deco: quoteLine, line: true })
              continue
            }
            pending.push({
              from: line.from,
              to: line.from,
              deco: Decoration.line({
                class: 'cm-wq-quote-in-list',
                attributes: { style: `--z-quote-column: ${column}ch` }
              }),
              line: true
            })
            pending.push({ from: line.from + column, to: line.to, deco: quoteInListBody, line: false })
          }
          return
        }
        if (node.name === 'HorizontalRule') {
          const lineNo = state.doc.lineAt(node.from).number
          if (active.has(lineNo)) return // reveal `---` source on the active line
          pending.push({ from: node.from, to: node.to, deco: hrRule, line: false })
          return
        }
        if (node.name === 'FencedCode') {
          // Hide the ``` fence lines when the cursor is outside the block, so
          // it reads as a clean card (the language flair still shows the lang).
          // Clicking into the block reveals the fences for editing.
          const firstLine = state.doc.lineAt(node.from)
          const lastLine = state.doc.lineAt(Math.max(node.from, node.to - 1))
          let blockActive = false
          for (let n = firstLine.number; n <= lastLine.number; n++) {
            if (active.has(n)) {
              blockActive = true
              break
            }
          }
          if (!blockActive) {
            if (firstLine.to > firstLine.from) {
              pending.push({ from: firstLine.from, to: firstLine.to, deco: hideInline, line: false })
            }
            // Only hide the last line if it's actually a closing fence — an
            // unclosed block at EOF ends on a content line we must keep. In a
            // quote or callout the fence carries the `>` markers too.
            const closesWithFence = /^\s*(?:>\s?)*(?:`{3,}|~{3,})\s*$/.test(lastLine.text)
            if (
              closesWithFence &&
              lastLine.number !== firstLine.number &&
              lastLine.to > lastLine.from
            ) {
              pending.push({ from: lastLine.from, to: lastLine.to, deco: hideInline, line: false })
            }
          }
          return false // don't descend into the code content
        }
        if (node.name === 'ListMark') {
          const lineNo = state.doc.lineAt(node.from).number
          if (active.has(lineNo)) return
          const text = state.doc.sliceString(node.from, node.to)
          // Only unordered bullets become a •; ordered markers (`1.`) stay.
          if (!/^[-*+]$/.test(text)) return
          // Task-list items render a marker (checkbox for `[ ]`/`[x]`, an arrow
          // for `[>]` forwarded, a ✕ for `[-]` cancelled, a half-filled box for
          // `[/]` in progress — all from the live-preview plugin) in place of
          // the list marker, so HIDE the `-`/`*`/`+` (and its trailing space)
          // rather than bulleting it — the line reads "☐ task" like Obsidian,
          // not "- ☐ task" or "• ☐ task". (#450, #512)
          const afterMark = state.doc.sliceString(node.to, state.doc.lineAt(node.from).to)
          if (/^\s*\[[ xX>/-]\]/.test(afterMark)) {
            let to = node.to
            if (state.doc.sliceString(to, to + 1) === ' ') to += 1
            const marker = state.doc.sliceString(node.from, to)
            pending.push({
              from: node.from,
              to,
              deco: Decoration.replace({ widget: new TaskBulletWidget(marker) }),
              line: false
            })
            return
          }
          pending.push({ from: node.from, to: node.to, deco: bullet, line: false })
        }
      }
    })
  }

  // RangeSetBuilder needs ascending order; line decorations sort before
  // content decorations at the same position.
  pending.sort((a, b) => a.from - b.from || (a.line === b.line ? 0 : a.line ? -1 : 1))
  const builder = new RangeSetBuilder<Decoration>()
  for (const p of pending) builder.add(p.from, p.to, p.deco)
  return builder.finish()
}

export const wysiwygBlocksPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = buildDecorations(view)
    }
    update(update: ViewUpdate): void {
      if (
        update.docChanged ||
        update.selectionSet ||
        sourceRevealChanged(update) ||
        update.viewportChanged ||
        // A parse cut short by its time budget finishes in a later update that
        // changes nothing else; without this the cards and hidden fences stay
        // as the partial tree drew them until the next edit or cursor move.
        syntaxTree(update.startState) !== syntaxTree(update.state) ||
        update.transactions.some((tr) =>
          tr.effects.some((e) => e.is(foldEffect) || e.is(unfoldEffect))
        )
      ) {
        this.decorations = buildDecorations(update.view)
      }
    }
  },
  { decorations: (p) => p.decorations }
)
