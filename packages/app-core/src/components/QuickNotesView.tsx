import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isQuickNotesViewActive, useStore } from '../store'
import { ArrowUpRightIcon, DatabaseIcon, PlusIcon, ZapIcon } from './icons'
import { CollectionViewHeader } from './CollectionViewHeader'
import { resolveQuickNoteTitle } from '../lib/quick-note-title'
import { advanceSequence, getKeymapBinding, type KeymapId } from '../lib/keymaps'
import {
  listViewBindingMatches,
  listViewKey,
  listViewSequencesLive,
  listViewYieldsKey
} from '../lib/list-view-keys'
import { getSystemFolderLabel } from '../lib/system-folder-labels'
import { isAppOverlayOpen } from '../lib/overlay-open'
import { excerptBesideTitle } from '../lib/note-excerpt'
import { listDatabaseLinkTargets } from '../lib/database-links'

// Every action this view answers, so a chord bound to one reaches it.
const QUICK_NOTES_VIEW_ACTIONS: readonly KeymapId[] = [
  'nav.filter',
  'nav.newQuickNote',
  'nav.moveDown',
  'nav.moveUp',
  'nav.jumpBottom',
  'nav.jumpTop',
  'nav.openResult'
]

function formatDate(ms: number): string {
  const d = new Date(ms)
  const now = new Date()
  const sameYear = d.getFullYear() === now.getFullYear()
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: sameYear ? undefined : 'numeric'
  })
}

function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value)
  return value.replace(/["\\]/g, '\\$&')
}

export function QuickNotesView(): JSX.Element {
  const notes = useStore((s) => s.notes)
  const folders = useStore((s) => s.folders)
  const vaultSettings = useStore((s) => s.vaultSettings)
  const showQuickAccess = useStore((s) => s.showQuickAccess)
  const openDatabase = useStore((s) => s.openDatabase)
  const selectNote = useStore((s) => s.selectNote)
  const closeActiveNote = useStore((s) => s.closeActiveNote)
  const createAndOpen = useStore((s) => s.createAndOpen)
  const quickNoteDateTitle = useStore((s) => s.quickNoteDateTitle)
  const quickNoteTitlePrefix = useStore((s) => s.quickNoteTitlePrefix)
  const keymapOverrides = useStore((s) => s.keymapOverrides)
  const vimMode = useStore((s) => s.vimMode)
  const setFocusedPanel = useStore((s) => s.setFocusedPanel)
  const systemFolderLabels = useStore((s) => s.systemFolderLabels)
  const amActive = useStore(isQuickNotesViewActive)
  const quickLabel = getSystemFolderLabel('quick', systemFolderLabels)

  const [filter, setFilter] = useState('')
  const [cursorIndex, setCursorIndex] = useState(0)
  const filterRef = useRef<HTMLInputElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const gPending = useRef(0)
  const gTimer = useRef<ReturnType<typeof setTimeout>>()

  const quickNotes = useMemo(
    () =>
      notes
        .filter((note) => note.folder === 'quick')
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [notes]
  )

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return quickNotes
    return quickNotes.filter(
      (note) =>
        note.title.toLowerCase().includes(q) ||
        note.excerpt.toLowerCase().includes(q) ||
        note.path.toLowerCase().includes(q)
    )
  }, [quickNotes, filter])

  // A database kept in Quick Notes opens from its sidebar row. With Quick access
  // hidden it has none, so it is listed here, above the notes (#1217).
  const databases = useMemo(
    () =>
      showQuickAccess
        ? []
        : listDatabaseLinkTargets(
            folders.filter((entry) => entry.folder === 'quick'),
            vaultSettings
          ).sort((a, b) => a.title.localeCompare(b.title)),
    [folders, showQuickAccess, vaultSettings]
  )
  const shownDatabases = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return databases.filter(
      (db) => db.title.toLowerCase().includes(q) || db.csvPath.toLowerCase().includes(q)
    )
  }, [databases, filter])
  const total = databases.length + quickNotes.length
  const rowPaths = useMemo(
    () => [...shownDatabases.map((db) => db.csvPath), ...filtered.map((note) => note.path)],
    [filtered, shownDatabases]
  )

  const safeCursor = Math.min(cursorIndex, Math.max(0, rowPaths.length - 1))
  const current = rowPaths[safeCursor] ?? null

  useEffect(() => {
    if (safeCursor !== cursorIndex) setCursorIndex(safeCursor)
  }, [cursorIndex, safeCursor])

  useEffect(() => {
    if (!current) return
    const el = rootRef.current?.querySelector<HTMLElement>(
      `[data-quick-row="${cssEscape(current)}"]`
    )
    el?.scrollIntoView({ block: 'nearest' })
  }, [current])

  const openNote = useCallback(
    async (path: string) => {
      await selectNote(path)
      useStore.getState().setFocusedPanel('editor')
      requestAnimationFrame(() => useStore.getState().editorViewRef?.focus())
    },
    [selectNote]
  )
  const openRow = useCallback(
    (path: string) => {
      if (!databases.some((db) => db.csvPath === path)) return void openNote(path)
      setFocusedPanel('editor')
      void openDatabase(path)
    },
    [databases, openDatabase, openNote, setFocusedPanel]
  )

  const createQuickNote = useCallback(async () => {
    const title = resolveQuickNoteTitle(
      useStore.getState().notes,
      quickNoteDateTitle,
      quickNoteTitlePrefix
    )
    await createAndOpen('quick', '', { title, focusTitle: true })
  }, [createAndOpen, quickNoteDateTitle, quickNoteTitlePrefix])

  useEffect(() => {
    if (!amActive) return
    const handler = (e: KeyboardEvent): void => {
      // A modal/menu owns the keyboard while open — don't fire list shortcuts
      // through it. (songgenqing report)
      if (isAppOverlayOpen()) return
      const active = document.activeElement as HTMLElement | null
      if (active) {
        const tag = active.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || active.isContentEditable) return
      }
      const overrides = keymapOverrides
      // A chord gets through only as the key of one of this view's actions,
      // and never past a global shortcut (#972, lib/list-view-keys.ts).
      if (listViewYieldsKey(e, overrides, QUICK_NOTES_VIEW_ACTIONS, vimMode)) return

      const key = listViewKey(e)
      // When Vim mode is off, the single-key Vim shortcuts (j/k/gg/G/o//…) are
      // disabled: only arrows/Enter/Escape navigate, plus any action the user
      // bound to a chord. (songgenqing report)
      const seq = (id: KeymapId): boolean => listViewBindingMatches(e, overrides, id, vimMode)
      const consume = (): void => {
        e.preventDefault()
        e.stopImmediatePropagation()
      }

      if (key === 'Escape') {
        if (filter) {
          consume()
          setFilter('')
          return
        }
        consume()
        void closeActiveNote()
        return
      }

      if (seq('nav.filter')) {
        consume()
        filterRef.current?.focus()
        filterRef.current?.select()
        return
      }

      if (seq('nav.newQuickNote')) {
        consume()
        void createQuickNote()
        return
      }

      if (seq('nav.moveDown') || key === 'ArrowDown') {
        consume()
        setCursorIndex((i) => Math.max(0, Math.min(rowPaths.length - 1, i + 1)))
        return
      }
      if (seq('nav.moveUp') || key === 'ArrowUp') {
        consume()
        setCursorIndex((i) => Math.max(0, Math.min(rowPaths.length - 1, i - 1)))
        return
      }
      if (seq('nav.jumpBottom')) {
        consume()
        setCursorIndex(rowPaths.length - 1)
        return
      }
      if (
        listViewSequencesLive(e, vimMode) &&
        advanceSequence(
          e,
          getKeymapBinding(overrides, 'nav.jumpTop'),
          gPending,
          gTimer,
          () => setCursorIndex(0),
          consume,
          500
        )
      ) {
        return
      }
      if ((key === 'Enter' || seq('nav.openResult')) && current) {
        consume()
        openRow(current)
      }
    }

    window.addEventListener('keydown', handler, true)
    return () => {
      if (gTimer.current) clearTimeout(gTimer.current)
      window.removeEventListener('keydown', handler, true)
    }
  }, [amActive, closeActiveNote, createQuickNote, current, filter, rowPaths.length, keymapOverrides, vimMode, openRow])

  return (
    <div
      data-preview-scroll
      tabIndex={0}
      onMouseDownCapture={() => setFocusedPanel('editor')}
      onFocusCapture={() => setFocusedPanel('editor')}
      className="min-h-0 min-w-0 flex-1 overflow-y-auto outline-none"
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-6 py-6">
        <CollectionViewHeader
          badge="Capture"
          badgeIcon={<ZapIcon width={13} height={13} />}
          title={quickLabel}
          description="Browse quick captures, filter by title or path, and jump straight into the one you want."
          count={quickNotes.length}
          filter={filter}
          onFilterChange={setFilter}
          filterPlaceholder="Filter quick notes…"
          inputRef={filterRef}
          actions={
            <button
              type="button"
              onClick={() => void createQuickNote()}
              className="inline-flex items-center gap-2 rounded-lg bg-accent px-3 py-2 text-xs font-medium text-white transition-colors hover:opacity-95"
            >
              <PlusIcon width={15} height={15} />
              New Note
            </button>
          }
        />

        <section
          ref={rootRef}
          className="overflow-hidden rounded-3xl border border-paper-300/70 bg-paper-50/34 shadow-[0_12px_42px_rgba(15,23,42,0.06)]"
        >
          {rowPaths.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-paper-300/70 bg-paper-100/85 text-ink-500">
                <ZapIcon width={24} height={24} />
              </div>
              <div className="text-lg font-medium text-ink-900">
                {total === 0
                  ? `No ${quickLabel} yet.`
                  : `No ${quickLabel.toLowerCase()} match that filter.`}
              </div>
              <div className="max-w-xl text-sm leading-7 text-ink-500">
                {total === 0
                  ? `${quickLabel} are for fast capture. Create a note and it will show up here immediately.`
                  : 'Try a different title, path, or excerpt fragment.'}
              </div>
            </div>
          ) : (
            <div className="divide-y divide-paper-300/60">
              {shownDatabases.map((db, index) => (
                <div
                  key={db.csvPath}
                  role="button"
                  tabIndex={-1}
                  data-quick-row={db.csvPath}
                  onMouseMove={() => setCursorIndex(index)}
                  onClick={() => openRow(db.csvPath)}
                  className={[
                    'flex w-full items-center gap-3 px-4 py-3 text-left transition-colors',
                    index === safeCursor ? 'bg-paper-200/80' : 'hover:bg-paper-100/80'
                  ].join(' ')}
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-paper-300/70 bg-paper-100/85 text-ink-500">
                    <DatabaseIcon width={15} height={15} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-ink-900">{db.title}</div>
                    <div className="mt-0.5 truncate text-xs text-ink-500">Database</div>
                  </div>
                </div>
              ))}
              {filtered.map((note, noteIndex) => {
                const index = shownDatabases.length + noteIndex
                const active = index === safeCursor
                return (
                  <div
                    key={note.path}
                    role="button"
                    tabIndex={-1}
                    data-quick-row={note.path}
                    onMouseMove={() => setCursorIndex(index)}
                    onClick={() => void openNote(note.path)}
                    className={[
                      'group flex w-full items-start gap-3 px-4 py-3 text-left transition-colors',
                      active ? 'bg-paper-200/80' : 'hover:bg-paper-100/80'
                    ].join(' ')}
                  >
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-paper-300/70 bg-paper-100/85 text-ink-500">
                      <ZapIcon width={15} height={15} />
                    </div>
                    <div className="min-w-0 flex-1 pt-0.5">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        <span className="truncate text-sm font-medium text-ink-900">{note.title}</span>
                        <span className="text-xs uppercase tracking-[0.16em] text-ink-500">
                          {formatDate(note.updatedAt)}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-xs text-ink-500">{note.path}</div>
                      <div className="mt-1 line-clamp-1 text-sm leading-5 text-ink-600">
                        {excerptBesideTitle(note.title, note.excerpt) || 'Empty note'}
                      </div>
                    </div>
                    <div className="zn-hover-reveal flex shrink-0 items-center gap-1.5 self-center opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          void openNote(note.path)
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-paper-100/85 px-2.5 py-1 text-xs font-medium text-ink-700 transition-colors hover:bg-paper-200 hover:text-ink-900"
                      >
                        <ArrowUpRightIcon width={13} height={13} />
                        Open
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
