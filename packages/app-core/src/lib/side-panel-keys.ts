import { useStore } from '../store'
import { focusPanel } from './pane-nav'
import { listViewBindingMatches } from './list-view-keys'
import type { SidePanelId } from './side-panel-fit'
import { SIDE_PANEL_IDS } from './side-panel-tabs'

/**
 * Keys of the minimal interface's side panel (components/SidePanelColumn).
 *
 * Each panel keeps its own keys. These are the ones all of them share: the
 * tabs, the pin and the close button from anywhere in the panel, and the
 * header above the rows, which the keyboard enters by going up past the first
 * row. In the header (`focusedPanel` is 'sidehead') the buttons hold real DOM
 * focus; h / l move along a row of them, j / k between rows and back into the
 * panel, Enter presses.
 *
 * Nothing here answers in the default interface: it has no `[data-side-panel]`.
 */
const COLUMN = '[data-side-panel]'
const ROW = '[data-side-row]'

const columns = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>(COLUMN))

const panelOf = (column: HTMLElement): SidePanelId | null =>
  SIDE_PANEL_IDS.find((id) => id === column.dataset.sidePanelId) ?? null

function columnOfPanel(id: string | null): HTMLElement | null {
  const active = document.querySelector(`[data-pane-id="${useStore.getState().activePaneId}"]`)
  const matching = columns().filter((column) => column.dataset.sidePanelId === id)
  return matching.find((column) => active?.contains(column)) ?? matching[0] ?? null
}

/** The column the keyboard is in, header or panel. */
function activeColumn(): HTMLElement | null {
  const { focusedPanel } = useStore.getState()
  if (focusedPanel === 'sidehead') {
    return document.activeElement?.closest<HTMLElement>(COLUMN) ?? null
  }
  return columnOfPanel(focusedPanel)
}

const rowsOf = (column: HTMLElement): HTMLElement[] =>
  Array.from(column.querySelectorAll<HTMLElement>(ROW)).filter((row) => buttonsOf(row).length > 0)

const buttonsOf = (row: HTMLElement): HTMLElement[] =>
  Array.from(row.querySelectorAll<HTMLElement>('button:not(:disabled)'))

function focusHeadButton(button: HTMLElement | undefined): boolean {
  if (!button) return false
  button.focus({ preventScroll: true })
  // After the focus: the panels claim the keyboard when anything in them is
  // focused, and here it is the header that has it.
  useStore.getState().setFocusedPanel('sidehead')
  return true
}

function focusRow(row: HTMLElement | undefined): boolean {
  if (!row) return false
  const buttons = buttonsOf(row)
  const chosen = buttons.find(
    (b) => b.getAttribute('aria-selected') === 'true' || b.getAttribute('aria-pressed') === 'true'
  )
  return focusHeadButton(chosen ?? buttons[0])
}

/**
 * The keyboard goes up out of panel `id` into the header above it. False where
 * the panel has no such header, and then the key means what it always did.
 */
export function enterSidePanelHead(id: SidePanelId): boolean {
  const column = columnOfPanel(id)
  if (!column) return false
  return focusRow(rowsOf(column).at(-1))
}

/** The panel under the header that has the keyboard, for the pane motions,
 *  which know panels and not their headers. */
export function sideHeadPanel(): SidePanelId | null {
  const column = document.activeElement?.closest<HTMLElement>(COLUMN)
  return column ? panelOf(column) : null
}

/** Up into the header, or down out of it: the pane prefix with k or j. */
export function moveBetweenSidePanelAndHead(direction: 'up' | 'down'): boolean {
  const { focusedPanel } = useStore.getState()
  if (direction === 'down') {
    const id = focusedPanel === 'sidehead' ? sideHeadPanel() : null
    if (id) focusPanel(id)
    return id !== null
  }
  if (focusedPanel === 'sidehead') return true
  const id = SIDE_PANEL_IDS.find((panel) => panel === focusedPanel)
  return id ? enterSidePanelHead(id) : false
}

/** Show or hide the side panel from the keyboard, which goes in with it. */
export function toggleSidePanelFromKeyboard(): void {
  window.dispatchEvent(new CustomEvent('zen:toggle-side-panel', { detail: { focus: true } }))
}

function selectTab(id: SidePanelId): void {
  const strip = columns().find((column) => column.querySelector(`[data-toolbar-button="${id}"]`))
  strip?.querySelector<HTMLElement>(`[data-toolbar-button="${id}"]`)?.click()
}

function stepTab(column: HTMLElement, step: 1 | -1): void {
  const pane = column.closest('[data-pane-id]') ?? document
  const strip = pane.querySelector<HTMLElement>('[data-side-panel="tabs"]')
  if (!strip) return
  const tabs = Array.from(strip.querySelectorAll<HTMLElement>('[role="tab"]'))
  const current = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true')
  const next = tabs[(current + step + tabs.length) % tabs.length]?.dataset.toolbarButton
  const id = SIDE_PANEL_IDS.find((panel) => panel === next)
  if (!id) return
  const inHead = useStore.getState().focusedPanel === 'sidehead'
  selectTab(id)
  // Switching replaces the column, header and all, so the header's focus is
  // put back on the tab that is open now.
  if (inHead) requestAnimationFrame(() => refocusTab(id))
}

function refocusTab(id: SidePanelId): void {
  const column = columnOfPanel(id)
  focusHeadButton(
    column?.querySelector<HTMLElement>(`[role="tab"][data-toolbar-button="${id}"]`) ?? undefined
  )
}

function pressHeadButton(button: HTMLElement): void {
  if (button.getAttribute('role') === 'tab') {
    // Opening a tab goes into it: that is what it was opened for.
    const id = SIDE_PANEL_IDS.find((panel) => panel === button.dataset.toolbarButton)
    if (!id) return
    selectTab(id)
    requestAnimationFrame(() => focusPanel(id))
    return
  }
  const column = button.closest<HTMLElement>(COLUMN)
  if (column && button.closest('[data-side-pin]')) togglePin(column)
  else button.click()
}

/**
 * Pin or unpin the panel in `column`. That can move the panel to the other
 * column, or close it when it is unpinned beside the tabs, and what held the
 * focus goes with it; the keyboard stays in the side panel all the same.
 */
function togglePin(column: HTMLElement): void {
  const id = panelOf(column)
  const inHead = useStore.getState().focusedPanel === 'sidehead'
  column.querySelector<HTMLElement>('[data-side-pin] button')?.click()
  requestAnimationFrame(() => {
    const own = columnOfPanel(id)
    const left = own ?? columns()[0]
    const panel = left && panelOf(left)
    if (!panel) return
    const pin = own?.querySelector<HTMLElement>('[data-side-pin] button')
    if (!inHead || !focusHeadButton(pin ?? undefined)) focusPanel(panel)
  })
}

/**
 * One key for the side panel. True when it was taken. `vimMode` off keeps the
 * letters off, as in every list, and leaves the arrows, Enter and Escape.
 */
export function handleSidePanelKey(e: KeyboardEvent): boolean {
  const state = useStore.getState()
  if (state.interfaceStyle !== 'minimal' || e.defaultPrevented) return false
  const target = e.target instanceof HTMLElement ? e.target : null
  if (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) {
    return false
  }
  const column = activeColumn()
  if (!column) return false
  const { vimMode, keymapOverrides } = state
  const bound = (id: Parameters<typeof listViewBindingMatches>[2]): boolean =>
    listViewBindingMatches(e, keymapOverrides, id, vimMode)
  const take = (): true => {
    e.preventDefault()
    e.stopImmediatePropagation()
    return true
  }
  const id = panelOf(column)

  if (bound('nav.sidePanelNextTab') || bound('nav.sidePanelPreviousTab')) {
    stepTab(column, bound('nav.sidePanelNextTab') ? 1 : -1)
    return take()
  }
  if (bound('nav.sidePanelPin')) {
    togglePin(column)
    return take()
  }
  if (bound('nav.sidePanelClose')) {
    const close = column.querySelector<HTMLElement>('[data-side-close] button')
    if (close) close.click()
    // The pinned column has a pin where the tabs have a close button; closing
    // it leaves it pinned for the next time it opens.
    else if (id) window.dispatchEvent(new Event(`zen:toggle-${id}`))
    return take()
  }
  if (state.focusedPanel !== 'sidehead') return false

  if (e.metaKey || e.ctrlKey || e.altKey) return false
  const button = document.activeElement?.closest<HTMLElement>('button') ?? null
  const row = button?.closest<HTMLElement>(ROW) ?? null
  const rows = rowsOf(column)
  const rowIndex = row ? rows.indexOf(row) : -1
  if (e.key === 'ArrowDown' || bound('nav.moveDown')) {
    if (rowIndex < 0 || !focusRow(rows[rowIndex + 1])) if (id) focusPanel(id)
    return take()
  }
  if (e.key === 'ArrowUp' || bound('nav.moveUp')) {
    focusRow(rows[rowIndex - 1])
    return take()
  }
  const step =
    e.key === 'ArrowRight' || bound('nav.moveRight')
      ? 1
      : e.key === 'ArrowLeft' || bound('nav.moveLeft')
        ? -1
        : 0
  if (step) {
    if (row && button) {
      const buttons = buttonsOf(row)
      const next = Math.max(0, Math.min(buttons.length - 1, buttons.indexOf(button) + step))
      focusHeadButton(buttons[next])
    }
    return take()
  }
  if (e.key === 'Enter' || (e.key === ' ' && !vimMode)) {
    if (button) pressHeadButton(button)
    return take()
  }
  if (e.key === 'Escape') {
    focusPanel('editor')
    return take()
  }
  return false
}
