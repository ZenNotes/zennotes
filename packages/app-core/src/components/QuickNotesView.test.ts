// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QUICK_NOTES_TAB_PATH } from '@shared/quick-notes'
import { useStore } from '../store'
import { QuickNotesView } from './QuickNotesView'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// A database in Quick Notes opens from its sidebar row, which goes with Quick
// access (#1217). This list is then the way to it.
describe('databases in the Quick Notes view', () => {
  let host: HTMLDivElement
  let root: Root
  let originalState: ReturnType<typeof useStore.getState>
  const openDatabase = vi.fn(async () => {})
  const selectNote = vi.fn(async () => {})

  beforeEach(() => {
    originalState = useStore.getState()
    openDatabase.mockClear()
    selectNote.mockClear()
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
    const note = { path: 'quick/Scratch.md', title: 'Scratch', folder: 'quick', excerpt: '', updatedAt: 1 }
    useStore.setState({
      notes: [note],
      folders: [
        { folder: 'quick', subpath: 'Books.base', siblingOrder: 0 },
        { folder: 'inbox', subpath: 'Films.base', siblingOrder: 0 }
      ],
      openDatabase,
      selectNote,
      vimMode: false
    } as never)
    const pane = useStore.getState()
    useStore.setState({
      paneLayout: { kind: 'leaf', id: pane.activePaneId, tabs: [QUICK_NOTES_TAB_PATH], activeTab: QUICK_NOTES_TAB_PATH }
    } as never)
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useStore.setState(originalState, true)
  })

  const render = (showQuickAccess: boolean): void => {
    useStore.setState({ showQuickAccess })
    act(() => root.render(createElement(QuickNotesView)))
  }
  const rows = (): (string | undefined)[] =>
    [...host.querySelectorAll<HTMLElement>('[data-quick-row]')].map((el) => el.dataset.quickRow)
  const press = (key: string): void =>
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }))
    })

  it('lists notes alone while the sidebar shows the databases', () => {
    render(true)
    expect(rows()).toEqual(['quick/Scratch.md'])
  })

  it('lists and opens them by keyboard while Quick access is hidden', () => {
    render(false)
    expect(rows()).toEqual(['quick/Books.base/data.csv', 'quick/Scratch.md'])
    press('Enter')
    expect(openDatabase).toHaveBeenCalledWith('quick/Books.base/data.csv')
    expect(selectNote).not.toHaveBeenCalled()

    press('ArrowDown')
    press('Enter')
    expect(selectNote).toHaveBeenCalledWith('quick/Scratch.md')
  })
})
