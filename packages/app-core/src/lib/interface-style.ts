import type { PaneLayout } from './pane-layout'

/**
 * How much of the window the app keeps for itself. `default` is the layout
 * ZenNotes has always had. `minimal` gives its bars back to the page: no title
 * bar, status bar or sidebar footer, one line for the tabs and the note's tools, and
 * Tags, Archive, Trash, Assets, Help and Settings as one line of icons.
 *
 * It is a layout, not a color scheme: every theme works with both.
 */
export type InterfaceStyle = 'default' | 'minimal'

export function normalizeInterfaceStyle(value: unknown): InterfaceStyle {
  return value === 'minimal' ? 'minimal' : 'default'
}

/**
 * Whether the minimal layout applies here. The iPhone and Android shells draw
 * their own chrome around this one and style it from outside, so a choice that
 * reaches them from a synced setting leaves them as they are.
 */
export function minimalInterfaceOn(style: InterfaceStyle, platform: string): boolean {
  return style === 'minimal' && platform !== 'ios' && platform !== 'android'
}

/** The room macOS needs for its window buttons, from the window's left edge. */
export const MAC_WINDOW_BUTTONS_WIDTH = 80
/** The room our own window buttons take on Windows and Linux. */
export const WINDOW_CONTROLS_WIDTH = 136

/**
 * How round the focus ring of a panel at the window's left edge is, top and
 * bottom. The system rounds the window's own corners and cuts off a square
 * ring there. A little rounder than the window is fine; less loses the corner.
 */
export function windowEdgeRingRadius(input: {
  runtime: string
  platform: string
  /** The panel reaches the window's top, with no title bar over it. */
  atTopEdge: boolean
}): { top: number; bottom: number } {
  const radius =
    input.runtime !== 'desktop'
      ? 0
      : input.platform === 'darwin'
        ? 18
        : input.platform === 'win32'
          ? 8
          : 0
  return { top: input.atTopEdge ? radius : 0, bottom: radius }
}

/** Which system window buttons sit on top of the page, with no bar for them. */
export function windowButtonsOverPage(input: {
  minimal: boolean
  runtime: string
  platform: string
  showWindowTitleBar: boolean
  zenMode: boolean
}): 'left' | 'right' | null {
  if (!input.minimal || input.runtime !== 'desktop') return null
  if (!input.showWindowTitleBar || input.zenMode) return null
  return input.platform === 'darwin' ? 'left' : 'right'
}

/**
 * Whether the minimal sidebar's top line has room for Bookmarks beside Search,
 * Create and Hide sidebar. Under the macOS window buttons the narrowest
 * sidebars do not, and Bookmarks is the one the command palette also opens.
 */
export function sidebarTopLineFitsBookmarks(
  sidebarWidth: number,
  underWindowButtons: boolean
): boolean {
  return !underWindowButtons || sidebarWidth >= 184
}

/** Whether the vault's line at the foot has room for the word Connect too. */
export function vaultLineHasRoomForWords(sidebarWidth: number): boolean {
  return sidebarWidth >= 256
}

/**
 * Whether it has room for the Remote mark as well. The mark never shrinks, so
 * in a narrow sidebar it pushed a server vault's name off the line; the name
 * comes first, and the button's tooltip still says which server it is.
 */
export function vaultLineHasRoomForRemoteMark(sidebarWidth: number): boolean {
  return sidebarWidth >= 320
}

/** Whether pane `paneId` holds the window's top left or top right corner. */
export function isPaneInTopCorner(
  root: PaneLayout,
  paneId: string,
  corner: 'left' | 'right'
): boolean {
  if (root.kind === 'leaf') return root.id === paneId
  const at = root.direction === 'column' || corner === 'left' ? 0 : root.children.length - 1
  const child = root.children[at]
  return child !== undefined && isPaneInTopCorner(child, paneId, corner)
}

/**
 * Where a pane keeps Back, Forward and Show sidebar in the minimal layout:
 * in the tab row, or with tabs turned off at the start of the open view's own
 * header, else (a view that draws no header) in a row of their own.
 */
export type PaneControlsSlot = 'tab-strip' | 'view-header' | 'own-row'

export function paneControlsSlot(input: {
  hasTabs: boolean
  viewHasHeader: boolean
}): PaneControlsSlot {
  if (input.hasTabs) return 'tab-strip'
  return input.viewHasHeader ? 'view-header' : 'own-row'
}
