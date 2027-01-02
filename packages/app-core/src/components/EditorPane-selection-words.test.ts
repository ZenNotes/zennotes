// @vitest-environment jsdom

import { EditorView } from '@codemirror/view'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { NoteContent } from '@shared/ipc'
import type { PaneLeaf } from '../lib/pane-layout'
import type { PaneMode } from '../lib/pane-mode'
import { useStore } from '../store'
import { EditorPane } from './EditorPane'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const note = {
  path: 'inbox/Count.md',
  title: 'Count',
  folder: 'inbox',
  siblingOrder: 0,
  createdAt: 0,
  updatedAt: 0,
  size: 0,
  tags: [],
  wikilinks: [],
  assetEmbeds: [],
  hasAttachments: false,
  excerpt: '',
  body: 'alpha beta gamma\n\n| a | b |\n| --- | --- |\n| one two | three |\n\nlast words\n'
} as NoteContent

const pane: PaneLeaf = {
  kind: 'leaf',
  id: 'pane-1',
  tabs: [note.path],
  pinnedTabs: [],
  activeTab: note.path
}

describe('the selected words EditorPane reports', () => {
  let host: HTMLDivElement
  let root: Root
  let originalStore: ReturnType<typeof useStore.getState>

  beforeEach(async () => {
    // jsdom has no layout; CodeMirror still measures.
    Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] })
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => new DOMRect()
    })
    for (const method of ['scrollIntoView', 'scrollTo'] as const) {
      Object.defineProperty(HTMLElement.prototype, method, { configurable: true, value: () => {} })
    }
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (media: string) => ({
        matches: false,
        media,
        onchange: null,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
        dispatchEvent: () => false
      })
    })
    ;(window as unknown as { zen: unknown }).zen = new Proxy(
      {
        getCapabilities: () => ({}),
        getAppInfo: () => ({ runtime: 'desktop' })
      } as Record<string, unknown>,
      { get: (target, key: string) => target[key] ?? (async () => undefined) }
    )
    originalStore = useStore.getState()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    useStore.setState({
      vault: { root: '/vault', name: 'Vault' },
      activePaneId: pane.id,
      noteContents: { [note.path]: note },
      noteDirty: {},
      vimMode: false,
      livePreview: true,
      renderTablesInLivePreview: true,
      keymapOverrides: {}
    })
    await setMode('edit')
    await act(async () => root.render(createElement(EditorPane, { pane })))
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useStore.setState(originalStore, true)
    delete (window as unknown as { zen?: unknown }).zen
  })

  const setMode = (mode: PaneMode): Promise<void> =>
    act(async () => useStore.setState({ paneModes: { [pane.id]: { [note.path]: mode } } }))
  const content = (): HTMLElement => host.querySelector<HTMLElement>('.cm-content')!
  const select = (anchor: number, head: number): void =>
    act(() => EditorView.findFromDOM(content())!.dispatch({ selection: { anchor, head } }))
  const words = (): number | null => useStore.getState().editorSelectionWords

  it('follows the editor selection, and a cursor has none', () => {
    expect(words()).toBeNull()
    select(0, 10)
    expect(words()).toBe(2)
    select(3, 3)
    expect(words()).toBeNull()
  })

  it('is the whole note in Preview, and the selection again back in Edit', async () => {
    select(0, 10)
    await setMode('preview')
    expect(words()).toBeNull()
    select(0, 16)
    expect(words()).toBeNull()
    await setMode('edit')
    expect(words()).toBe(3)
  })

  it('drops the editor selection while a rendered table cell has the keyboard', () => {
    act(() => content().focus())
    select(0, 10)
    const cell = host.querySelector<HTMLElement>('.cm-table-cell')!
    act(() => cell.focus())
    expect(document.activeElement).toBe(cell)
    expect(words()).toBeNull()
    act(() => content().focus())
    expect(words()).toBe(2)
  })

  it('keeps quiet while another pane is the active one', () => {
    act(() => useStore.setState({ activePaneId: 'pane-other' }))
    select(0, 10)
    expect(words()).toBeNull()
    act(() => useStore.setState({ activePaneId: pane.id }))
    expect(words()).toBe(2)
  })
})
