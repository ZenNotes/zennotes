import { useEffect, useMemo, useRef, useState } from 'react'
import type { NoteContent, NoteMeta } from '@shared/ipc'
import { useStore } from '../store'
import {
  backlinksForNote,
  blockAnchorsTargeting,
  extractWikilinkTargets,
  extractMarkdownLinkHrefs,
  stripMarkdownForMentions,
  mentionInText,
  parseCreateNotePath,
  resolveWikilinkTarget
} from '../lib/wikilinks'
import { isWorkspaceTransitionPending, workspaceGeneration } from '../lib/workspace-transition'
import { resolveInternalNoteHref } from '../lib/internal-links'
import { classifyOutgoingWikilinks, type AttachmentLink } from '../lib/connections-outgoing'
import { assetTabPath } from '../lib/asset-tabs'
import { LazyNoteHoverPreview as NoteHoverPreview } from './LazyNoteHoverPreview'
import { promptApp } from '../lib/prompt-requests'
import { focusEditorNormalMode } from '../lib/editor-focus'
import { usePanelResize } from '../lib/use-panel-resize'
import { PanelResizeHandle } from './PanelResizeHandle'
import { excerptBesideTitle } from '../lib/note-excerpt'

interface MentionSource {
  updatedAt: number
  size: number
  text: string
  // Older hosts have no Markdown link index. Keep targets raw so moves
  // and changes to ambiguous titles are resolved against the latest list.
  links?: string[]
  hrefs?: string[]
}

const MAX_MENTION_CHARS = 12_000_000
const SCAN_BATCH = 32

interface MentionItem {
  note: NoteMeta
  snippet: string
}

interface BacklinkItem {
  note: NoteMeta
  /** `^block` ids this note points at here, when it aimed at a block. (#601) */
  blocks: string[]
}

interface MissingLinkItem {
  target: string
  suggestedPath: string
}

export function ConnectionsPanel({
  note,
  fitWidth,
  embedded = false
}: {
  note: NoteContent
  /** Width to render at when the pane has less room than the width the user
   *  chose; see lib/side-panel-fit. (#805) */
  fitWidth?: number
  /** In the minimal interface's side panel, which draws the frame and the name. */
  embedded?: boolean
}): JSX.Element {
  const notes = useStore((s) => s.notes)
  const selectNote = useStore((s) => s.selectNote)
  const createAndOpen = useStore((s) => s.createAndOpen)
  const openNoteInTab = useStore((s) => s.openNoteInTab)
  const assetFiles = useStore((s) => s.assetFiles)
  const panelWidth = useStore((s) => s.panelWidths.connections)
  const setPanelWidth = useStore((s) => s.setPanelWidth)
  const { startResize } = usePanelResize(fitWidth ?? panelWidth, (px) =>
    setPanelWidth('connections', px)
  )
  const focusedPanel = useStore((s) => s.focusedPanel)
  const connectionsCursorIndex = useStore((s) => s.connectionsCursorIndex)
  const connectionPreview = useStore((s) => s.connectionPreview)
  const setFocusedPanel = useStore((s) => s.setFocusedPanel)
  const setConnectionsCursorIndex = useStore((s) => s.setConnectionsCursorIndex)
  const setConnectionPreview = useStore((s) => s.setConnectionPreview)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const vault = useStore((s) => s.vault)
  const transitioning = useStore((s) => s.workspaceTransitioning)
  const cache = useMemo(() => new Map<string, MentionSource>(), [vault, transitioning])
  const target = useMemo(() => ({ path: note.path, title: note.title, notes, cache }),
    [note.path, note.title, notes, cache])
  const [scan, setScan] = useState<{
    target: typeof target
    extra: BacklinkItem[]
    mentions: MentionItem[]
  }>()
  const indexed = useMemo(() => backlinksForNote(notes, target).map((source) => ({
    note: source,
    blocks: blockAnchorsTargeting(notes, source.wikilinks, target.path)
  })), [notes, target])
  const pending = scan?.target !== target
  const backlinks = pending ? indexed : indexed.concat(scan.extra)
  const mentions = pending ? [] : scan.mentions
  const scanLoading = pending && notes.length > 1
  const legacy = useMemo(() => notes.some((item) => !item.markdownHrefs), [notes])
  const isConnectionsFocused = focusedPanel === 'connections'
  const isHoverPreviewFocused = focusedPanel === 'hoverpreview'
  const vimMode = useStore((s) => s.vimMode)
  // Every key on the strip is VimNav's, which stands down with Vim off, so
  // the strip does too rather than naming keys that do nothing.
  // In the side panel they are along the foot of the column instead.
  const showKeyboardHints = !embedded && vimMode && (isConnectionsFocused || isHoverPreviewFocused)

  const cancelScheduledClose = (): void => {
    if (!closeTimerRef.current) return
    clearTimeout(closeTimerRef.current)
    closeTimerRef.current = null
  }

  const scheduleClose = (): void => {
    cancelScheduledClose()
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null
      setConnectionPreview(null)
    }, 140)
  }

  const setPreviewFromRect = (
    previewNote: Pick<NoteMeta, 'path' | 'title'>,
    rect: DOMRect
  ): void => {
    setConnectionPreview({
      path: previewNote.path,
      title: previewNote.title,
      anchorRect: {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height
      }
    })
  }

  const outgoing = useMemo(() => {
    const links = classifyOutgoingWikilinks({
      body: note.body,
      notePath: note.path,
      noteTitle: note.title,
      notes,
      assets: assetFiles
    })
    const resolvedItems = links.resolved
    // #70dark: standard Markdown links [text](Note.md) also count as outgoing
    // connections — resolve each href the way `gd` does and add resolved notes.
    for (const href of extractMarkdownLinkHrefs(note.body)) {
      const resolvedPath = resolveInternalNoteHref(note.path, href, notes)?.path
      if (!resolvedPath || resolvedPath === note.path) continue
      if (resolvedItems.some((n) => n.path === resolvedPath)) continue
      const target = notes.find((n) => n.path === resolvedPath)
      if (target && target.folder !== 'trash') resolvedItems.push(target)
    }
    return { resolvedItems, attachmentItems: links.attachments, missingItems: links.missing }
  }, [assetFiles, note.body, note.path, note.title, notes])

  const totalRows =
    outgoing.resolvedItems.length +
    outgoing.attachmentItems.length +
    outgoing.missingItems.length +
    // The way to the vault-wide list, under this note's missing links.
    (outgoing.missingItems.length > 0 ? 1 : 0) +
    backlinks.length +
    mentions.length

  const previewNote = useMemo(
    () =>
      connectionPreview
        ? notes.find((candidate) => candidate.path === connectionPreview.path) ?? null
        : null,
    [connectionPreview, notes]
  )

  // Following a connection opens that note in the editor beside the panel,
  // but a click left DOM focus on the row, or on <body> once the panel
  // re-rendered for the new note, so typing never reached it: nowhere with
  // Vim mode off, the sidebar with it on. Enter on a row already hands the
  // keyboard over through VimNav; a click does the same now (#863).
  const openConnection = (path: string): void => {
    void selectNote(path).then(() => focusEditorNormalMode())
  }

  const handleCreateMissingLink = async (item: MissingLinkItem): Promise<void> => {
    const value = await promptApp({
      title: `Create note for "${item.target}"?`,
      description:
        'This wikilink does not resolve yet. Use /my/path/note.md for Inbox-relative paths, or inbox/my/path/note.md for an explicit top folder.',
      initialValue: item.suggestedPath,
      placeholder: '/my/path/note.md',
      okLabel: 'Create',
      validate: (nextValue) => {
        try {
          parseCreateNotePath(nextValue)
          return null
        } catch (err) {
          return (err as Error).message
        }
      }
    })
    if (!value) return

    const parsed = parseCreateNotePath(value)
    const existing = notes.find(
      (candidate) =>
        candidate.folder !== 'trash' &&
        candidate.path.toLowerCase() === parsed.relPath.toLowerCase()
    )
    if (existing) {
      await selectNote(existing.path)
      focusEditorNormalMode()
      return
    }
    await createAndOpen(parsed.folder, parsed.subpath, { title: parsed.title })
    focusEditorNormalMode()
  }

  useEffect(() => {
    if (transitioning) return
    let cancelled = false
    const generation = workspaceGeneration()
    const stale = (): boolean =>
      cancelled || generation !== workspaceGeneration() || isWorkspaceTransitionPending()
    setConnectionPreview(null)

    const scanNotes = async (): Promise<void> => {
      const extra: BacklinkItem[] = []
      const mentions: MentionItem[] = []
      const known = new Set(indexed.map((item) => item.note.path))
      const names = [target.title, ...(notes.find((n) => n.path === target.path)?.aliases ?? [])]
      const candidates = notes.filter((n) => n.folder !== 'trash')
      const live = new Set(candidates.map((n) => n.path))
      let chars = 0
      for (const [path, source] of cache) {
        if (!live.has(path)) cache.delete(path)
        else chars += source.text.length
      }

      const inspect = async (candidate: NoteMeta): Promise<void> => {
        if (candidate.path === target.path) return
        const { path, size, updatedAt } = candidate
        let source = cache.get(path)
        if (!source || source.updatedAt !== updatedAt || source.size !== size) {
          if (source) {
            chars -= source.text.length
            cache.delete(path)
          }
          try {
            const { body } = await window.zen.readNote(path)
            if (stale()) return
            source = { size, updatedAt, text: stripMarkdownForMentions(body) }
            if (!candidate.markdownHrefs) {
              source.links = extractWikilinkTargets(body)
              source.hrefs = extractMarkdownLinkHrefs(body)
            }
            if (chars + source.text.length <= MAX_MENTION_CHARS) {
              cache.set(path, source)
              chars += source.text.length
            }
          } catch {
            return
          }
        }
        if (!known.has(path) && source.links && (
          source.links.some((link) => resolveWikilinkTarget(notes, link)?.path === target.path) ||
          source.hrefs?.some((href) => resolveInternalNoteHref(path, href, notes)?.path === target.path)
        )) {
          extra.push({ note: candidate, blocks: blockAnchorsTargeting(notes, source.links, target.path) })
        }
        for (const name of names) {
          const snippet = mentionInText(source.text, name)
          if (snippet) {
            mentions.push({ note: candidate, snippet })
            break
          }
        }
      }
      let lastYield = performance.now()
      for (let i = 0; i < candidates.length; i += SCAN_BATCH) {
        if (stale()) return
        await Promise.all(candidates.slice(i, i + SCAN_BATCH).map(inspect))
        if (performance.now() - lastYield > 8) {
          await new Promise((resume) => setTimeout(resume, 0))
          lastYield = performance.now()
        }
      }
      if (!stale()) setScan({ target, extra, mentions })
    }
    // Let rapid keyboard navigation settle before doing speculative I/O.
    const timer = notes.length > SCAN_BATCH ? setTimeout(() => void scanNotes(), 100) : null
    if (timer === null) void scanNotes()
    return () => {
      cancelled = true
      if (timer !== null) clearTimeout(timer)
    }
  }, [cache, indexed, notes, target, transitioning, setConnectionPreview])

  useEffect(() => {
    return () => cancelScheduledClose()
  }, [])

  useEffect(() => {
    if (!isConnectionsFocused) return
    const next = totalRows === 0 ? 0 : Math.min(connectionsCursorIndex, totalRows - 1)
    if (next !== connectionsCursorIndex) setConnectionsCursorIndex(next)
  }, [connectionsCursorIndex, isConnectionsFocused, setConnectionsCursorIndex, totalRows])

  let rowIndex = 0

  return (
    <>
      <aside
        data-connections-panel
        onPointerLeave={scheduleClose}
        onMouseDownCapture={() => {
          cancelScheduledClose()
          setFocusedPanel('connections')
        }}
        onFocusCapture={() => {
          cancelScheduledClose()
          setFocusedPanel('connections')
        }}
        style={embedded ? undefined : { width: fitWidth ?? panelWidth }}
        className={`relative flex flex-col ${
        embedded
          ? 'min-h-0 flex-1'
          : 'shrink-0 border-l border-paper-300/70 bg-paper-50/18'
      }`}
      >
        {!embedded && <PanelResizeHandle onStart={startResize} />}
        <div className={`border-b border-paper-300/60 px-4 ${embedded ? 'py-2.5' : 'py-4'}`}>
          {!embedded && (
            <div className="text-xs font-medium uppercase tracking-[0.16em] text-ink-400">
              Connections
            </div>
          )}
          <div
            data-side-row
            className={`${embedded ? '' : 'mt-2 '}flex items-center gap-2 text-xs text-ink-500`}
          >
            <Pill section="Links From Here">
              {outgoing.resolvedItems.length +
                outgoing.attachmentItems.length +
                outgoing.missingItems.length}{' '}
              out
            </Pill>
            <Pill section="Links Here">{backlinks.length} in</Pill>
            <Pill section="Unlinked Mentions">{scanLoading ? '…' : mentions.length} mentioned</Pill>
          </div>
          {showKeyboardHints && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <ConnectionKeyHint keyLabel="j/k" label="move" />
              <ConnectionKeyHint keyLabel="↑↓" label="move" />
              <ConnectionKeyHint keyLabel="p" label="preview" />
              <ConnectionKeyHint keyLabel="↵" label="open" />
              <ConnectionKeyHint
                keyLabel="esc"
                label={isHoverPreviewFocused ? 'rail' : 'note'}
              />
            </div>
          )}
        </div>

        <div
          data-panel-scroll
          className="min-h-0 flex-1 overflow-y-auto px-3 py-3"
          onScroll={() => setConnectionPreview(null)}
        >
          <ConnectionSection
            title="Links From Here"
            subtitle="Notes, files and missing wikilinks from this page."
            empty="No linked notes yet."
          >
            {outgoing.resolvedItems.map((item) => (
              <ConnectionRow
                key={item.path}
                note={item}
                summary={excerptBesideTitle(item.title, item.excerpt) || 'No excerpt available yet.'}
                onOpen={() => openConnection(item.path)}
                onHover={(rect) => {
                  cancelScheduledClose()
                  setPreviewFromRect(item, rect)
                }}
                onLeave={scheduleClose}
                active={isConnectionsFocused && connectionsCursorIndex === rowIndex}
                rowIndex={rowIndex++}
              />
            ))}
            {outgoing.attachmentItems.map((item) => (
              <AttachmentConnectionRow
                key={item.assetPath}
                link={item}
                onOpen={() => void openNoteInTab(assetTabPath(item.assetPath))}
                active={isConnectionsFocused && connectionsCursorIndex === rowIndex}
                rowIndex={rowIndex++}
              />
            ))}
            {outgoing.missingItems.map((item) => (
              <MissingConnectionRow
                key={item.target.toLowerCase()}
                target={item.target}
                suggestedPath={item.suggestedPath}
                onCreate={() => void handleCreateMissingLink(item)}
                active={isConnectionsFocused && connectionsCursorIndex === rowIndex}
                rowIndex={rowIndex++}
              />
            ))}
            {outgoing.missingItems.length > 0 && (
              <AllUnresolvedLinksRow
                active={isConnectionsFocused && connectionsCursorIndex === rowIndex}
                rowIndex={rowIndex++}
              />
            )}
          </ConnectionSection>

          <div className="my-3 h-px bg-paper-300/60" />

          <ConnectionSection
            title="Links Here"
            subtitle="Notes already pointing at this page."
            empty={legacy && scanLoading ? 'Checking links…' : 'No backlinks yet.'}
          >
            {backlinks.map(({ note: item, blocks }) => (
              <ConnectionRow
                key={item.path}
                note={item}
                summary={
                  // The excerpt is the row's context; a block link adds to it
                  // rather than replacing it, since a note can link the page
                  // plainly and point at a block in the same breath. (#601)
                  [
                    excerptBesideTitle(item.title, item.excerpt),
                    blocks.length
                      ? `Points at ${blocks.map((id) => `^${id}`).join(', ')}`
                      : ''
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'No excerpt available yet.'
                }
                onOpen={() => openConnection(item.path)}
                onHover={(rect) => {
                  cancelScheduledClose()
                  setPreviewFromRect(item, rect)
                }}
                onLeave={scheduleClose}
                active={isConnectionsFocused && connectionsCursorIndex === rowIndex}
                rowIndex={rowIndex++}
              />
            ))}
          </ConnectionSection>

          <div className="my-3 h-px bg-paper-300/60" />

          <ConnectionSection
            title="Unlinked Mentions"
            subtitle="Notes that mention this title without linking it."
            empty={scanLoading ? 'Scanning notes…' : 'No unlinked mentions found.'}
          >
            {mentions.map((item) => (
              <ConnectionRow
                key={item.note.path}
                note={item.note}
                summary={item.snippet}
                tone="mention"
                onOpen={() => openConnection(item.note.path)}
                onHover={(rect) => {
                  cancelScheduledClose()
                  setPreviewFromRect(item.note, rect)
                }}
                onLeave={scheduleClose}
                active={isConnectionsFocused && connectionsCursorIndex === rowIndex}
                rowIndex={rowIndex++}
              />
            ))}
          </ConnectionSection>
        </div>
        {showKeyboardHints && (
          <div className="border-t border-paper-300/60 px-3 py-2 text-xs text-ink-500">
            {isHoverPreviewFocused
              ? 'Esc returns to Connections. Esc again returns to the note.'
              : 'Use p to focus the hover preview without leaving the keyboard.'}
          </div>
        )}
      </aside>
      {connectionPreview && previewNote && (
        <NoteHoverPreview
          note={previewNote}
          anchorRect={connectionPreview.anchorRect}
          placement="floating"
          interactive
          onPointerEnter={cancelScheduledClose}
          onPointerLeave={scheduleClose}
        />
      )}
    </>
  )
}

function ConnectionSection({
  title,
  subtitle,
  empty,
  children
}: {
  title: string
  subtitle: string
  empty: string
  children: React.ReactNode
}): JSX.Element {
  const items = Array.isArray(children) ? children.filter(Boolean) : children ? [children] : []

  return (
    <section data-connection-section={title}>
      <div className="px-1">
        <div className="text-sm font-semibold text-ink-900">{title}</div>
        <div className="mt-1 text-xs leading-relaxed text-ink-500">{subtitle}</div>
      </div>
      <div className="mt-3 flex flex-col gap-2">
        {items.length > 0 ? items : <EmptyState>{empty}</EmptyState>}
      </div>
    </section>
  )
}

function ConnectionRow({
  note,
  summary,
  onOpen,
  onHover,
  onLeave,
  tone = 'link',
  active,
  rowIndex
}: {
  note: NoteMeta
  summary: string
  onOpen: () => void
  onHover: (rect: DOMRect) => void
  onLeave: () => void
  tone?: 'link' | 'mention'
  active: boolean
  rowIndex: number
}): JSX.Element {
  // The cursor row keeps its styling in both modes (it is the row you
  // clicked); the chip on it names VimNav's key, so it exists only in Vim mode.
  const vimMode = useStore((s) => s.vimMode)
  return (
    <button
      type="button"
      onClick={onOpen}
      onPointerEnter={(event) => {
        // A finger down on a row means open it. The preview is for a pointer resting.
        if (event.pointerType !== 'touch') onHover(event.currentTarget.getBoundingClientRect())
      }}
      onPointerLeave={onLeave}
      data-connections-idx={rowIndex}
      data-connections-type="note"
      data-connections-path={note.path}
      className={[
        'group rounded-2xl border p-3 text-left transition-colors',
        active
          ? 'bg-accent text-white ring-2 ring-white/45'
          : tone === 'mention'
            ? 'border-paper-300/65 bg-paper-100/55 hover:border-accent/30 hover:bg-paper-100'
            : 'border-paper-300/65 bg-paper-50/80 hover:border-accent/35 hover:bg-paper-50'
      ].join(' ')}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className={['truncate text-sm font-medium', active ? 'text-white' : 'text-ink-900'].join(' ')}>
            {note.title}
          </div>
          <div className={['mt-0.5 truncate text-xs', active ? 'text-white/75' : 'text-ink-500'].join(' ')}>
            {note.path}
          </div>
        </div>
        {/* Says the row previews under a pointer, which a finger is not. */}
        <span
          data-connection-hover-chip
          className={[
            'zn-hover-only rounded-full px-2 py-1 text-2xs uppercase tracking-[0.14em]',
            active ? 'bg-white/12 text-white/80' : 'bg-paper-200/80 text-ink-500'
          ].join(' ')}
        >
          hover
        </span>
      </div>
      <div className={['mt-2 line-clamp-3 text-xs leading-5', active ? 'text-white/85' : 'text-ink-600'].join(' ')}>
        {summary}
      </div>
      {active && vimMode && (
        <div className="mt-2 flex justify-end">
          <ConnectionKeyHint keyLabel="p" label="preview" active />
        </div>
      )}
    </button>
  )
}

/**
 * A wikilink that reaches a file in the vault, an embedded image or a PDF.
 * It is neither a note to hover nor a link to create: the row opens the file
 * in its own tab. (#757)
 */
function AttachmentConnectionRow({
  link,
  onOpen,
  active,
  rowIndex
}: {
  link: AttachmentLink
  onOpen: () => void
  active: boolean
  rowIndex: number
}): JSX.Element {
  const name = link.assetPath.split('/').pop() ?? link.assetPath
  const vimMode = useStore((s) => s.vimMode)
  return (
    <button
      type="button"
      onClick={onOpen}
      data-connections-idx={rowIndex}
      data-connections-type="attachment"
      data-connections-path={link.assetPath}
      className={[
        'group rounded-2xl border p-3 text-left transition-colors',
        active
          ? 'bg-accent text-white ring-2 ring-white/45'
          : 'border-paper-300/65 bg-paper-50/80 hover:border-accent/35 hover:bg-paper-50'
      ].join(' ')}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className={['truncate text-sm font-medium', active ? 'text-white' : 'text-ink-900'].join(' ')}>
            {name}
          </div>
          <div className={['mt-0.5 truncate text-xs', active ? 'text-white/75' : 'text-ink-500'].join(' ')}>
            {link.assetPath}
          </div>
        </div>
        <span
          className={[
            'rounded-full px-2 py-1 text-2xs uppercase tracking-[0.14em]',
            active ? 'bg-white/12 text-white/80' : 'bg-paper-200/80 text-ink-500'
          ].join(' ')}
        >
          file
        </span>
      </div>
      <div className={['mt-2 line-clamp-2 text-xs leading-5', active ? 'text-white/85' : 'text-ink-600'].join(' ')}>
        A file in this vault, not a note. Click to open it.
      </div>
      {active && vimMode && (
        <div className="mt-2 flex justify-end">
          <ConnectionKeyHint keyLabel="↵" label="open" active />
        </div>
      )}
    </button>
  )
}

function MissingConnectionRow({
  target,
  suggestedPath,
  onCreate,
  active,
  rowIndex
}: {
  target: string
  suggestedPath: string
  onCreate: () => void
  active: boolean
  rowIndex: number
}): JSX.Element {
  const vimMode = useStore((s) => s.vimMode)
  return (
    <button
      type="button"
      onClick={onCreate}
      data-connections-idx={rowIndex}
      data-connections-type="missing"
      data-connections-target={target}
      data-connections-suggested-path={suggestedPath}
      className={[
        'group rounded-2xl border p-3 text-left transition-colors',
        active
          ? 'bg-accent text-white ring-2 ring-white/45'
          : 'border-amber-500/25 bg-amber-500/8 hover:border-amber-500/40 hover:bg-amber-500/12'
      ].join(' ')}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className={['truncate text-sm font-medium', active ? 'text-white' : 'text-ink-900'].join(' ')}>
            {target}
          </div>
          <div className={['mt-0.5 truncate text-xs', active ? 'text-white/75' : 'text-ink-500'].join(' ')}>
            {suggestedPath}
          </div>
        </div>
        <span
          className={[
            'rounded-full px-2 py-1 text-2xs uppercase tracking-[0.14em]',
            active ? 'bg-white/12 text-white/80' : 'bg-amber-500/12 text-amber-200'
          ].join(' ')}
        >
          create
        </span>
      </div>
      <div className={['mt-2 line-clamp-2 text-xs leading-5', active ? 'text-white/85' : 'text-ink-600'].join(' ')}>
        No note resolves this wikilink yet. Click to create it.
      </div>
      {active && vimMode && (
        <div className="mt-2 flex justify-end">
          <ConnectionKeyHint keyLabel="↵" label="create" active />
        </div>
      )}
    </button>
  )
}

function Pill({ section, children }: { section: string; children: React.ReactNode }): JSX.Element {
  return (
    <button type="button" title={section} onClick={(event) => {
      event.currentTarget.closest('aside')?.querySelector(`[data-connection-section="${section}"]`)
        ?.scrollIntoView({ block: 'start' })
    }} className="rounded-full border border-paper-300/70 bg-paper-100/85 px-2.5 py-1 tabular-nums text-ink-600 hover:bg-paper-200">
      {children}
    </button>
  )
}

function EmptyState({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <div className="rounded-2xl border border-dashed border-paper-300/75 bg-paper-100/40 px-4 py-4 text-sm text-ink-400">
      {children}
    </div>
  )
}

function ConnectionKeyHint({
  keyLabel,
  label,
  active = false
}: {
  keyLabel: string
  label: string
  active?: boolean
}): JSX.Element {
  return (
    <span
      className={[
        'pointer-events-none shrink-0 rounded-md border px-1.5 py-0.5 text-2xs leading-none',
        active
          ? 'border-white/25 bg-white/12 text-white/80'
          : 'border-paper-300/70 bg-paper-100/75 text-ink-500'
      ].join(' ')}
    >
      <span className="font-mono text-2xs">{keyLabel}</span>
      <span className="ml-1">{label}</span>
    </span>
  )
}

/**
 * Under a note's missing links: the way to every missing link in the vault,
 * the Unresolved Links view. A row like the others so `j`/`k` reach it.
 */
function AllUnresolvedLinksRow({
  active,
  rowIndex
}: {
  active: boolean
  rowIndex: number
}): JSX.Element {
  const openUnresolvedLinksView = useStore((s) => s.openUnresolvedLinksView)
  return (
    <button
      type="button"
      onClick={() => void openUnresolvedLinksView()}
      data-connections-idx={rowIndex}
      data-connections-type="unresolved-all"
      className={[
        'rounded-xl px-3 py-2 text-left text-xs transition-colors',
        active ? 'bg-accent text-white' : 'text-ink-500 hover:bg-paper-200/60 hover:text-ink-900'
      ].join(' ')}
    >
      All unresolved links in the vault →
    </button>
  )
}
