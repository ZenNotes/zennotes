/**
 * WYSIWYG rendering for Obsidian-style `[[wikilinks]]`: hide the `[[ ]]`
 * brackets (and the part of an aliased link that names the note: `target|` in
 * the default order, `|target` in the GitLab wiki order), show the label as a
 * clickable accent link, and navigate to the note on click. The raw `[[...]]`
 * source is revealed on whichever wikilink the cursor is in — matching how the
 * rest of live preview reveals the active token.
 *
 * Image/transclusion embeds (`![[...]]`) are left to the existing embed
 * handling and skipped here.
 *
 * WYSIWYG-only: registered via `wysiwygExtensions()`.
 */
import { syntaxTree } from '@codemirror/language'
import { RangeSetBuilder, StateEffect } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate
} from '@codemirror/view'
import { revealedSelectionRanges, sourceRevealChanged } from './cm-source-reveal'
import { useStore } from '../store'
import { isSameFileBlockLink, isSameFileHeadingLink, resolveWikilinkTarget } from './wikilinks'
import { orderWikilinkParts } from './wikilink-order'
import { openDatabaseFromWikilink, openWikilinkTarget } from './wikilink-navigation'
import { createNoteFromLinkNow, offerCreateNoteFromLink } from './create-note-from-link'
import { openWikilinkAttachment } from './open-wikilink-attachment'
import { listDatabaseLinkTargets } from './database-links'
import { wikilinkReaches } from './unresolved-links'
import { setHoveredLink } from './hovered-link'

// Same shape as the Preview pipeline (remarkWikilinks), which reads a table
// cell after GFM has unescaped it. This one reads the raw line, so it takes `\|`.
const WIKILINK_RE = /(!?)\[\[([^\]|]+?)(?:\\?\|([^\]]+))?\]\]/g
const hide = Decoration.replace({})
// Quiet edit markers for the revealed `[[ ]]` / `|` when the cursor is in the
// wikilink (overrides the orange link highlight so brackets read as markers).
const bracketMark = Decoration.mark({ class: 'cm-wikilink-bracket' })

/** Dispatched when vault state a link's fate depends on changes (a note was
 *  created, the asset list arrived), so the decorations recompute without
 *  waiting for the next edit or scroll. */
const refreshWikilinksEffect = StateEffect.define<null>()

/**
 * Whether a wikilink target reaches something (`wikilinkReaches`): a note, a
 * spot in this note, a `.base` database, or a file in the vault. Anything else
 * would create a note when followed, and is drawn as unresolved (#768).
 * Mirrors the reading view's `broken` decision in Preview.tsx, and is the same
 * call the Unresolved Links view makes for every link in the vault.
 *
 * Decorations rebuild on every selection change, and note resolution scans
 * the whole notes list, so answers are memoized until any input changes.
 */
interface ResolverCache {
  notes: unknown
  folders: unknown
  vaultSettings: unknown
  assetFiles: unknown
  selectedPath: string | null
  databases: ReturnType<typeof listDatabaseLinkTargets>
  memo: Map<string, boolean>
}
let resolverCache: ResolverCache | null = null

export function wikilinkResolves(target: string): boolean {
  const s = useStore.getState()
  // A surface that mounts the editor with a partial store (tests, the
  // standalone windows) has no vault lists to check against. A link there is
  // drawn live rather than crashing the plugin, which would disable every
  // wikilink decoration at once.
  const notes = Array.isArray(s.notes) ? s.notes : []
  const folders = Array.isArray(s.folders) ? s.folders : []
  const assetFiles = Array.isArray(s.assetFiles) ? s.assetFiles : []
  const selectedPath = s.selectedPath ?? null
  if (
    !resolverCache ||
    resolverCache.notes !== notes ||
    resolverCache.folders !== folders ||
    resolverCache.vaultSettings !== s.vaultSettings ||
    resolverCache.assetFiles !== assetFiles ||
    resolverCache.selectedPath !== selectedPath
  ) {
    let databases: ReturnType<typeof listDatabaseLinkTargets> = []
    try {
      databases = listDatabaseLinkTargets(folders, s.vaultSettings)
    } catch {
      databases = []
    }
    resolverCache = {
      notes,
      folders,
      vaultSettings: s.vaultSettings,
      assetFiles,
      selectedPath,
      databases,
      memo: new Map()
    }
  }
  const cached = resolverCache.memo.get(target)
  if (cached != null) return cached
  let resolves = true
  try {
    resolves = wikilinkReaches(target, selectedPath ?? '', {
      notes,
      databases: resolverCache.databases,
      assets: assetFiles
    })
  } catch {
    resolves = true
  }
  resolverCache.memo.set(target, resolves)
  return resolves
}

/**
 * True when `pos` sits inside a code span or code block — there `[[...]]` is
 * literal text, not a link, so it should render as code (matching the Preview
 * pipeline, whose remark transform never visits code nodes). (#248)
 */
export function isInsideCode(state: EditorView['state'], pos: number): boolean {
  let node = syntaxTree(state).resolveInner(pos, 1)
  while (node) {
    const n = node.name
    if (n === 'FencedCode' || n === 'CodeBlock' || n === 'InlineCode') return true
    if (!node.parent) break
    node = node.parent
  }
  return false
}

function selectionTouches(
  state: EditorView['state'],
  from: number,
  to: number
): boolean {
  for (const range of revealedSelectionRanges(state)) {
    if (range.empty) {
      if (range.from >= from && range.from <= to) return true
    } else if (Math.max(range.from, from) < Math.min(range.to, to)) {
      return true
    }
  }
  return false
}

function buildDecorations(view: EditorView): DecorationSet {
  const { state } = view
  const pending: Array<{ from: number; to: number; deco: Decoration }> = []
  const order = useStore.getState().wikilinkOrder

  for (const { from, to } of view.visibleRanges) {
    const firstLine = state.doc.lineAt(from).number
    const lastLine = state.doc.lineAt(Math.max(from, to - 1)).number
    for (let n = firstLine; n <= lastLine; n++) {
      const line = state.doc.line(n)
      if (!line.text.includes('[[')) continue
      WIKILINK_RE.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = WIKILINK_RE.exec(line.text)) !== null) {
        if (m[1] === '!') continue // embed — handled elsewhere
        const target = orderWikilinkParts(m[2], m[3], order).target.trim()
        if (!target) continue
        const matchStart = line.from + m.index
        const matchEnd = matchStart + m[0].length
        // `[[...]]` inside a code span/block is literal code — leave it raw. (#248)
        if (isInsideCode(state, matchStart + 2)) continue
        const hasAlias = m[3] != null
        // The pipe sits between the first part and the second: `|`, or `\|`
        // in a table.
        const pipeStart = matchStart + 2 + m[2].length
        const secondStart = hasAlias ? matchEnd - 2 - m[3].length : matchEnd - 2
        // The label is the second part in the default order, the first in the
        // GitLab wiki order (and the whole link when there is no alias).
        const labelFirst = hasAlias && order === 'alias-target'
        const labelStart = hasAlias && !labelFirst ? secondStart : matchStart + 2
        const labelEnd = labelFirst ? pipeStart : matchEnd - 2
        if (labelEnd <= labelStart) continue
        // Cursor inside this wikilink → reveal the raw `[[...]]`, but mute the
        // brackets / pipe so they read as quiet edit markers.
        if (selectionTouches(state, matchStart, matchEnd)) {
          pending.push({ from: matchStart, to: matchStart + 2, deco: bracketMark })
          if (hasAlias) {
            pending.push({ from: pipeStart, to: secondStart, deco: bracketMark })
          }
          pending.push({ from: matchEnd - 2, to: matchEnd, deco: bracketMark })
          continue
        }
        pending.push({ from: matchStart, to: labelStart, deco: hide })
        pending.push({
          from: labelStart,
          to: labelEnd,
          deco: Decoration.mark({
            class: wikilinkResolves(target) ? 'cm-wikilink' : 'cm-wikilink cm-wikilink-broken',
            attributes: { 'data-target': target }
          })
        })
        pending.push({ from: labelEnd, to: matchEnd, deco: hide })
      }
    }
  }

  pending.sort((a, b) => a.from - b.from || a.to - b.to)
  const builder = new RangeSetBuilder<Decoration>()
  for (const p of pending) builder.add(p.from, p.to, p.deco)
  return builder.finish()
}

const wikilinkRenderPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    unsubscribe: (() => void) | null = null
    constructor(view: EditorView) {
      this.decorations = buildDecorations(view)
      // A link's resolved/unresolved look depends on vault state that moves
      // under the editor: the notes list arriving after mount, a note created
      // from the link itself, the asset list. Recompute when any of it changes.
      this.unsubscribe = useStore.subscribe((state, prev) => {
        if (
          state.notes !== prev.notes ||
          state.assetFiles !== prev.assetFiles ||
          state.folders !== prev.folders ||
          state.vaultSettings !== prev.vaultSettings ||
          state.selectedPath !== prev.selectedPath ||
          state.wikilinkOrder !== prev.wikilinkOrder
        ) {
          view.dispatch({ effects: refreshWikilinksEffect.of(null) })
        }
      })
    }
    update(update: ViewUpdate): void {
      const refreshed = update.transactions.some((tr) =>
        tr.effects.some((effect) => effect.is(refreshWikilinksEffect))
      )
      if (
        refreshed ||
        update.docChanged ||
        update.selectionSet ||
        sourceRevealChanged(update) ||
        update.viewportChanged ||
        // A parse cut short by its time budget finishes in a later update
        // that changes nothing else.
        syntaxTree(update.startState) !== syntaxTree(update.state)
      ) {
        this.decorations = buildDecorations(update.view)
      }
    }
    destroy(): void {
      this.unsubscribe?.()
      this.unsubscribe = null
    }
  },
  { decorations: (p) => p.decorations }
)

/**
 * Open the note a wikilink points to, scrolling to its `#heading` when the
 * target carries one (`[[Doc#Heading]]`). (#196) A dead link asks before
 * creating the note, unless `createWithoutAsking` (a modifier click) says the
 * suggested path is fine as it is (#768).
 *
 * Hint mode follows an editor wikilink through here too (#894). The note name
 * has to resolve before any href reading: `followLinkTarget` tries a URL first
 * and would send `[[2024.01.15]]` to https://2024.01.15.
 */
export function openWikilink(
  target: string,
  options: { createWithoutAsking?: boolean } = {}
): void {
  const state = useStore.getState()
  const focusEditorSoon = (): void => {
    useStore.getState().setFocusedPanel('editor')
    requestAnimationFrame(() => useStore.getState().editorViewRef?.focus())
  }

  const resolved = resolveWikilinkTarget(state.notes, target)
  if (!resolved) {
    // `[[#heading]]` / `[[^block]]` (no note part) point within the note being
    // edited, so scroll there instead of hunting for a note by name. (#291, #601)
    if ((isSameFileHeadingLink(target) || isSameFileBlockLink(target)) && state.selectedPath) {
      void openWikilinkTarget(state.selectedPath, target).then(focusEditorSoon)
      return
    }
    // Not a note — maybe a `.base` database; otherwise offer to create the note
    // (with confirmation) so a link to a not-yet-existing note isn't a dead end.
    if (openDatabaseFromWikilink(target)) return
    // A file in the vault (an embedded image, a PDF) opens in its own tab. (#757)
    if (openWikilinkAttachment(target)) return
    if (options.createWithoutAsking) void createNoteFromLinkNow(target)
    else void offerCreateNoteFromLink(target)
    return
  }

  void openWikilinkTarget(resolved.path, target).then(focusEditorSoon)
}

// Click a rendered wikilink to jump. Intercept on mousedown so CodeMirror
// doesn't first drop the caret into the (hidden) source. With Cmd (macOS) or
// Ctrl held, a link at a note that does not exist yet creates it at once at
// the suggested path instead of asking (#768). Only the primary button
// follows: a right-click used to open the note and then show the editor's
// menu over it, and a middle click is no follow either.
const wikilinkClick = EditorView.domEventHandlers({
  mousedown: (event) => {
    if (event.button !== 0) return false
    const el = (event.target as HTMLElement | null)?.closest<HTMLElement>('.cm-wikilink')
    const target = el?.dataset.target
    if (!target) return false
    event.preventDefault()
    // Following the link ends its status-bar hover; a tap never sends the
    // mouseleave that would (#820).
    setHoveredLink(null)
    openWikilink(target, { createWithoutAsking: event.metaKey || event.ctrlKey })
    return true
  }
})

export const wikilinkRenderExtension = [wikilinkRenderPlugin, wikilinkClick]
