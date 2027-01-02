// @vitest-environment jsdom

import { act, createElement, Fragment } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssetMeta } from '@shared/ipc'
import { assetTabPath } from '../lib/asset-tabs'
import type { InterfaceStyle } from '../lib/interface-style'
import { useStore } from '../store'
import { Sidebar } from './Sidebar'
import { VimNav } from './VimNav'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// Sidebar names each row's type and VimNav decides what Enter on that type
// does, so this renders the two together: a row whose type VimNav has no case
// for opens with the mouse and ignores the keyboard, which is how Workflows,
// One line a day, Atlas, tree files and the footer's Files used to behave.

/** What Enter on a row has to call, by row type. */
const OPENS: Record<string, string> = {
  tasks: 'openTasksView',
  workflows: 'openWorkflowsView',
  'one-line': 'openOneLineView',
  atlas: 'openAtlasView',
  asset: 'openNoteInTab',
  archive: 'openArchiveView',
  trash: 'openTrashView',
  assets: 'openAssetsView',
  tags: 'openTagsPanel',
  files: 'revealAssetsDir',
  help: 'openHelpView',
  settings: 'setSettingsOpen'
}
/** Types with behavior of their own, tested in VimNav-sidebar-keys. */
const ELSEWHERE = ['vault', 'folder', 'note', 'tag']

const PICTURE = 'inbox/shot.png'

let host: HTMLDivElement
let root: Root
let originalState: ReturnType<typeof useStore.getState>
let actions: Record<string, ReturnType<typeof vi.fn>>

beforeEach(() => {
  originalState = useStore.getState()
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {}
    })
  })
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  // jsdom lays nothing out, and the cursor skips rows with no box.
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
  const known: Record<string, unknown> = {
    platformSync: () => 'darwin',
    getAppInfo: () => ({ runtime: 'desktop' }),
    getCapabilities: () => ({})
  }
  ;(window as unknown as { zen: unknown }).zen = new Proxy(known, {
    get: (target, name: string) =>
      target[name] ?? (name.startsWith('on') ? () => () => {} : async () => null)
  })
  actions = Object.fromEntries(Object.values(OPENS).map((name) => [name, vi.fn(async () => {})]))
  useStore.setState({
    vault: { root: '/v', name: 'v' },
    notes: [],
    assetFiles: [{ path: PICTURE, name: 'shot.png', kind: 'image', siblingOrder: 0, size: 1, updatedAt: 0 } as AssetMeta],
    hasAssetsDir: true,
    workflowsEnabled: true,
    oneLineEnabled: true,
    atlasEnabled: true,
    collapsedFolders: [],
    unifiedSidebar: true,
    sidebarOpen: true,
    selectedPath: null,
    refreshNotes: vi.fn(async () => {}),
    ...actions
  } as never)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  document.body.innerHTML = ''
  useStore.setState(originalState, true)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const render = async (interfaceStyle: InterfaceStyle, vimMode: boolean): Promise<void> => {
  useStore.setState({ interfaceStyle, vimMode })
  await act(async () => root.render(createElement(Fragment, null, createElement(Sidebar), createElement(VimNav))))
}

const row = (type: string): HTMLElement => {
  const rows = host.querySelectorAll<HTMLElement>(`[data-sidebar-type="${type}"]`)
  expect(rows, `${type} rows`).toHaveLength(1)
  return rows[0]
}

const pressOn = async (type: string, key: string, code: string): Promise<void> => {
  // Focus first: taking the keyboard puts the cursor on the current item.
  await act(async () => useStore.setState({ focusedPanel: 'sidebar' }))
  await act(async () => useStore.setState({ sidebarCursorIndex: Number(row(type).dataset.sidebarIdx) }))
  for (const action of Object.values(actions)) action.mockClear()
  await act(async () => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true }))
  })
}

const called = (): string[] => Object.keys(actions).filter((name) => actions[name].mock.calls.length > 0)

describe.each<InterfaceStyle>(['default', 'minimal'])('Enter on a sidebar row, %s interface', (style) => {
  it.each([
    ['Vim on, Enter', true, 'Enter', 'Enter'],
    ['Vim on, l', true, 'l', 'KeyL'],
    ['Vim off, Enter', false, 'Enter', 'Enter'],
    ['Vim off, ArrowRight', false, 'ArrowRight', 'ArrowRight']
  ])('opens what each row names (%s)', async (_name, vimMode, key, code) => {
    await render(style, vimMode)
    const types = [
      ...new Set([...host.querySelectorAll<HTMLElement>('[data-sidebar-idx]')].map((el) => el.dataset.sidebarType!))
    ].filter((type) => !ELSEWHERE.includes(type))
    // The minimal interface has the Tags icon, the default one the Files button.
    expect(types.sort()).toEqual(
      Object.keys(OPENS).filter((type) => type !== (style === 'minimal' ? 'files' : 'tags')).sort()
    )
    for (const type of types) {
      await pressOn(type, key, code)
      expect(called(), type).toEqual([OPENS[type]])
    }
  })
})

it('opens the file under the cursor in a tab of its own', async () => {
  await render('default', true)
  await pressOn('asset', 'Enter', 'Enter')
  expect(actions.openNoteInTab).toHaveBeenCalledWith(assetTabPath(PICTURE))
})

it.each([
  ['Vim on', true],
  ['Vim off', false]
])('leaves the cursor on the file it opened (%s)', async (_name, vimMode) => {
  // The real action: the open tab is what the sidebar then looks up a row for.
  useStore.setState({ openNoteInTab: originalState.openNoteInTab })
  await render('default', vimMode)
  await pressOn('asset', 'Enter', 'Enter')
  expect(useStore.getState().selectedPath).toBe(assetTabPath(PICTURE))
  expect(useStore.getState().sidebarCursorIndex).toBe(Number(row('asset').dataset.sidebarIdx))
})

it('finds the open file again when the keyboard comes back to the sidebar', async () => {
  useStore.setState({ openNoteInTab: originalState.openNoteInTab })
  await render('default', true)
  await pressOn('asset', 'Enter', 'Enter')
  await act(async () => useStore.setState({ focusedPanel: 'editor', sidebarCursorIndex: 0 }))
  await act(async () => useStore.setState({ focusedPanel: 'sidebar' }))
  expect(useStore.getState().sidebarCursorIndex).toBe(Number(row('asset').dataset.sidebarIdx))
})
