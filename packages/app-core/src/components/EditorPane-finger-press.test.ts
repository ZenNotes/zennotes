// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { NoteContent } from '@shared/ipc'
import type { PaneLeaf } from '../lib/pane-layout'
import { useStore } from '../store'
import { EditorPane } from './EditorPane'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const body = 'First line\n\n## Heading\n\n- [ ] task\n\n- parent\n  - child\n\nThe end.\n'

const note: NoteContent = {
  path: 'inbox/Today.md',
  title: 'Today',
  folder: 'inbox',
  siblingOrder: 0,
  createdAt: 0,
  updatedAt: 0,
  size: body.length,
  tags: [],
  wikilinks: [],
  assetEmbeds: [],
  hasAttachments: false,
  excerpt: 'First line',
  body
}

const pane: PaneLeaf = {
  kind: 'leaf',
  id: 'pane-1',
  tabs: [note.path],
  pinnedTabs: [],
  activeTab: note.path
}

describe('a finger on a control in the note', () => {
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
      { getCapabilities: () => ({}), getAppInfo: () => ({ runtime: 'desktop' }) } as Record<string, unknown>,
      { get: (target, key: string) => target[key] ?? (async () => undefined) }
    )
    originalStore = useStore.getState()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    useStore.setState({
      vault: { root: '/vault', name: 'Vault' },
      activePaneId: pane.id,
      focusedPanel: 'sidebar',
      noteContents: { [note.path]: note },
      noteDirty: {},
      paneModes: { [pane.id]: { [note.path]: 'edit' } },
      vimMode: false,
      keymapOverrides: {}
    })
    await act(async () => root.render(createElement(EditorPane, { pane })))
    expect(editorHasFocus()).toBe(false)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useStore.setState(originalStore, true)
    delete (window as unknown as { zen?: unknown }).zen
  })

  const editorHasFocus = (): boolean =>
    host.querySelector('.cm-content')!.contains(document.activeElement)

  /** What a browser sends for a tap or a click, up to the press itself. */
  function press(selector: string, pointerType: 'touch' | 'mouse'): void {
    const target = host.querySelector<HTMLElement>(selector)
    expect(target, selector).not.toBeNull()
    const down = new MouseEvent('pointerdown', { bubbles: true, cancelable: true })
    Object.defineProperty(down, 'pointerType', { value: pointerType })
    act(() => {
      target!.dispatchEvent(down)
      target!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    })
  }

  const controls = ['.cm-heading-fold-arrow', '.cm-list-fold-arrow', '.cm-task-checkbox-input']

  it.each(controls)('makes the editor the active panel and leaves the keyboard down (%s)', (control) => {
    press(control, 'touch')
    expect(useStore.getState().focusedPanel).toBe('editor')
    expect(editorHasFocus()).toBe(false)
  })

  it('does the same on a fresh start, when no panel was active yet', () => {
    act(() => useStore.setState({ focusedPanel: null }))
    press('.cm-list-fold-arrow', 'touch')
    expect(useStore.getState().focusedPanel).toBe('editor')
    expect(editorHasFocus()).toBe(false)
  })

  it.each(controls)('still hands the keyboard to the editor for a mouse (%s)', (control) => {
    press(control, 'mouse')
    expect(editorHasFocus()).toBe(true)
  })

  it('does not refuse the next hand-off', () => {
    press('.cm-list-fold-arrow', 'touch')
    // A second tap, with the editor already the active panel, changes nothing.
    press('.cm-list-fold-arrow', 'touch')
    act(() => useStore.setState({ focusedPanel: 'sidebar' }))
    act(() => useStore.getState().setFocusedPanel('editor'))
    expect(editorHasFocus()).toBe(true)
  })
})
