// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store'
import { TagsPanel } from './TagsPanel'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('TagsPanel', () => {
  const originalState = useStore.getState()
  let host: HTMLElement
  let root: Root
  const openTagView = vi.fn(async () => {})

  const note = (path: string, tags: string[]): unknown => ({
    path,
    title: path,
    folder: 'inbox',
    tags,
    updatedAt: 0
  })
  const open = (vimMode: boolean): void => {
    useStore.setState({
      vimMode,
      notes: [note('a.md', ['focus', 'design/type']), note('b.md', ['focus'])],
      activeNote: null,
      selectedTags: [],
      collapsedTagNodes: [],
      nestedTags: true,
      openTagView,
      tagsPanelOpen: true
    } as never)
    act(() => root.render(createElement(TagsPanel)))
  }
  const panel = (): HTMLElement => document.querySelector<HTMLElement>('[data-tags-panel]')!
  const cursor = (): string | undefined =>
    panel().querySelector<HTMLElement>('[data-cursor]')?.dataset.tagsPanelTag
  const press = (key: string): void => {
    act(() => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      )
    })
  }

  beforeEach(() => {
    openTagView.mockClear()
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useStore.setState(originalState, true)
  })

  it('counts the notes of each tag and says so to a screen reader', () => {
    open(false)
    const labels = [...panel().querySelectorAll('[role="option"]')].map((el) =>
      el.getAttribute('aria-label')
    )
    expect(labels).toEqual(['design', '#design/type, 1', '#focus, 2'])
  })

  it('with Vim on, letters move and / finds', () => {
    open(true)
    expect(document.activeElement).toBe(panel())
    press('j')
    expect(cursor()).toBe('design/type')
    press('G')
    expect(cursor()).toBe('focus')
    press('/')
    expect(document.activeElement?.tagName).toBe('INPUT')
  })

  it('with Vim off, a letter is typed, never a command', () => {
    open(false)
    expect(document.activeElement?.tagName).toBe('INPUT')
    press('j')
    expect(cursor()).toBe('design')
    press('ArrowDown')
    expect(cursor()).toBe('design/type')
  })

  it('Space picks and stays, Enter opens and closes', async () => {
    open(true)
    press('G')
    press(' ')
    expect(openTagView).toHaveBeenCalledWith('focus')
    expect(useStore.getState().tagsPanelOpen).toBe(true)
    press('Enter')
    await act(async () => {})
    expect(useStore.getState().tagsPanelOpen).toBe(false)
  })

  it('a grouping node folds instead of being picked', () => {
    open(true)
    press(' ')
    expect(openTagView).not.toHaveBeenCalled()
    expect(useStore.getState().collapsedTagNodes).toContain('design')
  })
})
