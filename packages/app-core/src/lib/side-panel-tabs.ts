import type { SidePanelId } from './side-panel-fit'

/**
 * The minimal interface's side panel: one column whose tabs are the panels the
 * default interface puts side by side, plus one panel the user can pin into a
 * column of its own.
 *
 * What is open still lives where it always did (one flag per panel, per pane or
 * per note), so switching the interface never loses a panel. This only decides
 * which of the open ones are drawn.
 */
export const SIDE_PANEL_IDS: readonly SidePanelId[] = [
  'connections',
  'comments',
  'outline',
  'calendar',
  'timeline'
]

/** A saved panel id, or null for anything this version does not know. */
export function normalizeSidePanelId(value: unknown): SidePanelId | null {
  return SIDE_PANEL_IDS.find((id) => id === value) ?? null
}

export interface SideColumns {
  /** The pinned panel, when it is open. */
  pinned: SidePanelId | null
  /** The panel behind the tabs: the open one asked for last. */
  tab: SidePanelId | null
}

/** `open` lists the open panels, the one asked for last first. */
export function sideColumns(
  open: readonly SidePanelId[],
  pinned: SidePanelId | null
): SideColumns {
  return {
    pinned: pinned && open.includes(pinned) ? pinned : null,
    tab: open.find((id) => id !== pinned) ?? null
  }
}

/** The open panels that have to close for `id` to be the tab that shows. */
export function panelsToClose(
  open: readonly SidePanelId[],
  id: SidePanelId,
  pinned: SidePanelId | null
): SidePanelId[] {
  if (id === pinned) return []
  return open.filter((other) => other !== id && other !== pinned)
}

/**
 * The tabs in the strip: every panel this note can show, less the ones the
 * user took off the toolbar and the one with a column of its own. A panel that
 * is showing always has its tab, however it was opened.
 */
export function sideTabs(input: {
  available: (id: SidePanelId) => boolean
  hidden: readonly string[]
  current: SidePanelId
  elsewhere: SidePanelId | null
}): SidePanelId[] {
  return SIDE_PANEL_IDS.filter(
    (id) =>
      id === input.current ||
      (id !== input.elsewhere && input.available(id) && !input.hidden.includes(id))
  )
}
