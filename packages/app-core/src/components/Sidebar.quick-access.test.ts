// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoteFolder, NoteMeta } from '@shared/ipc'
import { revealNoteInSidebar } from '../lib/sidebar-focus'
import { sidebarCommandPlan } from '../lib/sidebar-note-actions'
import type { InterfaceStyle } from '../lib/interface-style'
import { useStore } from '../store'
import { useCloudSyncStatusStore } from '../lib/cloud-auto-sync'
import { Sidebar } from './Sidebar'
import { VimNav } from './VimNav'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function note(path: string, folder: NoteFolder): NoteMeta {
  return {
    path,
    title: path.split('/').pop()!.replace(/\.md$/, ''),
    folder,
    siblingOrder: 0,
    createdAt: 0,
    updatedAt: 0,
    size: 0,
    tags: [],
    wikilinks: [],
    hasAttachments: false,
    assetEmbeds: [],
    excerpt: ''
  }
}

let host: HTMLDivElement
let root: Root
let originalState: ReturnType<typeof useStore.getState>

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
  useStore.setState({
    vault: { root: '/v', name: 'v' },
    notes: [
      note('inbox/One.md', 'inbox'),
      note('inbox/Two.md', 'inbox'),
      note('quick/Scratch.md', 'quick'),
      note('inbox/Daily Notes/2026-12-30.md', 'inbox')
    ],
    vaultSettings: {
      ...originalState.vaultSettings,
      dailyNotes: { ...originalState.vaultSettings.dailyNotes, enabled: true }
    },
    workflowsEnabled: true,
    oneLineEnabled: true,
    atlasEnabled: true,
    collapsedFolders: [],
    unifiedSidebar: true,
    sidebarOpen: true,
    selectedPath: null,
    focusedPanel: 'sidebar',
    sidebarCursorIndex: 0,
    refreshNotes: vi.fn(async () => {})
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

const render = async (interfaceStyle: InterfaceStyle): Promise<void> => {
  useStore.setState({ interfaceStyle })
  await act(async () => root.render(createElement(Sidebar)))
}
const hide = async (): Promise<void> => {
  await act(async () => useStore.getState().setShowQuickAccess(false))
}
const rowNumbers = (): number[] =>
  [...host.querySelectorAll<HTMLElement>('[data-sidebar-idx]')]
    .map((row) => Number(row.dataset.sidebarIdx))
    .sort((a, b) => a - b)
const row = (selector: string): HTMLElement | null => host.querySelector<HTMLElement>(selector)

describe.each<InterfaceStyle>(['default', 'minimal'])('Quick access hidden, %s interface (#1217)', (style) => {
  it('takes the heading and every row under it away, and leaves no gap in the numbers j and k follow', async () => {
    await render(style)
    expect(host.textContent).toContain('Quick access')
    expect(row('[data-sidebar-type="tasks"]')).not.toBeNull()
    expect(row('[data-sidebar-folder="quick"]')).not.toBeNull()

    await hide()
    expect(host.textContent).not.toContain('Quick access')
    for (const label of ['Workflows', 'Atlas', 'One line a day']) expect(host.textContent).not.toContain(label)
    expect(row('[data-sidebar-type="tasks"]')).toBeNull()
    expect(row('[data-sidebar-folder="quick"]')).toBeNull()
    expect(row('[data-sidebar-path="quick/Scratch.md"]')).toBeNull()
    expect(row('[data-sidebar-path="inbox/One.md"]')).not.toBeNull()
    const numbers = rowNumbers()
    expect(numbers).toEqual(numbers.map((_, i) => i))
  })

  it.each([
    ['Tasks', '[data-sidebar-type="tasks"]'],
    ['the last quick note', '[data-sidebar-path="quick/Scratch.md"]']
  ])('moves the cursor from %s to the first row after the section', async (_name, selector) => {
    await render(style)
    await act(async () => useStore.getState().setSidebarCursorIndex(Number(row(selector)!.dataset.sidebarIdx)))
    expect(host.querySelectorAll('.vim-cursor, .vim-cursor-on-active')).toHaveLength(1)

    await hide()
    expect(useStore.getState().focusedPanel).toBe('sidebar')
    const inbox = row('[data-sidebar-type="folder"][data-sidebar-key="inbox:"]')!
    expect(useStore.getState().sidebarCursorIndex).toBe(Number(inbox.dataset.sidebarIdx))
    expect(host.querySelectorAll('.vim-cursor, .vim-cursor-on-active')).toHaveLength(1)
  })

})

// The default interface keeps Cloud in the status bar, outside the sidebar.
it('keeps Cloud beside the vault name in the minimal interface, signed out included', async () => {
  useCloudSyncStatusStore.setState({ phase: 'disconnected', error: null })
  await render('minimal')
  await hide()
  expect(host.querySelectorAll('[data-cloud-sync-compact]')).toHaveLength(1)
})

describe('notes that lived under Quick access', () => {
  it('shows daily notes in their own folder under Notes while the section is hidden', async () => {
    await render('default')
    expect(row('[data-sidebar-datenav-key]')).not.toBeNull()
    expect(row('[data-sidebar-type="folder"][data-sidebar-key="inbox:Daily Notes"]')).toBeNull()

    await hide()
    expect(row('[data-sidebar-datenav-key]')).toBeNull()
    expect(row('[data-sidebar-type="folder"][data-sidebar-key="inbox:Daily Notes"]')).not.toBeNull()
    expect(row('[data-sidebar-path="inbox/Daily Notes/2026-12-30.md"]')).not.toBeNull()
  })

  it('reveals a quick note in the Quick Notes view, as it has no row', async () => {
    const openQuickNotesView = vi.fn(async () => {})
    useStore.setState({ openQuickNotesView, showQuickAccess: false })
    await render('default')
    await act(async () => revealNoteInSidebar('quick/Scratch.md'))
    expect(openQuickNotesView).toHaveBeenCalledTimes(1)
  })

  // setView alone only picks a row the sidebar no longer has.
  describe.each(['click', 'Enter'])('a favorite Quick Notes folder, by %s', (how) => {
    const openFavorite = async (subpath: string, showQuickAccess: boolean) => {
      const spies = {
        openFolderGallery: vi.fn(async () => {}),
        openDatabase: vi.fn(async () => {}),
        setView: vi.fn()
      }
      useStore.setState({
        ...spies,
        showQuickAccess,
        vimMode: true,
        folders: [{ folder: 'quick', subpath, siblingOrder: 0 }] as never,
        vaultSettings: { ...useStore.getState().vaultSettings, favorites: [`quick:${subpath}`] }
      })
      useStore.setState({ interfaceStyle: 'default' })
      await act(async () =>
        root.render(createElement('div', null, createElement(Sidebar), createElement(VimNav)))
      )
      const favorite = row(`[data-sidebar-type="folder"][data-sidebar-subpath="${subpath}"]`)!
      await act(async () => useStore.getState().setSidebarCursorIndex(Number(favorite.dataset.sidebarIdx)))
      await act(async () => {
        if (how === 'click') favorite.click()
        else
          document.body.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })
          )
      })
      return spies
    }

    it('opens as a gallery while the section is hidden', async () => {
      const { openFolderGallery, setView } = await openFavorite('Ideas', false)
      expect(openFolderGallery).toHaveBeenCalledWith('quick', 'Ideas')
      expect(setView).not.toHaveBeenCalled()
    })

    it('opens the grid when the folder is a database', async () => {
      const { openDatabase, openFolderGallery } = await openFavorite('Books.base', false)
      expect(openDatabase).toHaveBeenCalledWith('quick/Books.base/data.csv')
      expect(openFolderGallery).not.toHaveBeenCalled()
    })

    it('still picks its row while the section shows', async () => {
      const { openFolderGallery, setView } = await openFavorite('Ideas', true)
      expect(setView).toHaveBeenCalledWith({ kind: 'folder', folder: 'quick', subpath: 'Ideas' })
      expect(openFolderGallery).not.toHaveBeenCalled()
    })
  })

  it('leaves a selection when they leave the sidebar, so a delete cannot take them along', async () => {
    await render('default')
    const select = async (path: string): Promise<void> => {
      await act(async () =>
        row(`[data-sidebar-path="${path}"]`)!.dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true })
        )
      )
    }
    await select('quick/Scratch.md')
    await select('inbox/One.md')
    await select('inbox/Two.md')
    const trashed = async (): Promise<readonly string[]> => {
      await act(async () =>
        useStore
          .getState()
          .setSidebarCursorIndex(Number(row('[data-sidebar-path="inbox/One.md"]')!.dataset.sidebarIdx))
      )
      const plan = sidebarCommandPlan('trash')
      return plan && 'paths' in plan ? plan.paths : []
    }
    expect(await trashed()).toContain('quick/Scratch.md')

    await hide()
    expect([...(await trashed())].sort()).toEqual(['inbox/One.md', 'inbox/Two.md'])
  })
})
