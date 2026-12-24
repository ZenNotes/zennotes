import { noteEditingSync, noteEditingLockExtension, refreshNoteEditingLock } from '../lib/note-lifecycle-lock'
/**
 * Always-visible side panel that shows a single companion note — a
 * "reference pane" writers and researchers can keep open while drafting
 * in the main editor. Lives outside the regular pane-layout tree so
 * pinning / unpinning doesn't interact with split behaviour.
 *
 * Content is shared via the store's path-keyed `noteContents`, so an
 * edit here propagates to any main-pane view on the same path (and
 * vice versa) via the same sync-effect used by `EditorPane`.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Annotation,
  Compartment,
  EditorState,
  type Extension,
  type Transaction
} from '@codemirror/state'
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  tooltips
} from '@codemirror/view'
import { vim } from '@replit/codemirror-vim'
import { history, indentWithTab } from '@codemirror/commands'
import { scrollerClickFocus } from '../lib/cm-scroller-click-focus'
import { appHistoryKeymap } from '../lib/history-keymap'
import { vimAwareDefaultKeymap, vimAwareMarkdownKeymap, vimAwareSearchKeymap } from '../lib/cm-vim-default-keymap'
import { isTouchPrimaryDevice, vimImeGuard } from '../lib/cm-vim-ime-guard'
import { getKeymapBinding, type KeymapOverrides } from '../lib/keymaps'
import { keyBindingsFor } from '../lib/vim-half-page-keymap'
import { vimVisualHighlightExtension } from '../lib/cm-vim-visual-highlight'
import { noteMarkdown } from '../lib/cm-markdown-language'
import { customCodeFenceHighlightExtension } from '../lib/cm-custom-code-languages'
import { markdownLinkExtension } from '../lib/cm-markdown-links'
import {
  listIndentGuides as listIndentGuidesExt,
  listIndentWidth,
  markdownListIndentPlugin
} from '../lib/cm-markdown-list-indent'
import { bidiExtension } from '../lib/cm-bidi'
import { syntaxHighlighting, HighlightStyle, defaultHighlightStyle } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'
import { autocompletion } from '@codemirror/autocomplete'
import { useStore } from '../store'
import { WINDOW_CONTROLS_WIDTH } from '../lib/interface-style'
import { useMinimalInterface, useWindowButtonsOverPage } from '../lib/use-interface-style'
import { revealNoteInSidebar } from '../lib/sidebar-focus'
import type { LineNumberMode } from '../store'
import { livePreviewPlugin } from '../lib/cm-live-preview'
import { sourceRevealExtension, sourceRevealForNewNote } from '../lib/cm-source-reveal'
import { frontmatterStyle, frontmatterTagExtension } from '../lib/cm-frontmatter'
import { headingFolding } from '../lib/cm-heading-fold'
import { slashCommandSource, slashCommandRender } from '../lib/cm-slash-commands'
import { calloutTypeSource } from '../lib/cm-callouts'
import { dateShortcutSource } from '../lib/cm-date-shortcuts'
import {
  wikilinkSource,
  wikilinkHeadingSource,
  wikilinkBlockSource
} from '../lib/cm-wikilinks'
import { hashtagSource } from '../lib/cm-hashtag-complete'
import { frontmatterTagSource } from '../lib/cm-frontmatter-tag-complete'
import { completionKeymapExtension, completionNavKeymap } from '../lib/cm-completion-nav'
import { classifyLocalAssetHref, hrefFragment, type LocalAssetKind } from '../lib/local-assets'
import { canShowPdfInline } from '../lib/pdf-inline'
import { LazyPreview as Preview } from './LazyPreview'
import { PdfOpenElsewhere } from './PdfOpenElsewhere'
import { CloseIcon, LinkIcon, PanelLeftIcon, PinIcon } from './icons'
import { copyPdfLocationLink, flashPdfFrameOnce, nextPdfFrameName, PDF_FRAME_ATTR, pdfFrameForCommand } from '../lib/pdf-location-link'
import { useAssetTabLocations } from '../lib/asset-tab-location'
import { editorTabSize } from '../lib/editor-tab-size'
import { appMarkdownSnippetExtension } from '../lib/markdown-snippets-config'
import { cursorDrawSelection } from '../lib/cm-cursor-blink'

const PINNED_REF_PANE_ID = 'pinned-ref'
export const pinnedRefPaneId = PINNED_REF_PANE_ID

const programmatic = Annotation.define<boolean>()

export const paperHighlight = HighlightStyle.define([
  { tag: t.heading1, class: 'tok-heading1' },
  { tag: t.heading2, class: 'tok-heading2' },
  { tag: t.heading3, class: 'tok-heading3' },
  { tag: t.heading4, class: 'tok-heading4' },
  { tag: t.heading5, class: 'tok-heading5' },
  { tag: t.heading6, class: 'tok-heading6' },
  { tag: t.emphasis, class: 'tok-emphasis' },
  { tag: t.strong, class: 'tok-strong' },
  { tag: t.strikethrough, class: 'tok-strikethrough' },
  { tag: t.url, class: 'tok-url' },
  { tag: t.monospace, class: 'tok-monospace' },
  { tag: t.quote, class: 'tok-quote' },
  { tag: t.list, class: 'tok-list' },
  { tag: t.meta, class: 'tok-meta' },
  { tag: t.keyword, class: 'tok-keyword' },
  { tag: t.controlKeyword, class: 'tok-keyword' },
  { tag: t.definitionKeyword, class: 'tok-keyword' },
  { tag: t.modifier, class: 'tok-keyword' },
  { tag: t.operatorKeyword, class: 'tok-keyword' },
  { tag: t.string, class: 'tok-string' },
  { tag: t.special(t.string), class: 'tok-string' },
  { tag: t.regexp, class: 'tok-string' },
  { tag: t.comment, class: 'tok-comment' },
  { tag: t.lineComment, class: 'tok-comment' },
  { tag: t.blockComment, class: 'tok-comment' },
  { tag: t.number, class: 'tok-number' },
  { tag: t.bool, class: 'tok-atom' },
  { tag: t.atom, class: 'tok-atom' },
  { tag: t.null, class: 'tok-atom' },
  { tag: t.self, class: 'tok-atom' },
  { tag: t.operator, class: 'tok-operator' },
  { tag: t.typeName, class: 'tok-type' },
  { tag: t.className, class: 'tok-type' },
  { tag: t.namespace, class: 'tok-type' },
  { tag: t.function(t.variableName), class: 'tok-function' },
  { tag: t.function(t.definition(t.variableName)), class: 'tok-function' },
  { tag: t.definition(t.variableName), class: 'tok-variable-def' },
  { tag: t.propertyName, class: 'tok-property' },
  { tag: t.labelName, class: 'tok-label' },
  { tag: t.punctuation, class: 'tok-punct' },
  { tag: t.bracket, class: 'tok-bracket' },
  { tag: t.tagName, class: 'tok-tag' },
  { tag: t.attributeName, class: 'tok-attr' }
])

function lineNumberExtension(mode: LineNumberMode): Extension {
  if (mode === 'off') return []
  return [
    lineNumbers({
      formatNumber: (lineNo, state) => {
        if (mode === 'absolute') return String(lineNo)
        const activeLine = state.doc.lineAt(state.selection.main.head).number
        return lineNo === activeLine ? String(lineNo) : String(Math.abs(lineNo - activeLine))
      }
    }),
    highlightActiveLineGutter()
  ]
}

export function buildReferenceKeymap(vimMode: boolean, overrides: KeymapOverrides): Extension {
  return keymap.of([
    // Note search must precede the find bar only while its binding is set.
    ...keyBindingsFor(getKeymapBinding(overrides, 'global.searchNotesNonVim'), () => {
      const state = useStore.getState()
      if (state.vimMode) return false
      state.setSearchOpen(true)
      return true
    }),
    indentWithTab,
    ...vimAwareDefaultKeymap(vimMode),
    ...appHistoryKeymap,
    ...vimAwareSearchKeymap(vimMode)
  ])
}

export function PinnedReferencePane(): JSX.Element | null {
  const globalRefPath = useStore((s) => s.pinnedRefPath)
  // Only the minimal interface puts this header at the window's top edge.
  const minimal = useMinimalInterface()
  const windowButtons = useWindowButtonsOverPage()
  const dragsWindow = minimal && windowButtons !== null
  const underWindowButtons = windowButtons === 'right'
  const globalRefKind = useStore((s) => s.pinnedRefKind)
  const noteRefs = useStore((s) => s.noteRefs)
  const selectedPath = useStore((s) => s.selectedPath)
  const globalRefFragment = useStore((s) => s.pinnedRefFragment)
  // Per-note pin (if any) overrides the global one.
  const noteRef = selectedPath ? noteRefs[selectedPath] : null
  const pinnedRefPath = noteRef?.path ?? globalRefPath
  // Tie the fragment to the same pin as the path: a per-note pin without a
  // fragment must not inherit the global pin's fragment (which belongs to a
  // different asset), or its PDF would open at the wrong page.
  const pinnedRefFragment = noteRef ? noteRef.fragment ?? null : globalRefFragment
  const pinnedRefKind = noteRef?.kind ?? globalRefKind
  const isPerNotePin = !!noteRef
  const pinnedRefVisible = useStore((s) => s.pinnedRefVisible)
  const pinnedRefWidth = useStore((s) => s.pinnedRefWidth)
  const pinnedRefMode = useStore((s) => s.pinnedRefMode)
  const vaultRoot = useStore((s) => s.vault?.root ?? null)
  const unpinReferenceGlobal = useStore((s) => s.unpinReference)
  const unpinReferenceForNote = useStore((s) => s.unpinReferenceForNote)
  const togglePinnedRefVisible = useStore((s) => s.togglePinnedRefVisible)
  const setPinnedRefWidth = useStore((s) => s.setPinnedRefWidth)
  const setPinnedRefMode = useStore((s) => s.setPinnedRefMode)
  const unpinReference = (): void => {
    if (isPerNotePin && selectedPath) unpinReferenceForNote(selectedPath)
    else unpinReferenceGlobal()
  }
  const content = useStore((s) =>
    pinnedRefPath ? s.noteContents[pinnedRefPath] ?? null : null
  )
  const isDirty = useStore((s) =>
    pinnedRefPath ? s.noteDirty[pinnedRefPath] ?? false : false
  )
  const updateNoteBody = useStore((s) => s.updateNoteBody)
  const persistNote = useStore((s) => s.persistNote)
  const vimMode = useStore((s) => s.vimMode)
  const keymapOverrides = useStore((s) => s.keymapOverrides)
  const livePreview = useStore((s) => s.livePreview)
  const showHeadingLevelLabels = useStore((s) => s.showHeadingLevelLabels)
  const lineNumberMode = useStore((s) => s.lineNumberMode)
  const editorTabSizeValue = useStore((s) => s.editorTabSize)
  const cursorBlink = useStore((s) => s.cursorBlink)
  const listIndentGuidesOn = useStore((s) => s.listIndentGuides)
  const editorFontSize = useStore((s) => s.editorFontSize)
  const editorLineHeight = useStore((s) => s.editorLineHeight)
  const textFont = useStore((s) => s.textFont)

  const viewRef = useRef<EditorView | null>(null)
  const viewPathRef = useRef<string | null>(null)
  const vimCompartmentRef = useRef<Compartment | null>(null)
  const keymapCompartmentRef = useRef<Compartment | null>(null)
  const livePreviewCompartmentRef = useRef<Compartment | null>(null)
  const lineNumbersCompartmentRef = useRef<Compartment | null>(null)
  const headingCompartmentRef = useRef<Compartment | null>(null)
  const tabSizeCompartmentRef = useRef<Compartment | null>(null)
  const drawSelectionCompartmentRef = useRef<Compartment | null>(null)

  const [resizing, setResizing] = useState(false)

  /* -------- Mount CodeMirror view -------- */
  const setContainerRef = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) {
        viewRef.current?.destroy()
        viewRef.current = null
        viewPathRef.current = null
        return
      }
      if (viewRef.current) return
      const vimCompartment = new Compartment()
      const keymapCompartment = new Compartment()
      const livePreviewCompartment = new Compartment()
      const lineNumbersCompartment = new Compartment()
      const headingCompartment = new Compartment()
      const tabSizeCompartment = new Compartment()
      const drawSelectionCompartment = new Compartment()
      vimCompartmentRef.current = vimCompartment
      keymapCompartmentRef.current = keymapCompartment
      livePreviewCompartmentRef.current = livePreviewCompartment
      lineNumbersCompartmentRef.current = lineNumbersCompartment
      headingCompartmentRef.current = headingCompartment
      tabSizeCompartmentRef.current = tabSizeCompartment
      drawSelectionCompartmentRef.current = drawSelectionCompartment
      const s0 = useStore.getState()
      const initialPath = s0.pinnedRefPath
      const initialContent = initialPath ? s0.noteContents[initialPath] ?? null : null
      viewPathRef.current = initialPath
      const state = EditorState.create({
        doc: initialContent?.body ?? '',
        extensions: [
          noteEditingLockExtension(() => ({ vault: useStore.getState().vault, path: viewPathRef.current })),
          appMarkdownSnippetExtension(),
          sourceRevealExtension,
          vimCompartment.of(s0.vimMode ? vim() : []),
          // The same input-method guard as the main editor (#84, #464, #921).
          vimImeGuard(
            () => useStore.getState().vimBlockImeInNormalMode && !isTouchPrimaryDevice()
          ),
          vimVisualHighlightExtension,
          history(),
          scrollerClickFocus,
          drawSelectionCompartment.of(cursorDrawSelection(s0.cursorBlink)),
          tabSizeCompartment.of([
            editorTabSize(s0.editorTabSize),
            listIndentWidth(s0.editorTabSize),
            listIndentGuidesExt(s0.listIndentGuides)
          ]),
          highlightActiveLine(),
          EditorView.lineWrapping,
          noteMarkdown(),
          customCodeFenceHighlightExtension,
          markdownLinkExtension,
          vimAwareMarkdownKeymap,
          markdownListIndentPlugin,
          bidiExtension,
          frontmatterStyle,
          frontmatterTagExtension,
          headingCompartment.of(
            headingFolding({ showLevelLabels: s0.showHeadingLevelLabels })
          ),
          syntaxHighlighting(paperHighlight),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          livePreviewCompartment.of(s0.livePreview ? livePreviewPlugin : []),
          lineNumbersCompartment.of(lineNumberExtension(s0.lineNumberMode)),
          tooltips({ parent: document.body }),
          autocompletion({
            // See EditorPane: skip the stock keymap so mac `Alt-`` / `Alt-i`
            // don't swallow those characters on AltGr-style layouts (#429).
            defaultKeymap: false,
            override: [
              slashCommandSource,
              calloutTypeSource,
              dateShortcutSource,
              frontmatterTagSource,
              hashtagSource,
              wikilinkSource,
              wikilinkHeadingSource,
              wikilinkBlockSource
            ],
            addToOptions: [{ render: slashCommandRender.render, position: 0 }],
            icons: false,
            optionClass: (completion) => {
              const kind = (completion as { _kind?: string })._kind
              if (kind === 'wikilink') return 'wikilink-cmd-option'
              if (kind === 'callout') return 'callout-cmd-option'
              return 'slash-cmd-option'
            }
          }),
          completionNavKeymap,
          completionKeymapExtension,
          keymapCompartment.of(buildReferenceKeymap(s0.vimMode, s0.keymapOverrides)),
          EditorView.updateListener.of((upd) => {
            if (!upd.docChanged) return
            if (upd.transactions.some((tr: Transaction) => tr.annotation(programmatic))) return
            const path = viewPathRef.current
            if (!path) return
            updateNoteBody(path, upd.state.doc.toString())
          })
        ]
      })
      const view = new EditorView({ state, parent: el })
      viewRef.current = view
      viewPathRef.current = initialPath
    },
    [updateNoteBody]
  )

  /* -------- Sync external content changes into the CM doc -------- */
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const nextPath = content?.path ?? null
    const nextBody = content?.body ?? ''
    const pathChanged = viewPathRef.current !== nextPath
    const bodyChanged = view.state.doc.toString() !== nextBody
    if (!pathChanged && !bodyChanged) return
    const sel = view.state.selection.main
    const clampedAnchor = Math.min(sel.anchor, nextBody.length)
    const clampedHead = Math.min(sel.head, nextBody.length)
    viewPathRef.current = nextPath
    refreshNoteEditingLock(view)
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: nextBody },
      annotations: [programmatic.of(true), noteEditingSync.of(true)],
      selection: pathChanged ? { anchor: 0 } : { anchor: clampedAnchor, head: clampedHead },
      effects: pathChanged ? sourceRevealForNewNote(view) : undefined
    })
    viewPathRef.current = nextPath
  }, [content?.body, content?.path])

  /* -------- Compartment reconfigures tracking prefs -------- */
  useEffect(() => {
    const view = viewRef.current
    const comp = vimCompartmentRef.current
    if (!view || !comp) return
    view.dispatch({ effects: comp.reconfigure(vimMode ? vim() : []) })
  }, [vimMode])
  useEffect(() => {
    const view = viewRef.current
    const comp = keymapCompartmentRef.current
    if (!view || !comp) return
    view.dispatch({ effects: comp.reconfigure(buildReferenceKeymap(vimMode, keymapOverrides)) })
  }, [vimMode, keymapOverrides])
  useEffect(() => {
    const view = viewRef.current
    const comp = livePreviewCompartmentRef.current
    if (!view || !comp) return
    view.dispatch({ effects: comp.reconfigure(livePreview ? livePreviewPlugin : []) })
  }, [livePreview])
  useEffect(() => {
    const view = viewRef.current
    const comp = lineNumbersCompartmentRef.current
    if (!view || !comp) return
    view.dispatch({ effects: comp.reconfigure(lineNumberExtension(lineNumberMode)) })
  }, [lineNumberMode])
  useEffect(() => {
    const view = viewRef.current
    const comp = headingCompartmentRef.current
    if (!view || !comp) return
    view.dispatch({
      effects: comp.reconfigure(
        headingFolding({ showLevelLabels: showHeadingLevelLabels })
      )
    })
  }, [showHeadingLevelLabels])
  useEffect(() => {
    const view = viewRef.current
    const comp = tabSizeCompartmentRef.current
    if (!view || !comp) return
    view.dispatch({
      effects: comp.reconfigure([
        editorTabSize(editorTabSizeValue),
        listIndentWidth(editorTabSizeValue),
        listIndentGuidesExt(listIndentGuidesOn)
      ])
    })
  }, [editorTabSizeValue, listIndentGuidesOn])
  useEffect(() => {
    const view = viewRef.current
    const comp = drawSelectionCompartmentRef.current
    if (!view || !comp) return
    view.dispatch({ effects: comp.reconfigure(cursorDrawSelection(cursorBlink)) })
  }, [cursorBlink])

  /* -------- Re-measure on font changes -------- */
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const raf = requestAnimationFrame(() => view.requestMeasure())
    return () => cancelAnimationFrame(raf)
  }, [
    editorFontSize,
    editorLineHeight,
    editorTabSizeValue,
    lineNumberMode,
    textFont,
    pinnedRefWidth,
    pinnedRefMode
  ])

  /* -------- Flush pending save on unmount -------- */
  const pathRef = useRef<string | null>(pinnedRefPath)
  pathRef.current = pinnedRefPath
  useEffect(() => {
    return () => {
      const path = pathRef.current
      if (!path) return
      if (useStore.getState().noteDirty[path]) void persistNote(path)
    }
  }, [persistNote])

  /* -------- Resize handle on the left edge -------- */
  const startResize = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      e.preventDefault()
      const startX = e.clientX
      const startWidth = pinnedRefWidth
      setResizing(true)
      const onMove = (ev: MouseEvent): void => {
        // Dragging left grows the pane, dragging right shrinks it.
        setPinnedRefWidth(startWidth + (startX - ev.clientX))
      }
      const onUp = (): void => {
        setResizing(false)
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
      }
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
      document.body.style.cursor = 'col-resize'
      document.body.style.userSelect = 'none'
    },
    [pinnedRefWidth, setPinnedRefWidth]
  )

  const isAsset = pinnedRefKind === 'asset'
  const title = pinnedRefPath
    ? isAsset
      ? pinnedRefPath.split('/').pop() ?? pinnedRefPath
      : content?.title ??
        pinnedRefPath.split('/').pop()?.replace(/\.md$/i, '') ??
        pinnedRefPath
    : ''
  const assetUrl =
    pinnedRefPath && isAsset && vaultRoot
      ? window.zen.resolveVaultAssetUrl(vaultRoot, pinnedRefPath)
      : null
  const assetUrlWithFragment = assetUrl ? assetUrl + (pinnedRefFragment ?? '') : null
  const assetKind: LocalAssetKind | null =
    pinnedRefPath && isAsset ? classifyLocalAssetHref(pinnedRefPath) ?? 'file' : null
  const pdfElsewhere = assetKind === 'pdf' && !canShowPdfInline()
  const useAssetIframe = (assetKind === 'pdf' && !pdfElsewhere) || assetKind === 'file'
  // Each cached frame keeps one name for its life, so main can find the one
  // on screen when its location is copied (#1085).
  const frameNamesRef = useRef(new Map<string, string>())
  const frameNameFor = (url: string): string => {
    let name = frameNamesRef.current.get(url)
    if (!name) {
      name = nextPdfFrameName()
      frameNamesRef.current.set(url, name)
    }
    return name
  }
  const canCopyPdfLink =
    assetKind === 'pdf' && !pdfElsewhere && typeof window.zen.readPdfViewLocation === 'function'
  // A followed link remounts its frame at the link's spot (pinPdfReferenceAt)
  // and marks that spot once.
  const referenceJumps = useAssetTabLocations((s) => s.referenceJumps)
  const jumpNonce = assetUrlWithFragment ? referenceJumps[assetUrlWithFragment] ?? 0 : 0
  useEffect(() => {
    if (!jumpNonce || !assetUrlWithFragment || assetKind !== 'pdf' || pdfElsewhere) return
    flashPdfFrameOnce(`ref:${jumpNonce}`, frameNameFor(assetUrlWithFragment), pinnedRefFragment)
    // frameNameFor is stable per URL, so the nonce alone marks a new jump.
  }, [jumpNonce, assetUrlWithFragment, assetKind, pdfElsewhere, pinnedRefFragment])

  // Track every asset URL the user has pinned this session. One iframe
  // per unique URL stays mounted for the life of the app — show/hide
  // via CSS rather than unmounting — so switching between references
  // (or unpinning and re-pinning) preserves each PDF viewer's page,
  // scroll, and zoom. 16-entry LRU cap keeps memory bounded if the
  // user cycles through many PDFs.
  const [seenAssetUrls, setSeenAssetUrls] = useState<string[]>([])
  useEffect(() => {
    if (!assetUrlWithFragment || !useAssetIframe) return
    setSeenAssetUrls((prev) => {
      if (prev[prev.length - 1] === assetUrlWithFragment) return prev
      const without = prev.filter((u) => u !== assetUrlWithFragment)
      const next = [...without, assetUrlWithFragment]
      while (next.length > 16) next.shift()
      return next
    })
  }, [assetUrlWithFragment, useAssetIframe])

  const showEditor = pinnedRefMode === 'edit'
  const hidden = !pinnedRefPath || !pinnedRefVisible

  return (
    <section
      data-pane-id={PINNED_REF_PANE_ID}
      className="relative flex min-h-0 shrink-0 flex-col border-l border-paper-300/70 bg-paper-50/40"
      style={{
        width: pinnedRefWidth,
        // Hide via CSS instead of unmounting so the cached asset
        // iframes below keep their internal viewer state alive across
        // pin / unpin / visibility toggles.
        display: hidden ? 'none' : 'flex'
      }}
    >
      {pinnedRefPath && (
        <>
          {/* Resize handle on the left edge. */}
          <div
            role="separator"
            aria-orientation="vertical"
            onMouseDown={startResize}
            className={[
              'group absolute left-0 top-0 z-20 h-full w-1 cursor-col-resize select-none',
              resizing ? 'bg-accent/60' : 'hover:bg-accent/40'
            ].join(' ')}
          >
            <div className="absolute -left-1 top-0 h-full w-[9px]" />
          </div>

          <header
            className={`glass-header flex h-12 shrink-0 items-center justify-between gap-2 border-b border-paper-300/70 px-3${
              dragsWindow ? ' drag-region' : ''
            }`}
            style={underWindowButtons ? { paddingRight: WINDOW_CONTROLS_WIDTH } : undefined}
          >
            <button
              type="button"
              title={isAsset ? `Reveal ${title} in files` : `Reveal ${title} in the sidebar`}
              onClick={() => {
                if (isAsset) {
                  void useStore.getState().openAssetsView()
                  return
                }
                revealNoteInSidebar(pinnedRefPath)
              }}
              className="flex min-w-0 flex-1 items-center gap-2 truncate text-left text-sm font-semibold text-ink-900 hover:text-ink-700"
            >
              <PinIcon width={14} height={14} className="shrink-0 text-accent" />
              <span className="truncate">{title}</span>
              {!isAsset && isDirty && (
                <span
                  aria-label="Unsaved changes"
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent/80"
                />
              )}
            </button>
            <div className="flex shrink-0 items-center gap-1">
              {!isAsset && (
                <div className="flex items-center gap-1 rounded-md bg-paper-200/70 p-0.5 text-xs">
                  {(['edit', 'preview'] as const).map((m) => (
                    <button
                      key={m}
                      onClick={() => setPinnedRefMode(m)}
                      className={[
                        'rounded px-1.5 py-0.5 capitalize transition-colors',
                        pinnedRefMode === m
                          ? 'bg-paper-50 text-ink-900 shadow-sm'
                          : 'text-ink-500 hover:text-ink-800'
                      ].join(' ')}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}
              {canCopyPdfLink && (
                <button
                  type="button"
                  title="Copy a Markdown link to the page you're on"
                  aria-label="Copy link to PDF location"
                  onClick={(event) => {
                    const section = event.currentTarget.closest('section')
                    const frame = section?.querySelector<HTMLIFrameElement>(
                      `iframe[${PDF_FRAME_ATTR}]`
                    )
                    void copyPdfLocationLink(frame ?? pdfFrameForCommand())
                  }}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-ink-500 hover:bg-paper-200 hover:text-ink-900"
                >
                  <LinkIcon width={14} height={14} />
                </button>
              )}
              <button
                type="button"
                title="Hide reference pane (pin stays)"
                onClick={togglePinnedRefVisible}
                className="flex h-7 w-7 items-center justify-center rounded-md text-ink-500 hover:bg-paper-200 hover:text-ink-900"
              >
                <PanelLeftIcon width={14} height={14} />
              </button>
              <button
                type="button"
                title="Unpin reference"
                onClick={unpinReference}
                className="flex h-7 w-7 items-center justify-center rounded-md text-ink-500 hover:bg-paper-200 hover:text-ink-900"
              >
                <CloseIcon width={14} height={14} />
              </button>
            </div>
          </header>
        </>
      )}

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Note editor / preview — only mounted when the pin is a note.
            Unmount when switching to an asset so CM view isn't running
            invisibly; this half doesn't need the "preserve state" trick
            because note content is already persisted through the store. */}
        {pinnedRefPath && !isAsset && (
          <>
            <div
              className="relative min-h-0 min-w-0 flex-1"
              style={{ display: showEditor ? 'flex' : 'none' }}
            >
              <div ref={setContainerRef} className="min-h-0 min-w-0 flex-1" />
            </div>
            {!showEditor && content && (
              <div
                data-preview-scroll
                className="min-h-0 min-w-0 flex-1 overflow-y-auto"
              >
                <Preview markdown={content.body} notePath={content.path} />
              </div>
            )}
          </>
        )}

        {pinnedRefPath && isAsset && assetUrl && assetKind === 'image' && (
          <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-auto bg-black/5 p-4">
            <img
              src={assetUrl}
              alt={title}
              className="max-h-full max-w-full rounded-lg object-contain shadow-sm"
            />
          </div>
        )}

        {pinnedRefPath && isAsset && assetUrl && assetKind === 'video' && (
          <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center bg-black">
            <video
              src={assetUrl}
              controls
              className="max-h-full max-w-full"
            />
          </div>
        )}

        {pinnedRefPath && isAsset && assetUrl && assetKind === 'audio' && (
          <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center bg-paper-100/40 p-6">
            <div className="w-full max-w-md rounded-xl border border-paper-300/70 bg-paper-50/80 p-4 shadow-sm">
              <div className="mb-3 truncate text-sm font-medium text-ink-900">{title}</div>
              <audio src={assetUrl} controls className="w-full" />
            </div>
          </div>
        )}

        {pinnedRefPath && isAsset && assetUrl && pdfElsewhere && (
          <PdfOpenElsewhere assetPath={pinnedRefPath} title={title} />
        )}

        {/* Asset iframe stack — ALWAYS mounted once any PDF/generic asset has been
            pinned this session, regardless of whether one is currently
            pinned or the pane is visible. This is the "preserve PDF
            page" mechanism: hiding via CSS keeps the iframe alive so
            Chromium's internal PDF viewer retains its state. */}
        {seenAssetUrls.length > 0 && (
          <div
            className="absolute inset-0"
            style={{
              display: isAsset && assetUrlWithFragment && useAssetIframe ? 'block' : 'none'
            }}
          >
            {seenAssetUrls.map((url) => (
              <iframe
                key={`${url}|${referenceJumps[url] ?? 0}`}
                src={url}
                name={frameNameFor(url)}
                {...(url === assetUrlWithFragment && assetKind === 'pdf' && pinnedRefPath
                  ? { [PDF_FRAME_ATTR]: pinnedRefPath }
                  : {})}
                title={url}
                className="absolute inset-0 h-full w-full border-0 bg-paper-50"
                style={{
                  display: url === assetUrlWithFragment ? 'block' : 'none'
                }}
              />
            ))}
          </div>
        )}

        {pinnedRefPath && isAsset && !assetUrl && (
          <div className="flex flex-1 items-center justify-center text-sm text-ink-400">
            Couldn't resolve asset path.
          </div>
        )}

        {/* While the resize handle is being dragged, blanket the body
            with a transparent capture layer so PDF iframes can't eat
            the mouse events the resize logic depends on. */}
        {resizing && (
          <div
            aria-hidden
            className="absolute inset-0 z-30 cursor-col-resize"
          />
        )}
      </div>
    </section>
  )
}
