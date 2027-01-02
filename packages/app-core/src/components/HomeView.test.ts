// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { NoteMeta } from '@shared/ipc'
import type { VaultTask } from '@shared/tasks'
import { useStore } from '../store'
import { HomeView } from './HomeView'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const focusEditorNormalMode = vi.hoisted(() => vi.fn())
vi.mock('../lib/editor-focus', () => ({ focusEditorNormalMode }))

function note(title: string, updatedAt: number): NoteMeta {
  return {
    path: `inbox/${title}.md`,
    title,
    folder: 'inbox',
    siblingOrder: 0,
    createdAt: 0,
    updatedAt,
    size: 0,
    tags: [],
    wikilinks: [],
    hasAttachments: false,
    assetEmbeds: [],
    excerpt: ''
  }
}

describe('HomeView: opening a note hands the keyboard to the editor (#863)', () => {
  let host: HTMLDivElement
  let root: Root
  let originalState: ReturnType<typeof useStore.getState>
  let selectNote: Mock<ReturnType<typeof useStore.getState>['selectNote']>

  beforeEach(() => {
    originalState = useStore.getState()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    focusEditorNormalMode.mockClear()
    selectNote = vi.fn(async () => {})
    useStore.setState({
      notes: [note('Support', 2), note('Plans', 1)],
      folders: [],
      vaultTasks: [],
      tasksLoading: true,
      refreshTasks: vi.fn(async () => {}),
      selectNote,
      vaultSettings: { ...originalState.vaultSettings, favorites: ['inbox/Plans.md'] }
    })
    act(() => root.render(createElement(HomeView, { sidebarOpen: true, onShowSidebar: () => {} })))
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useStore.setState(originalState, true)
  })

  const click = async (selector: string): Promise<void> => {
    const row = host.querySelector<HTMLButtonElement>(selector)
    expect(row).not.toBeNull()
    await act(async () => {
      row!.click()
    })
  }

  it('from a recent note', async () => {
    await click('[data-home-section="recent"] [data-home-note-path="inbox/Support.md"]')
    expect(selectNote).toHaveBeenCalledWith('inbox/Support.md')
    expect(focusEditorNormalMode).toHaveBeenCalledTimes(1)
  })

  it('from a favorite note', async () => {
    await click('[data-home-favorite="note"][data-home-note-path="inbox/Plans.md"]')
    expect(selectNote).toHaveBeenCalledWith('inbox/Plans.md')
    expect(focusEditorNormalMode).toHaveBeenCalledTimes(1)
  })

  it('names a new note first: New note focuses its title field, like every other New note button', async () => {
    const createAndOpen = vi.fn(async () => {})
    act(() => useStore.setState({ createAndOpen }))
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'New note')
    expect(button).toBeDefined()
    await act(async () => {
      button!.click()
    })
    expect(createAndOpen).toHaveBeenCalledWith('inbox', '', { focusTitle: true })
  })

  it('offers a new line only while One line a day is turned on', async () => {
    const openOneLineView = vi.fn(async () => {})
    const button = (): HTMLButtonElement | undefined =>
      [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'New line')
    act(() => useStore.setState({ openOneLineView, oneLineEnabled: false }))
    expect(button()).toBeUndefined()
    act(() => useStore.setState({ oneLineEnabled: true }))
    await act(async () => button()!.click())
    expect(openOneLineView).toHaveBeenCalledTimes(1)
  })

  it('only once the note has opened', async () => {
    let opened: () => void = () => {}
    selectNote.mockImplementation(() => new Promise<void>((resolve) => (opened = resolve)))
    await click('[data-home-section="recent"] [data-home-note-path="inbox/Support.md"]')
    expect(focusEditorNormalMode).not.toHaveBeenCalled()
    await act(async () => opened())
    expect(focusEditorNormalMode).toHaveBeenCalledTimes(1)
  })
})

describe('HomeView: Today leaves empty tasks out (#1026)', () => {
  let host: HTMLDivElement
  let root: Root
  let originalState: ReturnType<typeof useStore.getState>

  function isoOffset(days: number): string {
    const now = new Date()
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  function task(id: string, content: string, due: string): VaultTask {
    return {
      id,
      sourcePath: `inbox/${id}.md`,
      noteTitle: `Note ${id}`,
      noteFolder: 'inbox',
      lineNumber: 0,
      taskIndex: 0,
      rawText: `- [ ] ${content}`.trimEnd(),
      content,
      checked: false,
      forwarded: false,
      cancelled: false,
      inProgress: false,
      waiting: false,
      tags: [],
      due
    }
  }

  // Five real tasks, one of them late, and a daily-note template's two
  // placeholders: yesterday's (now overdue) and today's.
  const TASKS = [
    task('a-late', 'Renew the passport', isoOffset(-2)),
    task('b', 'Call the bank', isoOffset(0)),
    task('c', 'Water the plants', isoOffset(0)),
    task('d', 'Book the dentist', isoOffset(0)),
    task('e', 'Send the invoice', isoOffset(0)),
    task('blank-late', '', isoOffset(-1)),
    task('blank-today', '', isoOffset(0))
  ]

  beforeEach(() => {
    originalState = useStore.getState()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    useStore.setState({
      notes: [],
      folders: [],
      vaultTasks: TASKS,
      tasksLoading: false,
      showArchivedTasks: false,
      refreshTasks: vi.fn(async () => {})
    })
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useStore.setState(originalState, true)
  })

  const section = (): Element => host.querySelector('[data-home-section="today"]')!
  const rows = (): string[] =>
    [...section().querySelectorAll('li')].map((li) => li.textContent ?? '')

  it('lists only real tasks, and the overdue badge and "+N more" count only them', () => {
    useStore.setState({ hideEmptyTasks: true })
    act(() => root.render(createElement(HomeView, { sidebarOpen: true, onShowSidebar: () => {} })))
    expect(rows()).toHaveLength(5)
    expect(rows().some((text) => text.includes('- [ ]'))).toBe(false)
    expect(section().textContent).toContain('1 overdue')
    expect(section().textContent).not.toMatch(/more tasks?/)

    // Off, they show again and count again.
    act(() => useStore.setState({ hideEmptyTasks: false }))
    expect(rows()).toHaveLength(6)
    expect(section().textContent).toContain('2 overdue')
    expect(section().textContent).toContain('+1 more task')
  })

  it('says all clear when the day holds only placeholders', () => {
    useStore.setState({ hideEmptyTasks: true, vaultTasks: TASKS.filter((t) => t.content === '') })
    act(() => root.render(createElement(HomeView, { sidebarOpen: true, onShowSidebar: () => {} })))
    expect(rows()).toHaveLength(0)
    expect(section().textContent).toContain('No open tasks. All clear.')
    expect(section().textContent).not.toContain('overdue')
  })

  it('leaves out the Recent heading while there is nothing recent', () => {
    useStore.setState({ notes: [] })
    act(() => root.render(createElement(HomeView, { sidebarOpen: true, onShowSidebar: vi.fn() })))
    const section = host.querySelector('[data-home-section="recent"]')
    expect(section?.textContent).not.toContain('Recent')
    expect(section?.textContent).toContain('New note')
  })
})

describe('HomeView without its greeting (#1217)', () => {
  let host: HTMLDivElement
  let root: Root
  let originalState: ReturnType<typeof useStore.getState>

  beforeEach(() => {
    originalState = useStore.getState()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    useStore.setState({
      notes: [note('Support', 2)],
      folders: [],
      vaultTasks: [],
      tasksLoading: true,
      refreshTasks: vi.fn(async () => {})
    })
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useStore.setState(originalState, true)
  })

  const render = (sidebarOpen: boolean): void =>
    act(() => root.render(createElement(HomeView, { sidebarOpen, onShowSidebar: () => {} })))

  it('drops the greeting and the date, and keeps everything else', () => {
    render(true)
    expect(host.querySelector('h1')?.textContent).toMatch(/^Good (morning|afternoon|evening)$/)

    act(() => useStore.getState().setShowHomeGreeting(false))
    expect(host.querySelector('h1')).toBeNull()
    // Nothing left in the header, so `empty:hidden` takes its margin away too.
    // The element stays: the phone apps put their vault button in it.
    const header = host.querySelector('[data-home-nav] header')
    expect(header?.childNodes).toHaveLength(0)
    expect(header?.className).toContain('empty:hidden')
    expect(host.textContent).toContain('New note')
    expect(host.querySelector('[data-home-section="recent"]')?.textContent).toContain('Support')
    expect(host.querySelector('[data-home-section="today"]')).not.toBeNull()
  })

  it('keeps the way back to a hidden sidebar', () => {
    useStore.setState({ showHomeGreeting: false })
    render(false)
    expect([...host.querySelectorAll('button')].some((b) => b.textContent?.startsWith('Sidebar'))).toBe(true)
    expect(host.querySelector('header')?.childNodes).toHaveLength(0)
  })

  it('opens a favorite Quick Notes folder as a gallery when the sidebar has no place for it', () => {
    const openFolderGallery = vi.fn(async () => {})
    useStore.setState({
      openFolderGallery,
      showQuickAccess: false,
      unifiedSidebar: true,
      folders: [{ folder: 'quick', subpath: 'Ideas', siblingOrder: 0 }] as never,
      vaultSettings: { ...originalState.vaultSettings, favorites: ['quick:Ideas'] }
    })
    render(true)
    const row = host.querySelector<HTMLButtonElement>('[data-home-favorite="folder"]')
    expect(row).not.toBeNull()
    act(() => row!.click())
    expect(openFolderGallery).toHaveBeenCalledWith('quick', 'Ideas')
  })
})
