// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseTasksFromBody, TASKS_TAB_PATH } from '@shared/tasks'
import type { TasksViewMode } from '../store'
import { useStore } from '../store'
import { makeLeaf } from '../lib/pane-layout'
import { TasksView } from './TasksView'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function isoToday(offset = 0): string {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

let host: HTMLDivElement
let root: Root
let originalState: ReturnType<typeof useStore.getState>

// Four tasks: one open and due tomorrow, one done, one cancelled, and one
// forwarded with no date. Each view shows a different set of them.
const BODY = [
  `- [ ] Book the room due:${isoToday(1)} #launch`,
  `- [x] Send the invites due:${isoToday(1)} #launch`,
  `- [-] Order the cake due:${isoToday(1)} #launch`,
  '- [>] Print the posters #launch [[Elsewhere]]',
  ''
].join('\n')

function mount(viewMode: TasksViewMode, filter = ''): void {
  originalState = useStore.getState()
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  const leaf = makeLeaf([TASKS_TAB_PATH], TASKS_TAB_PATH)
  const tasks = parseTasksFromBody(BODY, { path: 'Launch.md', title: 'Launch', folder: 'inbox' })
  useStore.setState({
    vimMode: false,
    paneLayout: leaf,
    activePaneId: leaf.id,
    focusedPanel: 'tasks',
    tasksViewMode: viewMode,
    kanbanGroupBy: 'status',
    vaultTasks: tasks,
    tasksLoading: false,
    tasksFilter: filter,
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

const count = (): string => host.querySelector('[data-tasks-count]')!.textContent!.trim()

describe('the Tasks header counts what the view on screen shows', () => {
  it('counts every task in the list, which has a group for each', () => {
    mount('list')
    expect(count()).toBe('4 total')
  })

  it('counts on the calendar only what it shows: open tasks, and a forwarded one only with a date', () => {
    mount('calendar')
    expect(count()).toBe('1 total')
  })

  it('counts on the board only its cards: no forwarded or cancelled column', () => {
    mount('kanban')
    // The open task and the done one, which has a Done column.
    expect(count()).toBe('2 total')
  })

  it('reads "0 of 2" over a board whose only match has no column, where it read "1 of 4"', () => {
    // Found on the Android walk: a filter that matched a forwarded task.
    mount('kanban', 'posters')
    expect(count()).toBe('0 of 2')
  })
})

describe('the calendar day under a filter', () => {
  it('says the day has no match, not how to schedule a task', () => {
    mount('calendar', 'nothing matches this')
    const empty = host.querySelector('[data-calendar-day-empty]')!
    expect(empty.textContent).toBe('Nothing on this day matches the filter.')
  })

  it('still tells how to schedule a task when there is no filter', () => {
    mount('calendar')
    // Today is empty: the open task is due tomorrow.
    const empty = host.querySelector('[data-calendar-day-empty]')!
    expect(empty.textContent).not.toContain('matches the filter')
    expect(empty.textContent).toMatch(/Nothing scheduled/)
  })
})
