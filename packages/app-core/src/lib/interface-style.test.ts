import { describe, expect, it } from 'vitest'
import {
  isPaneInTopCorner,
  minimalInterfaceOn,
  normalizeInterfaceStyle,
  paneControlsSlot,
  sidebarTopLineFitsBookmarks,
  vaultLineHasRoomForRemoteMark,
  vaultLineHasRoomForWords,
  windowEdgeRingRadius,
  windowButtonsOverPage
} from './interface-style'
import { makeLeaf, type PaneLayout } from './pane-layout'

function split(direction: 'row' | 'column', children: PaneLayout[]): PaneLayout {
  return {
    kind: 'split',
    id: `split-${direction}`,
    direction,
    children,
    sizes: children.map(() => 1 / children.length)
  }
}

describe('normalizeInterfaceStyle', () => {
  it('keeps the layout people have unless they chose minimal', () => {
    expect(normalizeInterfaceStyle('minimal')).toBe('minimal')
    for (const value of [undefined, null, '', 'Minimal', 'quiet', 1]) {
      expect(normalizeInterfaceStyle(value)).toBe('default')
    }
  })
})

describe('minimalInterfaceOn', () => {
  it('leaves the phone shells as they are, whatever a synced setting says', () => {
    expect(minimalInterfaceOn('minimal', 'darwin')).toBe(true)
    expect(minimalInterfaceOn('minimal', 'linux')).toBe(true)
    expect(minimalInterfaceOn('minimal', 'ios')).toBe(false)
    expect(minimalInterfaceOn('minimal', 'android')).toBe(false)
    expect(minimalInterfaceOn('default', 'darwin')).toBe(false)
  })
})

describe('windowButtonsOverPage', () => {
  const base = {
    minimal: true,
    runtime: 'desktop',
    platform: 'darwin',
    showWindowTitleBar: true,
    zenMode: false
  }
  it('left on macOS, right on Windows and Linux', () => {
    expect(windowButtonsOverPage(base)).toBe('left')
    expect(windowButtonsOverPage({ ...base, platform: 'win32' })).toBe('right')
    expect(windowButtonsOverPage({ ...base, platform: 'linux' })).toBe('right')
  })
  it('nowhere when the title bar holds them, they are off, or there is no window', () => {
    expect(windowButtonsOverPage({ ...base, minimal: false })).toBeNull()
    expect(windowButtonsOverPage({ ...base, showWindowTitleBar: false })).toBeNull()
    expect(windowButtonsOverPage({ ...base, zenMode: true })).toBeNull()
    expect(windowButtonsOverPage({ ...base, runtime: 'web' })).toBeNull()
  })
})

describe('windowEdgeRingRadius', () => {
  const ring = (runtime: string, platform: string, atTopEdge: boolean): number[] =>
    Object.values(windowEdgeRingRadius({ runtime, platform, atTopEdge }))
  it('follows the corners the system rounds, and only those', () => {
    expect(ring('desktop', 'darwin', true)).toEqual([18, 18])
    expect(ring('desktop', 'darwin', false)).toEqual([0, 18])
    expect(ring('desktop', 'win32', true)).toEqual([8, 8])
    expect(ring('desktop', 'linux', true)).toEqual([0, 0])
    expect(ring('web', 'darwin', true)).toEqual([0, 0])
  })
})

describe('isPaneInTopCorner', () => {
  const [a, b, c] = [makeLeaf(), makeLeaf(), makeLeaf()]
  // a | (b over c)
  const root = split('row', [a, split('column', [b, c])])
  it('finds the one pane under each corner', () => {
    const at = (corner: 'left' | 'right'): string[] =>
      [a, b, c].filter((leaf) => isPaneInTopCorner(root, leaf.id, corner)).map((leaf) => leaf.id)
    expect(at('left')).toEqual([a.id])
    expect(at('right')).toEqual([b.id])
  })
})

describe('paneControlsSlot', () => {
  it('prefers the tab row, then the view header, then a row of its own', () => {
    expect(paneControlsSlot({ hasTabs: true, viewHasHeader: true })).toBe('tab-strip')
    expect(paneControlsSlot({ hasTabs: false, viewHasHeader: true })).toBe('view-header')
    expect(paneControlsSlot({ hasTabs: false, viewHasHeader: false })).toBe('own-row')
  })
})

describe('the minimal sidebar at its narrowest', () => {
  it('drops Bookmarks only where the macOS window buttons take its room', () => {
    expect(sidebarTopLineFitsBookmarks(204, true)).toBe(true)
    expect(sidebarTopLineFitsBookmarks(160, true)).toBe(false)
    expect(sidebarTopLineFitsBookmarks(160, false)).toBe(true)
  })

  it('keeps the word Connect until it would cut into the vault name', () => {
    expect(vaultLineHasRoomForWords(336)).toBe(true)
    expect(vaultLineHasRoomForWords(240)).toBe(false)
    expect(vaultLineHasRoomForWords(160)).toBe(false)
  })

  it('drops the Remote mark before it would cut into a server vault name', () => {
    expect(vaultLineHasRoomForRemoteMark(336)).toBe(true)
    expect(vaultLineHasRoomForRemoteMark(312)).toBe(false)
    expect(vaultLineHasRoomForRemoteMark(160)).toBe(false)
  })
})
