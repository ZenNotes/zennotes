import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { TAGS_TAB_PATH } from '@shared/tags'
import { resolveTemplateFolder } from '@shared/template-folder'
import { isTagsViewActive, useStore } from '../store'
import { countVaultTags } from '../lib/tags'
import { buildTagsPanelRows, type TagsPanelRow } from '../lib/tags-panel-rows'
import { allLeaves } from '../lib/pane-layout'
import { resolveTypstPreambleFolder } from '../lib/typst-preamble'
import { isImeComposing } from '../lib/ime'
import { ContextMenu } from './ContextMenu'
import { CheckIcon, ChevronRightIcon, SearchIcon } from './icons'
import { tagMenuItems } from './tag-menu-items'

const EDGE = 8

function tagsTabOpen(): boolean {
  return allLeaves(useStore.getState().paneLayout).some((leaf) => leaf.tabs.includes(TAGS_TAB_PATH))
}

/** Where the panel hangs: what opened it, else the sidebar's Tags icon, else
 *  the corner that icon would be in. */
function panelPosition(anchor: { left: number; top: number; bottom: number } | null): {
  left: number
  top?: number
  bottom?: number
} {
  const at =
    anchor ?? document.querySelector('[data-sidebar-type="tags"]')?.getBoundingClientRect() ?? null
  if (!at) return { left: EDGE, bottom: 48 }
  const left = Math.max(EDGE, Math.min(at.left, window.innerWidth - 256 - EDGE))
  return at.top > window.innerHeight / 2
    ? { left, bottom: window.innerHeight - at.top + 6 }
    : { left, top: at.bottom + 6 }
}

/**
 * Every tag of the vault in a panel that floats over the page: find one, pick
 * one or several, and the Tags view follows. A list this long as a sidebar
 * section pushed the notes away.
 *
 * It wears `data-ctx-menu`, so the views' and Vim's global keys stand down
 * while it is open, as they do for a menu.
 */
export function TagsPanel(): JSX.Element {
  const notes = useStore((s) => s.notes)
  const activeNote = useStore((s) => s.activeNote)
  const preambleFolder = useStore((s) =>
    resolveTypstPreambleFolder(s.vaultSettings?.typstPreambles?.folder)
  )
  const templateFolder = useStore((s) => resolveTemplateFolder(s.vaultSettings))
  const nestedTags = useStore((s) => s.nestedTags)
  const collapsedTagNodes = useStore((s) => s.collapsedTagNodes)
  const toggleCollapseTagNode = useStore((s) => s.toggleCollapseTagNode)
  const selectedTags = useStore((s) => s.selectedTags)
  const vimMode = useStore((s) => s.vimMode)
  const anchor = useStore((s) => s.tagsPanelAnchor)
  const close = useStore((s) => s.closeTagsPanel)

  // A selection outlives a Tags tab closed with ⌘W, and means nothing then.
  const pageOpen = useStore((s) =>
    allLeaves(s.paneLayout).some((leaf) => leaf.tabs.includes(TAGS_TAB_PATH))
  )
  const picked = useMemo(() => new Set(pageOpen ? selectedTags : []), [pageOpen, selectedTags])
  const [raised] = useState(() => (tagsTabOpen() ? useStore.getState().selectedTags : []))
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const [menu, setMenu] = useState<{ x: number; y: number; tag: string } | null>(null)
  const [position] = useState(() => panelPosition(anchor))

  const rootRef = useRef<HTMLDivElement>(null)
  const findRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const restoreFocusRef = useRef<HTMLElement | null>(null)
  /** Set by the first pick: from then on the Tags view is where the work is. */
  const pickedRef = useRef(false)

  const tags = useMemo(
    () =>
      [...countVaultTags(notes, activeNote, preambleFolder, templateFolder).entries()].sort((a, b) =>
        a[0].localeCompare(b[0])
      ),
    [notes, activeNote, preambleFolder, templateFolder]
  )
  const collapsed = useMemo(() => new Set(collapsedTagNodes), [collapsedTagNodes])
  const rows = useMemo(
    () => buildTagsPanelRows({ tags, nested: nestedTags, collapsed, raised, query }),
    [tags, nestedTags, collapsed, raised, query]
  )
  const cursorIndex = Math.min(cursor, Math.max(0, rows.length - 1))
  const lastRaised = rows.reduce((last, row, i) => (row.raised ? i : last), -1)

  // As in a menu with a find field: with Vim on the list has the keyboard, so
  // j and k move and `/` finds; with it off every letter goes to the field.
  const focusPanel = useCallback(() => {
    const target = useStore.getState().vimMode ? rootRef.current : findRef.current
    target?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    restoreFocusRef.current = document.activeElement as HTMLElement | null
    focusPanel()
    const id = requestAnimationFrame(() => {
      if (!rootRef.current?.contains(document.activeElement)) focusPanel()
    })
    return () => cancelAnimationFrame(id)
  }, [focusPanel])

  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Element | null
      // The icon that opened it closes it itself, and a tag's own menu is
      // part of the panel.
      if (target?.closest?.('[data-tags-toggle], [data-ctx-menu]')) return
      close()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('blur', close)
    }
  }, [close])

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>('[data-cursor]')
      ?.scrollIntoView?.({ block: 'nearest' })
  }, [cursorIndex, rows])

  const dismiss = useCallback(() => {
    close()
    if (pickedRef.current && isTagsViewActive(useStore.getState())) {
      ;(document.activeElement as HTMLElement | null)?.blur?.()
      useStore.getState().setFocusedPanel('tags')
      return
    }
    restoreFocusRef.current?.focus?.({ preventScroll: true })
  }, [close])

  /** Add or remove a tag, with the Tags view open to show what it does. */
  const toggle = useCallback(
    async (row: TagsPanelRow, keepOpen: boolean): Promise<void> => {
      if (!row.isTag) {
        toggleCollapseTagNode(row.tag)
        return
      }
      pickedRef.current = true
      const state = useStore.getState()
      if (isTagsViewActive(state)) state.toggleTagSelection(row.tag)
      else await state.openTagView(row.tag)
      // Opening the view hands it the keyboard; the panel is still in use.
      if (keepOpen) requestAnimationFrame(() => focusPanel())
    },
    [focusPanel, toggleCollapseTagNode]
  )

  const openAndClose = useCallback(
    async (row: TagsPanelRow): Promise<void> => {
      if (!row.isTag) {
        toggleCollapseTagNode(row.tag)
        return
      }
      close()
      if (picked.has(row.tag)) await useStore.getState().openTagView()
      else await toggle(row, false)
      useStore.getState().setFocusedPanel('tags')
    },
    [close, picked, toggle, toggleCollapseTagNode]
  )

  const openRowMenu = (row: TagsPanelRow, x: number, y: number): void => {
    if (row.isTag) setMenu({ x, y, tag: row.tag })
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (menu) return
    const inFind = e.target === findRef.current
    // Nothing typed here may reach the page underneath.
    e.stopPropagation()
    if (isImeComposing(e)) return
    const row = rows[cursorIndex]
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey
    const letter = vimMode && plain && !inFind ? e.key : ''
    const ctrl = e.ctrlKey && !e.metaKey && !e.altKey ? e.key.toLowerCase() : ''
    const act = (run: () => void): void => {
      e.preventDefault()
      run()
    }
    const move = (delta: number): void => {
      if (rows.length > 0) setCursor((cursorIndex + delta + rows.length) % rows.length)
    }
    const fold = (open: boolean): void => {
      if (row?.expandable && row.collapsed === open) toggleCollapseTagNode(row.tag)
    }

    if (e.key === 'Escape') {
      act(() => {
        if (query) setQuery('')
        else if (inFind && vimMode) rootRef.current?.focus({ preventScroll: true })
        else dismiss()
      })
    } else if (e.key === 'ArrowDown' || letter === 'j' || ctrl === 'n') act(() => move(1))
    else if (e.key === 'ArrowUp' || letter === 'k' || ctrl === 'p') act(() => move(-1))
    else if (letter === 'g') act(() => setCursor(0))
    else if (letter === 'G') act(() => setCursor(Math.max(0, rows.length - 1)))
    else if (e.key === 'Enter' && row) act(() => void openAndClose(row))
    // A tag holds no spaces, so in the field too Space picks.
    else if (e.key === ' ' && plain) act(() => row && void toggle(row, true))
    else if (letter === '/') act(() => findRef.current?.focus({ preventScroll: true }))
    else if ((e.key === 'ArrowRight' && !query) || letter === 'l') act(() => fold(true))
    else if ((e.key === 'ArrowLeft' && !query) || letter === 'h') act(() => fold(false))
    else if ((e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu' || letter === 'm') {
      act(() => {
        const rect = listRef.current?.querySelector('[data-cursor]')?.getBoundingClientRect()
        if (row && rect) openRowMenu(row, rect.left + 24, rect.bottom)
      })
    }
  }

  return createPortal(
    <div
      ref={rootRef}
      data-ctx-menu
      data-tags-panel
      role="dialog"
      aria-label="Tags"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="fixed z-[60] w-64 overflow-hidden rounded-xl bg-paper-100 p-1 text-ink-900 shadow-float outline-none ring-1 ring-paper-300"
      style={position}
    >
      <div className="mb-1 flex items-center gap-1.5 rounded-lg bg-current/5 px-2">
        <SearchIcon className="h-3.5 w-3.5 shrink-0 text-ink-500" />
        <input
          ref={findRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setCursor(0)
          }}
          placeholder={vimMode ? 'Find a tag  /' : 'Find a tag'}
          aria-label="Find a tag"
          aria-controls="zn-tags-panel-list"
          aria-activedescendant={rows.length > 0 ? `zn-tags-panel-${cursorIndex}` : undefined}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          className="min-w-0 flex-1 bg-transparent py-1.5 text-sm outline-none placeholder:text-ink-500"
        />
      </div>
      <div
        ref={listRef}
        id="zn-tags-panel-list"
        role="listbox"
        aria-multiselectable="true"
        aria-label="Tags"
        className="max-h-80 overflow-y-auto overscroll-contain"
      >
        {rows.length === 0 && (
          <div className="px-3 py-3 text-center text-xs text-ink-500">
            {tags.length === 0 ? 'Type #tag in a note to make one.' : 'No tags match.'}
          </div>
        )}
        {rows.map((row, i) => {
          const isPicked = picked.has(row.tag)
          return (
            <div key={row.key}>
              <div
                id={`zn-tags-panel-${i}`}
                role="option"
                aria-selected={isPicked}
                aria-label={row.isTag ? `#${row.tag}, ${row.count}` : row.tag}
                data-tags-panel-tag={row.tag}
                data-picked={isPicked ? '' : undefined}
                data-cursor={i === cursorIndex ? '' : undefined}
                onMouseMove={() => i !== cursorIndex && setCursor(i)}
                // Keep the field's focus: a click picks and the typing goes on.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setCursor(i)
                  void toggle(row, true)
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  openRowMenu(row, e.clientX, e.clientY)
                }}
                className={[
                  'flex h-7 cursor-default items-center rounded-md pr-2 text-sm',
                  isPicked
                    ? i === cursorIndex
                      ? 'bg-accent/25 font-medium'
                      : 'bg-accent/15 font-medium'
                    : i === cursorIndex
                      ? 'bg-paper-200'
                      : ''
                ].join(' ')}
                style={{ paddingLeft: 4 + row.depth * 14 }}
              >
                {row.expandable ? (
                  <span
                    aria-hidden="true"
                    className="flex h-7 w-4 shrink-0 items-center justify-center text-ink-500 hover:text-ink-900"
                    onClick={(e) => {
                      e.stopPropagation()
                      toggleCollapseTagNode(row.tag)
                    }}
                  >
                    <ChevronRightIcon
                      width={10}
                      height={10}
                      className={row.collapsed ? '' : 'rotate-90'}
                    />
                  </span>
                ) : (
                  <span className="w-4 shrink-0" />
                )}
                <span className={['min-w-0 truncate pl-1', row.isTag ? '' : 'text-ink-500'].join(' ')}>
                  {row.prefix && <span className="font-normal text-ink-500">{row.prefix}</span>}
                  {row.name}
                </span>
                <span className="ml-auto shrink-0 pl-2 text-xs font-normal text-ink-500">
                  {row.count}
                </span>
                <span className="ml-1.5 flex w-3.5 shrink-0 justify-center text-accent">
                  {isPicked && <CheckIcon width={13} height={13} />}
                </span>
              </div>
              {i === lastRaised && <div className="my-1 h-px bg-paper-300/60" />}
            </div>
          )
        })}
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={tagMenuItems(menu.tag).map((item) =>
            item.onSelect
              ? {
                  ...item,
                  onSelect: () => {
                    close()
                    return item.onSelect?.()
                  }
                }
              : item
          )}
          onClose={() => setMenu(null)}
        />
      )}
    </div>,
    document.body
  )
}
