// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TASKS_TAB_PATH } from '@shared/tasks'
import { makeLeaf } from '../lib/pane-layout'
import { TASK_FILTER_WIDTH_VAR, taskFilterBoxWidth } from '../lib/tasks-filter'
import { useStore } from '../store'
import { TasksView } from './TasksView'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root
let originalState: ReturnType<typeof useStore.getState>

function mount(vimMode: boolean, tasksLoading = false): void {
  originalState = useStore.getState()
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  const leaf = makeLeaf([TASKS_TAB_PATH], TASKS_TAB_PATH)
  useStore.setState({
    vimMode,
    paneLayout: leaf,
    activePaneId: leaf.id,
    vaultTasks: [],
    tasksLoading,
    tasksFilter: '',
    refreshTasks: vi.fn(async () => {})
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root.render(createElement(TasksView)))
}

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  useStore.setState(originalState, true)
})

const filter = (): HTMLInputElement =>
  host.querySelector<HTMLInputElement>('[data-tasks-header] input')!

describe('the Tasks header', () => {
  it('names the / key only in Vim mode, which is the only place it works', () => {
    mount(false)
    expect(filter().placeholder).toBe('Filter…')
    act(() => root.unmount())
    host.remove()
    useStore.setState(originalState, true)
    mount(true)
    expect(filter().placeholder).toBe('Filter…  /  to focus')
  })

  it('gives the filter the width of what it holds, and lets it shrink first', () => {
    // At rest, and for a short query, the 14rem it always was.
    expect(taskFilterBoxWidth('')).toBe('clamp(14rem, calc(0ch + 2rem), 30rem)')
    // A `where:` query asks for its own length, and never for more than 30rem.
    const query = 'where: due:overdue priority:high -#someday'
    expect(taskFilterBoxWidth(query)).toBe(`clamp(14rem, calc(${query.length}ch + 2rem), 30rem)`)

    mount(false)
    // The width reaches the box as a variable that a class reads. An inline
    // width would beat the rule the phone shells size this box with: found
    // on the Android candidate before any build shipped.
    expect(filter().style.width).toBe('')
    expect(filter().style.getPropertyValue(TASK_FILTER_WIDTH_VAR)).toBe(taskFilterBoxWidth(''))
    expect(filter().classList.contains(`w-[var(${TASK_FILTER_WIDTH_VAR})]`)).toBe(true)
    // No fixed width class left to fight it, and the box is still the first
    // thing to give way on a narrow pane.
    expect(filter().classList.contains('w-56')).toBe(false)
    expect(filter().classList.contains('shrink')).toBe(true)
    expect(filter().classList.contains('max-w-full')).toBe(true)
    expect(filter().classList.contains('min-w-24')).toBe(true)
  })

  it('keeps a phone keyboard from capitalizing or correcting the filter', () => {
    mount(false)
    const box = filter()
    // The iPhone candidate's box read "Where:" after the first key.
    expect(box.getAttribute('autocapitalize')).toBe('none')
    expect(box.getAttribute('autocorrect')).toBe('off')
    expect(box.getAttribute('spellcheck')).toBe('false')
    expect(box.getAttribute('autocomplete')).toBe('off')
  })

  it('wraps rather than pushing its buttons off a narrow pane', () => {
    mount(false, true)
    const header = host.querySelector<HTMLElement>('[data-tasks-header]')!
    expect(header.classList.contains('flex-wrap')).toBe(true)
    expect(header.textContent).toContain('scanning')
    expect(header.textContent).toContain('Refresh')
  })
})
