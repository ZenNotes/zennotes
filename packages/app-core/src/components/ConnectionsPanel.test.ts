// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { NoteContent, NoteMeta } from '@shared/ipc'
import { useStore } from '../store'
import { ConnectionsPanel } from './ConnectionsPanel'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const focusEditorNormalMode = vi.hoisted(() => vi.fn())
vi.mock('../lib/editor-focus', () => ({ focusEditorNormalMode }))
const promptApp = vi.hoisted(() => vi.fn())
vi.mock('../lib/prompt-requests', () => ({ promptApp }))

function meta(title: string): NoteMeta {
  return {
    path: `inbox/${title}.md`,
    title,
    folder: 'inbox',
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

const bodies: Record<string, string> = {
  'inbox/Alpha.md': '# Alpha\n\nSee [[Beta]], and [[Gamma]] which does not exist yet.\n',
  'inbox/Beta.md': '# Beta\n\nBack to [[Alpha]].\n'
}

describe('ConnectionsPanel: following a connection hands the keyboard to the editor (#863)', () => {
  let host: HTMLDivElement
  let root: Root
  let originalState: ReturnType<typeof useStore.getState>
  let selectNote: Mock<ReturnType<typeof useStore.getState>['selectNote']>
  let createAndOpen: Mock<ReturnType<typeof useStore.getState>['createAndOpen']>

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
    originalState = useStore.getState()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    focusEditorNormalMode.mockClear()
    promptApp.mockReset()
    selectNote = vi.fn(async () => {})
    createAndOpen = vi.fn(async () => {})
    ;(window as unknown as { zen: unknown }).zen = {
      readNote: vi.fn(async (path: string) => ({
        ...meta(path.replace(/^inbox\/|\.md$/g, '')),
        body: bodies[path] ?? ''
      }))
    }
    useStore.setState({ notes: [meta('Alpha'), meta('Beta')], assetFiles: [], selectNote, createAndOpen })
    const note: NoteContent = { ...meta('Alpha'), body: bodies['inbox/Alpha.md'] }
    await act(async () => root.render(createElement(ConnectionsPanel, { note })))
  })

  afterEach(() => {
    act(() => root.unmount())
    vi.useRealTimers()
    host.remove()
    useStore.setState(originalState, true)
  })

  const rowsFor = (path: string): HTMLButtonElement[] => [
    ...host.querySelectorAll<HTMLButtonElement>(`[data-connections-type="note"][data-connections-path="${path}"]`)
  ]

  it('shows indexed Markdown backlinks immediately and reuses unchanged mention text', async () => {
    const target = { ...meta('Alpha'), aliases: ['Nickname'], markdownHrefs: [] }
    const source = { ...meta('Travel'), markdownHrefs: ['Alpha.md'] }
    const read = vi.fn(async () => {
      // Exercise the yield after a batch takes more than the 8 ms budget.
      vi.advanceTimersByTime(10)
      return { ...source, body: 'Nickname' }
    })
    Object.assign(window.zen, { readNote: read })
    act(() => {
      useStore.setState({ notes: [target, source] })
      root.render(createElement(ConnectionsPanel, { note: { ...target, body: '' } }))
    })
    expect(rowsFor(source.path)).toHaveLength(1)
    expect(host.textContent).toContain('… mentioned')
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(host.textContent).toContain('1 mentioned')
    await act(async () => useStore.setState({ notes: [target, { ...source, markdownHrefs: [] }] }))
    expect(read).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('0 in')
    await act(async () => useStore.setState({ notes: [target, { ...source, updatedAt: 1 }] }))
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(read).toHaveBeenCalledTimes(2)
    expect(host.textContent).toContain('1 mentioned')
  })

  it('from a link out of the note', async () => {
    await act(async () => rowsFor('inbox/Beta.md')[0]!.click())
    expect(selectNote).toHaveBeenCalledWith('inbox/Beta.md')
    expect(focusEditorNormalMode).toHaveBeenCalledTimes(1)
  })

  it('from a backlink', async () => {
    // Beta shows twice: linked from Alpha, and linking back to it.
    const rows = rowsFor('inbox/Beta.md')
    expect(rows).toHaveLength(2)
    await act(async () => rows[1]!.click())
    expect(selectNote).toHaveBeenCalledWith('inbox/Beta.md')
    expect(focusEditorNormalMode).toHaveBeenCalledTimes(1)
  })

  it('only once the note has opened', async () => {
    let opened: () => void = () => {}
    selectNote.mockImplementation(() => new Promise<void>((resolve) => (opened = resolve)))
    await act(async () => rowsFor('inbox/Beta.md')[0]!.click())
    expect(focusEditorNormalMode).not.toHaveBeenCalled()
    await act(async () => opened())
    expect(focusEditorNormalMode).toHaveBeenCalledTimes(1)
  })

  it('after creating the note a missing link names', async () => {
    promptApp.mockResolvedValue('inbox/Gamma.md')
    const missing = host.querySelector<HTMLButtonElement>('[data-connections-type="missing"]')
    expect(missing).not.toBeNull()
    await act(async () => missing!.click())
    expect(createAndOpen).toHaveBeenCalledWith('inbox', '', { title: 'Gamma' })
    expect(focusEditorNormalMode).toHaveBeenCalledTimes(1)
  })
})

describe('ConnectionsPanel: a row where nothing can hover', () => {
  let host: HTMLDivElement
  let root: Root
  let originalState: ReturnType<typeof useStore.getState>

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
    originalState = useStore.getState()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    ;(window as unknown as { zen: unknown }).zen = {
      readNote: vi.fn(async (path: string) => ({
        ...meta(path.replace(/^inbox\/|\.md$/g, '')),
        body: bodies[path] ?? ''
      }))
    }
    const alpha = { ...meta('Alpha'), wikilinks: ['Beta'] }
    useStore.setState({
      notes: [alpha, meta('Beta')],
      selectedPath: alpha.path,
      activeNote: { ...alpha, body: bodies[alpha.path] }
    } as never)
    await act(async () =>
      root.render(
        createElement(ConnectionsPanel, {
          note: { ...alpha, body: bodies[alpha.path] } as NoteContent
        } as never)
      )
    )
  })

  afterEach(() => {
    act(() => root.unmount())
    vi.useRealTimers()
    host.remove()
    useStore.setState(originalState, true)
  })

  const row = (): HTMLElement =>
    host.querySelector<HTMLElement>('[data-connections-type="note"]')!

  it('marks the hover chip for the rule that hides it on touch', () => {
    const chip = row().querySelector('[data-connection-hover-chip]')
    expect(chip?.textContent).toBe('hover')
    expect(chip?.classList.contains('zn-hover-only')).toBe(true)
  })

  it('opens no preview under a finger, and still does under a pointer', async () => {
    const enter = (pointerType: string): void => {
      const event = new MouseEvent('pointerover', { bubbles: true })
      Object.defineProperty(event, 'pointerType', { value: pointerType })
      row().dispatchEvent(event)
    }
    const preview = (): Element | null => document.querySelector('.note-hover-preview')
    vi.useFakeTimers()
    try {
      await act(async () => {
        enter('touch')
        vi.advanceTimersByTime(1000)
      })
      expect(preview()).toBeNull()
      await act(async () => {
        enter('mouse')
        vi.advanceTimersByTime(1000)
      })
    } finally {
      vi.useRealTimers()
    }
    // The preview takes about 200 ms here, but sharing the CPU with the
    // desktop suite in one turbo run pushed it past waitFor's 1 s default.
    await vi.waitFor(() => expect(preview()).not.toBeNull(), { timeout: 5000 })
  })
})
