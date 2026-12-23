import type { CSSProperties } from 'react'
import { useStore } from '../store'
import {
  MAC_WINDOW_BUTTONS_WIDTH,
  WINDOW_CONTROLS_WIDTH,
  isPaneInTopCorner,
  minimalInterfaceOn,
  windowButtonsOverPage,
  windowEdgeRingRadius,
  type InterfaceStyle
} from './interface-style'
import { activeReferencePath } from './pinned-reference'
import { chromeCarriesWindowDrag } from './window-chrome'

/** Asks for the platform only once minimal is chosen. */
export function isMinimalInterface(s: { interfaceStyle: InterfaceStyle }): boolean {
  return s.interfaceStyle === 'minimal' && minimalInterfaceOn('minimal', window.zen.platformSync())
}

export function useMinimalInterface(): boolean {
  return useStore(isMinimalInterface)
}

export function useWindowButtonsOverPage(): 'left' | 'right' | null {
  return useStore((s) => {
    if (!isMinimalInterface(s)) return null
    return windowButtonsOverPage({
      minimal: true,
      runtime: window.zen.getAppInfo().runtime,
      platform: window.zen.platformSync(),
      showWindowTitleBar: s.showWindowTitleBar,
      zenMode: s.zenMode
    })
  })
}

/** chromeCarriesWindowDrag, counting the minimal layout's missing title bar. */
export function useChromeCarriesWindowDrag(): boolean {
  return useStore((s) =>
    chromeCarriesWindowDrag(
      s.showWindowTitleBar && !isMinimalInterface(s),
      window.zen.getAppInfo().runtime
    )
  )
}

/**
 * The corners of a focus ring on a panel at the window's left edge, as the
 * variables `.panel-focused` reads. Square for a panel that is not there.
 */
export function useWindowEdgeRing(atLeftEdge: boolean): CSSProperties | undefined {
  const atTopEdge = useChromeCarriesWindowDrag()
  if (!atLeftEdge) return undefined
  const { top, bottom } = windowEdgeRingRadius({
    runtime: window.zen.getAppInfo().runtime,
    platform: window.zen.platformSync(),
    atTopEdge
  })
  return { '--zn-ring-top': `${top}px`, '--zn-ring-bottom': `${bottom}px` } as CSSProperties
}

/**
 * How much of a pane's top row the system window buttons cover: the pane in
 * the window's top corner, when no sidebar or side pane stands between.
 */
export function usePaneWindowInsets(paneId: string): { left: number; right: number } {
  const side = useWindowButtonsOverPage()
  const covered = useStore((s) => {
    if (!side || !isPaneInTopCorner(s.paneLayout, paneId, side)) return false
    if (side === 'left') {
      return !s.sidebarOpen && !(s.noteListOpen && !s.unifiedSidebar) && !s.vaultTextSearchDocked
    }
    return !(s.pinnedRefVisible && activeReferencePath(s))
  })
  return {
    left: covered && side === 'left' ? MAC_WINDOW_BUTTONS_WIDTH : 0,
    right: covered && side === 'right' ? WINDOW_CONTROLS_WIDTH : 0
  }
}
