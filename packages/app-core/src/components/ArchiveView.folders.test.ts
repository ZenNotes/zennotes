// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ARCHIVE_TAB_PATH } from '@shared/archive'
import type { NoteMeta } from '@shared/ipc'
import { makeLeaf } from '../lib/pane-layout'
import { useStore } from '../store'
import { ArchiveView } from './ArchiveView'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const note = (path: string): NoteMeta =>
  ({
    path,
    title: path.split('/').pop()!.replace('.md', ''),
    folder: 'archive',
    siblingOrder: 0,
    createdAt: 0,
    updatedAt: 0,
    size: 0,
    tags: [],
    wikilinks: [],
    hasAttachments: false,
    assetEmbeds: [],
    excerpt: ''
  }) as NoteMeta

describe('ArchiveView folders (#1188)', () => {
  let host: HTMLDivElement
  let root: Root
  let original: ReturnType<typeof useStore.getState>
  const moveFolderToArea = vi.fn(async () => true)
  let movable = true
  beforeEach(() => {
    original = useStore.getState()
    movable = true
    moveFolderToArea.mockClear()
    Object.defineProperty(window, 'zen', {
      configurable: true,
      value: {
        getAppInfo: () => ({ runtime: 'desktop' }),
        getCapabilities: () => ({ supportsFolderMove: movable }),
        platformSync: () => 'darwin'
      }
    })
    Element.prototype.scrollIntoView = () => {}
    const leaf = makeLeaf([ARCHIVE_TAB_PATH], ARCHIVE_TAB_PATH)
    useStore.setState({
      vault: { root: `/v${Math.random()}`, name: 'V' },
      notes: [note('archive/Work/Plan.md'), note('archive/Loose.md')],
      folders: [],
      paneLayout: leaf,
      activePaneId: leaf.id,
      selectedPath: ARCHIVE_TAB_PATH,
      vimMode: true,
      moveFolderToArea
    } as never)
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useStore.setState(original, true)
  })
  const show = (): void => act(() => root.render(createElement(ArchiveView)))
  const press = (key: string): void =>
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
  const keys = (): (string | null)[] =>
    [...host.querySelectorAll('[data-archive-row]')].map((row) => row.getAttribute('data-archive-row'))

  it('opens a folder with Enter and closes it again', () => {
    show()
    expect(keys()).toEqual(['folder:Work', 'archive/Loose.md'])
    press('Enter')
    expect(keys()).toEqual(['folder:Work', 'archive/Work/Plan.md', 'archive/Loose.md'])
    press('Enter')
    expect(keys()).toEqual(['folder:Work', 'archive/Loose.md'])
  })

  it('moves the whole folder back with the unarchive key, and only with Vim on', () => {
    show()
    act(() => useStore.setState({ vimMode: false }))
    press('u')
    expect(moveFolderToArea).not.toHaveBeenCalled()
    act(() => useStore.setState({ vimMode: true }))
    press('u')
    expect(moveFolderToArea).toHaveBeenCalledWith('archive', 'Work', 'inbox')
  })

  it('offers no folder move on a server that has none', () => {
    movable = false
    show()
    expect(host.querySelector('[data-archive-row="folder:Work"] button')).toBeNull()
    press('u')
    expect(moveFolderToArea).not.toHaveBeenCalled()
  })
})
