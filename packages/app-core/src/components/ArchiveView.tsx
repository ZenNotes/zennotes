import { runNoteLifecycleAction } from '../lib/note-lifecycle-actions'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ContextMenuItem } from './ContextMenu'
import type { NoteMeta } from '@shared/ipc'
import { isArchiveViewActive, useStore } from '../store'
import {
  ArchiveIcon,
  ArrowUpRightIcon,
  ChevronRightIcon,
  DatabaseIcon,
  TrashIcon
} from './icons'
import { resolveFolderIconOption } from './FolderIcons'
import { CollectionViewHeader } from './CollectionViewHeader'
import { ContextMenu } from './ContextMenu'
import { buildMoveNotePrompt, moveNoteVocabulary, parseMoveNoteTarget } from '../lib/move-note'
import { promptApp } from '../lib/prompt-requests'
import { advanceSequence, getKeymapBinding, type KeymapId } from '../lib/keymaps'
import {
  listViewBindingMatches,
  listViewKey,
  listViewSequencesLive,
  listViewYieldsKey
} from '../lib/list-view-keys'
import { resolveSystemFolderLabels } from '../lib/system-folder-labels'
import { isAppOverlayOpen } from '../lib/overlay-open'
import { excerptBesideTitle } from '../lib/note-excerpt'
import { buildArchiveRows, type ArchiveRow } from '../lib/archive-rows'
import { canMoveFolders, runFolderMove } from '../lib/folder-move'
import { vaultRelativeFolderPath } from '../lib/vault-layout'
import { csvPathForFormDir } from '@shared/databases'

type ArchiveFolderRow = Extract<ArchiveRow, { kind: 'folder' }>

// Which folders are open, kept while the app runs: opening a note replaces
// this view, and coming back should find it as it was left.
const openFoldersByVault = new Map<string, ReadonlySet<string>>()
const NONE_OPEN: ReadonlySet<string> = new Set()

// Every action this view answers, so a chord bound to one reaches it.
const ARCHIVE_VIEW_ACTIONS: readonly KeymapId[] = [
  'nav.filter',
  'nav.contextMenu',
  'nav.moveDown',
  'nav.moveUp',
  'nav.jumpBottom',
  'nav.jumpTop',
  'nav.openResult',
  'nav.unarchive',
  'nav.delete'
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

export function ArchiveView(): JSX.Element {
  const vault = useStore((s) => s.vault)
  const notes = useStore((s) => s.notes)
  const folders = useStore((s) => s.folders)
  const refreshNotes = useStore((s) => s.refreshNotes)
  const selectNote = useStore((s) => s.selectNote)
  const closeActiveNote = useStore((s) => s.closeActiveNote)
  const openNoteInTab = useStore((s) => s.openNoteInTab)
  const moveNote = useStore((s) => s.moveNote)
  const tabsEnabled = useStore((s) => s.tabsEnabled)
  const selectedPath = useStore((s) => s.selectedPath)
  const renameNote = useStore((s) => s.renameNote)
  const keymapOverrides = useStore((s) => s.keymapOverrides)
  const vimMode = useStore((s) => s.vimMode)
  const setFocusedPanel = useStore((s) => s.setFocusedPanel)
  const systemFolderLabels = useStore((s) => s.systemFolderLabels)
  const vaultSettings = useStore((s) => s.vaultSettings)
  const workspaceMode = useStore((s) => s.workspaceMode)
  const amActive = useStore(isArchiveViewActive)
  const folderLabels = useMemo(
    () => resolveSystemFolderLabels(systemFolderLabels),
    [systemFolderLabels]
  )
  const canRevealInFileManager =
    window.zen.getAppInfo().runtime === 'desktop' && workspaceMode !== 'remote'
  const absolutePathLabel =
    workspaceMode === 'remote' ? 'Copy Server Path' : 'Copy Absolute Path'

  const [filter, setFilter] = useState('')
  const [cursorIndex, setCursorIndex] = useState(0)
  const [menu, setMenu] = useState<{ x: number; y: number; key: string } | null>(null)
  const assetFiles = useStore((s) => s.assetFiles)
  const moveFolderToArea = useStore((s) => s.moveFolderToArea)
  const openDatabase = useStore((s) => s.openDatabase)
  const foldersMovable = useStore(canMoveFolders)
  const vaultRoot = vault?.root ?? ''
  const [openFolders, setOpenFolders] = useState(() => openFoldersByVault.get(vaultRoot) ?? NONE_OPEN)
  useEffect(() => setOpenFolders(openFoldersByVault.get(vaultRoot) ?? NONE_OPEN), [vaultRoot])
  const filterRef = useRef<HTMLInputElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const gPending = useRef(0)
  const gTimer = useRef<ReturnType<typeof setTimeout>>()

  const archived = useMemo(
    () =>
      notes
        .filter((note) => note.folder === 'archive')
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [notes]
  )

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return archived
    return archived.filter(
      (note) =>
        note.title.toLowerCase().includes(q) ||
        note.excerpt.toLowerCase().includes(q) ||
        note.path.toLowerCase().includes(q)
    )
  }, [archived, filter])

  // A filter looks through every archived note, in closed folders too.
  const rows = useMemo<ArchiveRow[]>(
    () =>
      filter.trim()
        ? filtered.map((note) => ({ kind: 'note', key: note.path, note }))
        : buildArchiveRows({
            notes: archived,
            folders,
            assetPaths: assetFiles.map((asset) => asset.path),
            settings: vaultSettings,
            openFolders
          }),
    [archived, assetFiles, filter, filtered, folders, openFolders, vaultSettings]
  )

  const safeCursor = Math.min(cursorIndex, Math.max(0, rows.length - 1))
  const currentRow = rows[safeCursor] ?? null
  const current = currentRow?.kind === 'note' ? currentRow.note : null

  const toggleFolder = useCallback(
    (subpath: string) => {
      setOpenFolders((prev) => {
        const next = new Set(prev)
        if (!next.delete(subpath)) next.add(subpath)
        openFoldersByVault.set(vaultRoot, next)
        return next
      })
    },
    [vaultRoot]
  )

  const activateFolder = useCallback(
    (row: ArchiveFolderRow) => {
      if (!row.isDatabase) return toggleFolder(row.subpath)
      void openDatabase(
        csvPathForFormDir(vaultRelativeFolderPath('archive', row.subpath, vaultSettings))
      )
    },
    [openDatabase, toggleFolder, vaultSettings]
  )

  const unarchiveFolder = useCallback(
    async (row: ArchiveFolderRow) => {
      if (foldersMovable)
        await runFolderMove(moveFolderToArea, [{ folder: 'archive', subpath: row.subpath }], 'inbox')
    },
    [foldersMovable, moveFolderToArea]
  )

  useEffect(() => {
    if (safeCursor !== cursorIndex) setCursorIndex(safeCursor)
  }, [cursorIndex, safeCursor])

  useEffect(() => {
    if (!currentRow) return
    const el = rootRef.current?.querySelector<HTMLElement>(
      `[data-archive-row="${cssEscape(currentRow.key)}"]`
    )
    el?.scrollIntoView({ block: 'nearest' })
  }, [currentRow])

  const openNote = useCallback(
    async (path: string) => {
      await selectNote(path)
      useStore.getState().setFocusedPanel('editor')
      requestAnimationFrame(() => useStore.getState().editorViewRef?.focus())
    },
    [selectNote]
  )

  const unarchiveNote = useCallback(
    async (note: NoteMeta) => {
      await runNoteLifecycleAction(note.path, 'restore')
    },
    [refreshNotes]
  )

  const moveNoteToTrash = useCallback(
    async (note: NoteMeta) => {
      await runNoteLifecycleAction(note.path, 'trash')
    },
    [refreshNotes]
  )

  const openMenuForCurrent = useCallback(() => {
    if (!currentRow) return
    const el = rootRef.current?.querySelector<HTMLElement>(
      `[data-archive-row="${cssEscape(currentRow.key)}"]`
    )
    if (!el) return
    const rect = el.getBoundingClientRect()
    setMenu({
      key: currentRow.key,
      x: Math.min(window.innerWidth - 12, Math.max(12, rect.left + Math.min(rect.width * 0.45, 240))),
      y: Math.min(window.innerHeight - 12, Math.max(12, rect.top + rect.height / 2))
    })
  }, [currentRow])

  const menuItems = useMemo<ContextMenuItem[]>(() => {
    if (!menu) return []
    const row = rows.find((item) => item.key === menu.key)
    if (row?.kind === 'folder') {
      const relPath = vaultRelativeFolderPath('archive', row.subpath, vaultSettings)
      const folderItems: ContextMenuItem[] = [
        {
          label: row.isDatabase ? 'Open database' : row.open ? 'Close folder' : 'Open folder',
          onSelect: async () => activateFolder(row)
        },
        {
          label: 'Copy Path',
          onSelect: async () => {
            window.zen.clipboardWriteText(relPath)
          }
        }
      ]
      if (canRevealInFileManager) {
        folderItems.push({
          label: 'Reveal in File Manager',
          onSelect: async () => {
            await window.zen.revealFolder('archive', row.subpath)
          }
        })
      }
      if (foldersMovable) {
        folderItems.push(
          { kind: 'separator' },
          {
            label: `Move to ${folderLabels.inbox}`,
            onSelect: () => unarchiveFolder(row)
          }
        )
      }
      return folderItems
    }
    const note = notes.find((item) => item.path === menu.key)
    if (!note) return []

    const items: ContextMenuItem[] = [
      {
        label: 'Open',
        onSelect: async () => {
          await openNote(note.path)
        }
      }
    ]

    if (tabsEnabled) {
      items.push({
        label: 'Open in New Tab',
        onSelect: async () => {
          await openNoteInTab(note.path)
        }
      })
    }

    items.push({
      label: 'Rename…',
      onSelect: async () => {
        const next = await promptApp({
          title: 'Rename note',
          initialValue: note.title,
          okLabel: 'Rename',
          validate: (value) => {
            if (/[\\/]/.test(value)) return 'Title cannot contain / or \\'
            return null
          }
        })
        if (!next || next === note.title) return
        await renameNote(note.path, next)
      }
    })
    items.push({
      label: 'Move…',
      onSelect: async () => {
        const vocabulary = moveNoteVocabulary(vaultSettings, systemFolderLabels, folders)
        const target = await promptApp(buildMoveNotePrompt(note, folders, vocabulary))
        // Empty is an answer (the notes root); only null is the Cancel.
        if (target === null) return
        const dest = parseMoveNoteTarget(target, vocabulary)
        await moveNote(note.path, dest.folder, dest.subpath)
      }
    })
    items.push({
      label: 'Duplicate',
      onSelect: async () => {
        const meta = await window.zen.duplicateNote(note.path)
        await refreshNotes()
        await selectNote(meta.path)
      }
    })
    items.push({
      label: 'Copy as Wikilink',
      onSelect: async () => {
        window.zen.clipboardWriteText(`[[${note.title}]]`)
      }
    })
    items.push({
      label: 'Copy Path',
      onSelect: async () => {
        window.zen.clipboardWriteText(note.path)
      }
    })
    items.push({
      label: absolutePathLabel,
      onSelect: async () => {
        const root = vault?.root ?? ''
        const sep = root.includes('\\') ? '\\' : '/'
        const abs = [root.replace(/[\\/]+$/, ''), ...note.path.split('/').filter(Boolean)].join(sep)
        window.zen.clipboardWriteText(abs)
      }
    })
    items.push({
      label: 'Open in Floating Window',
      onSelect: async () => {
        await window.zen.openNoteWindow(note.path)
      }
    })
    if (canRevealInFileManager) {
      items.push({
        label: 'Reveal in File Manager',
        onSelect: async () => {
          await window.zen.revealNote(note.path)
        }
      })
    }
    items.push({ kind: 'separator' })
    items.push({
      label: `Move to ${folderLabels.inbox}`,
      onSelect: async () => {
        await runNoteLifecycleAction(note.path, 'restore')
      }
    })
    items.push({
      label: `Move to ${folderLabels.trash}`,
      danger: true,
      onSelect: async () => {
        await runNoteLifecycleAction(note.path, 'trash')
      }
    })

    return items
  }, [
    activateFolder,
    folders,
    foldersMovable,
    menu,
    moveNote,
    rows,
    unarchiveFolder,
    vaultSettings,
    notes,
    openNote,
    openNoteInTab,
    prompt,
    refreshNotes,
    renameNote,
    selectNote,
    selectedPath,
    tabsEnabled,
    canRevealInFileManager,
    absolutePathLabel,
    vault?.root,
    folderLabels.inbox,
    folderLabels.trash
  ])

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
      if (listViewYieldsKey(e, overrides, ARCHIVE_VIEW_ACTIONS, vimMode)) return

      const key = listViewKey(e)
      // When Vim mode is off, the single-key Vim shortcuts (j/k/x/d/gg/G/o/r//…)
      // are disabled: only arrows/Enter/Escape navigate, plus any action the
      // user bound to a chord. (songgenqing report)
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

      if (seq('nav.contextMenu') && currentRow) {
        consume()
        openMenuForCurrent()
        return
      }

      if (seq('nav.moveDown') || key === 'ArrowDown') {
        consume()
        setCursorIndex((i) => Math.max(0, Math.min(rows.length - 1, i + 1)))
        return
      }
      if (seq('nav.moveUp') || key === 'ArrowUp') {
        consume()
        setCursorIndex((i) => Math.max(0, Math.min(rows.length - 1, i - 1)))
        return
      }
      if (seq('nav.jumpBottom')) {
        consume()
        setCursorIndex(rows.length - 1)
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
      if ((key === 'Enter' || seq('nav.openResult')) && currentRow) {
        consume()
        if (currentRow.kind === 'folder') activateFolder(currentRow)
        else void openNote(currentRow.note.path)
        return
      }
      if (seq('nav.unarchive') && currentRow) {
        consume()
        if (currentRow.kind === 'folder') void unarchiveFolder(currentRow)
        else void unarchiveNote(currentRow.note)
        return
      }
      if ((seq('nav.delete') || (vimMode && key === 'd')) && current) {
        consume()
        void moveNoteToTrash(current)
      }
    }

    window.addEventListener('keydown', handler, true)
    return () => {
      if (gTimer.current) clearTimeout(gTimer.current)
      window.removeEventListener('keydown', handler, true)
    }
  }, [
    amActive,
    closeActiveNote,
    activateFolder,
    current,
    currentRow,
    filter,
    rows.length,
    unarchiveFolder,
    keymapOverrides,
    vimMode,
    moveNoteToTrash,
    openMenuForCurrent,
    openNote,
    unarchiveNote
  ])

  return (
    <Fragment>
      <div
        data-preview-scroll
        tabIndex={0}
        onMouseDownCapture={() => setFocusedPanel('editor')}
        onFocusCapture={() => setFocusedPanel('editor')}
        className="min-h-0 min-w-0 flex-1 overflow-y-auto outline-none"
      >
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-6 py-6">
          <CollectionViewHeader
            badge={folderLabels.archive}
            badgeIcon={<ArchiveIcon width={13} height={13} />}
            title={folderLabels.archive}
            description={`Review archived notes in one place and move anything active back into ${folderLabels.inbox} when needed.`}
            count={archived.length}
            filter={filter}
            onFilterChange={setFilter}
            filterPlaceholder="Filter archived notes…"
            inputRef={filterRef}
          />

          <section
            ref={rootRef}
            className="overflow-hidden rounded-3xl border border-paper-300/70 bg-paper-50/34 shadow-[0_12px_42px_rgba(15,23,42,0.06)]"
          >
            {rows.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-paper-300/70 bg-paper-100/85 text-ink-500">
                  <ArchiveIcon width={24} height={24} />
                </div>
                <div className="text-lg font-medium text-ink-900">
                  {archived.length === 0
                    ? `${folderLabels.archive} is empty.`
                    : `No ${folderLabels.archive.toLowerCase()} notes match that filter.`}
                </div>
                <div className="max-w-xl text-sm leading-7 text-ink-500">
                  {archived.length === 0
                    ? `${folderLabels.archive} is for notes you want to keep around without leaving them in the active workspace.`
                    : 'Try a different title, path, or excerpt fragment.'}
                </div>
              </div>
            ) : (
              <div className="divide-y divide-paper-300/60">
                {rows.map((row, index) => {
                  const active = index === safeCursor
                  if (row.kind === 'folder') {
                    return (
                      <div
                        key={row.key}
                        role="button"
                        tabIndex={-1}
                        aria-expanded={row.isDatabase ? undefined : row.open}
                        data-archive-row={row.key}
                        onMouseMove={() => setCursorIndex(index)}
                        onClick={() => activateFolder(row)}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          setCursorIndex(index)
                          setMenu({ x: e.clientX, y: e.clientY, key: row.key })
                        }}
                        className={[
                          'group flex w-full items-center gap-3 px-4 py-3 text-left transition-colors',
                          active ? 'bg-paper-200/80' : 'hover:bg-paper-100/80'
                        ].join(' ')}
                      >
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-paper-300/70 bg-paper-100/85 text-ink-500">
                          {row.isDatabase ? (
                            <DatabaseIcon width={15} height={15} />
                          ) : (
                            resolveFolderIconOption('archive', row.subpath, vaultSettings.folderIcons).icon
                          )}
                        </div>
                        <span className="min-w-0 truncate text-sm font-medium text-ink-900">
                          {row.label}
                        </span>
                        {row.count > 0 && (
                          <span className="shrink-0 text-xs text-ink-500">{row.count}</span>
                        )}
                        {!row.isDatabase && (
                          <ChevronRightIcon
                            width={13}
                            height={13}
                            className={`shrink-0 text-ink-500 transition-transform ${row.open ? 'rotate-90' : ''}`}
                          />
                        )}
                        {foldersMovable && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              void unarchiveFolder(row)
                            }}
                            className="zn-hover-reveal ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-paper-100/85 px-2.5 py-1 text-xs font-medium text-ink-700 opacity-100 transition-[color,background-color,opacity] hover:bg-paper-200 hover:text-ink-900 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                          >
                            <ArrowUpRightIcon width={13} height={13} />
                            Unarchive
                          </button>
                        )}
                      </div>
                    )
                  }
                  const note = row.note
                  return (
                  <div
                    key={note.path}
                    role="button"
                    tabIndex={-1}
                    data-archive-row={note.path}
                      onMouseMove={() => setCursorIndex(index)}
                      onClick={() => void openNote(note.path)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      setCursorIndex(index)
                      setMenu({ x: e.clientX, y: e.clientY, key: note.path })
                    }}
                    className={[
                      'group flex w-full items-start gap-3 px-4 py-3 text-left transition-colors',
                      active ? 'bg-paper-200/80' : 'hover:bg-paper-100/80'
                    ].join(' ')}
                  >
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-paper-300/70 bg-paper-100/85 text-ink-500">
                      <ArchiveIcon width={15} height={15} />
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
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          void unarchiveNote(note)
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-paper-100/85 px-2.5 py-1 text-xs font-medium text-ink-700 transition-colors hover:bg-paper-200 hover:text-ink-900"
                      >
                        <ArrowUpRightIcon width={13} height={13} />
                        Unarchive
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          void moveNoteToTrash(note)
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-red-500/10 px-2.5 py-1 text-xs font-medium text-[rgb(var(--z-red))] transition-colors hover:bg-red-500/16"
                      >
                        <TrashIcon width={13} height={13} />
                        Trash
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
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItems}
          onClose={() => setMenu(null)}
        />
      )}
    </Fragment>
  )
}
