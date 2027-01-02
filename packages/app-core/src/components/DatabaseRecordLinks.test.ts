// @vitest-environment jsdom

// Record links and linked totals as someone uses them: the picker, the menus
// that set the two fields up, and the way to a linked record.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseDoc, DbField, DbView } from '@shared/databases'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { linkedDatabasesFrom } from '@shared/database-relations'
import { recalcDatabase } from '@shared/database-formulas'
import { useStore } from '../store'
import { openDatabaseAtRecord } from '../lib/database-record-jump'
import { useToastStore } from '../lib/toast'
import { DatabaseBoardView } from './DatabaseBoardView'
import { DatabaseTableView } from './DatabaseTableView'

const P = 'Projects.base/data.csv'
const M = 'Milestones.base/data.csv'
const TABLE: DbView = { id: 'v', name: 'Table', type: 'table', filters: [], sorts: [] }

const milestones = (): DatabaseDoc => ({
  version: 1, path: M, title: 'Milestones', idFieldId: 'mid', activeViewId: 'v', views: [TABLE],
  fields: [{ id: 'mid', name: 'id', type: 'text', hidden: true }, { id: 'name', name: 'Name', type: 'text' }, { id: 'cost', name: 'Cost', type: 'number' }],
  rows: ['Alpha', 'Beta', 'Gamma'].map((name, i) => ({ id: `m${i}`, cells: { mid: `m${i}`, name, cost: '10' } }))
})
const LINK: DbField = { id: 'l', name: 'Steps', type: 'relation', relation: { database: 'Milestones.base', key: 'mid' } }
const projects = (more: Partial<DatabaseDoc> = {}): DatabaseDoc => ({
  version: 1, path: P, title: 'Projects', idFieldId: 'pid', activeViewId: 'v', views: [TABLE],
  fields: [{ id: 'pid', name: 'id', type: 'text', hidden: true }, { id: 'name', name: 'Name', type: 'text' }, LINK],
  rows: [{ id: 'p0', cells: { pid: 'p0', name: 'Site', l: 'm0' } }, { id: 'p1', cells: { pid: 'p1', name: 'App', l: '' } }],
  ...more
})

let host: HTMLDivElement
let root: Root

function Live({ board }: { board?: boolean }): JSX.Element | null {
  const doc = useStore((s) => s.databases[P])
  return doc ? createElement(board ? DatabaseBoardView : DatabaseTableView, { csvPath: P, doc, view: doc.views[0], isActive: true }) : null
}
async function show(doc = projects(), others: DatabaseDoc[] = [milestones()], board = false): Promise<void> {
  const put = (path: string, next: DatabaseDoc): void =>
    useStore.setState((s) => ({ databases: { ...s.databases, [path]: recalcDatabase(next, new Date(), linkedDatabasesFrom({ ...s.databases, [path]: next })) } }))
  useStore.setState({
    updateDatabaseRows: put, updateDatabaseSchema: put, vimMode: false, focusedPanel: 'editor',
    databases: Object.fromEntries([doc, ...others].map((d) => [d.path, d]))
  })
  await act(async () => root.render(createElement(Live, { board })))
  await frame()
}
const frame = (): Promise<void> => act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
const held = (): DatabaseDoc => useStore.getState().databases[P]!
const links = (row = 0): string => held().rows[row].cells.l
const grid = (): HTMLElement => host.querySelector<HTMLElement>('[data-zen-db-grid]')!
const td = (row: number, col: number): HTMLElement => host.querySelectorAll<HTMLElement>('tbody tr.group\\/row')[row].querySelectorAll('td')[col + 1]
const picker = (): HTMLElement | null => document.querySelector('[data-db-record-picker]')
const option = (title: string): HTMLButtonElement => [...picker()!.querySelectorAll('button')].find((b) => b.textContent!.includes(title))!
const menuItem = (label: string): HTMLElement =>
  [...document.querySelectorAll<HTMLElement>('[data-ctx-menu] button')].find((b) => b.textContent!.startsWith(label))!
async function press(key: string, init: KeyboardEventInit = {}): Promise<void> {
  await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })))
}
async function click(el: Element): Promise<void> {
  await act(async () => {
    for (const type of ['mousedown', 'mouseup', 'click']) el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
  })
}
async function type(text: string): Promise<void> {
  const input = document.activeElement as HTMLInputElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
/** The cursor on the Steps cell of a row, and its picker open. */
async function openPicker(row = 0): Promise<void> {
  act(() => grid().focus())
  for (let i = 0; i < row; i++) await press('ArrowDown')
  await press('ArrowRight')
  await press('Enter')
  expect(picker()).not.toBeNull()
}

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('CSS', { escape: (text: string) => text })
  useToastStore.setState({ toasts: [] })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

describe('the picker of a Record links cell', () => {
  it('leaves the links alone when Enter is pressed again, or held', async () => {
    await show()
    await openPicker()
    await press('Enter', { repeat: true })
    await press('Enter')
    expect(links()).toBe('m0')
    await type('gam')
    await press('Enter', { repeat: true })
    expect(links()).toBe('m0')
    await press('Enter')
    await press('Enter')
    expect(links()).toBe('m0 m2')
  })

  it('gives the keyboard back when a pick takes the row out of the view', async () => {
    await show(projects({ views: [{ ...TABLE, filters: [{ fieldId: 'l', op: 'isEmpty', value: '' }] }] as DbView[] }))
    await openPicker()
    await type('beta')
    await press('Enter')
    await frame()
    expect(links(1)).toBe('m1')
    expect(picker()).toBeNull()
    expect(document.activeElement).toBe(grid())
  })

  it('closes on Escape from a record too, and not while a word is composed', async () => {
    await show()
    await openPicker()
    await press('Escape', { isComposing: true })
    expect(picker()).not.toBeNull()
    act(() => option('Beta').focus())
    await press('Escape')
    expect(picker()).toBeNull()
  })

  it('does not call a link missing when its database could not be read', async () => {
    await show(projects(), [])
    await openPicker()
    expect(picker()!.textContent).toContain('Not loaded')
    expect(picker()!.textContent).not.toContain('Missing record')
    expect(picker()!.textContent).toContain('Milestones could not be read.')
  })

  it('takes the first press after cells were dragged over', async () => {
    await show()
    act(() => grid().focus())
    await act(async () => {
      td(0, 0).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
      td(0, 1).dispatchEvent(new MouseEvent('mouseover', { bubbles: true, buttons: 1 }))
      window.dispatchEvent(new MouseEvent('mouseup'))
    })
    await press('Escape')
    await press('Enter')
    await click(option('Beta'))
    expect(links()).toBe('m0 m1')
  })

  it('opens from the row menu, where a chip fills the cell', async () => {
    await show()
    act(() => grid().focus())
    await press('ArrowRight')
    await press('F10', { shiftKey: true })
    await click(menuItem('Edit links'))
    expect(picker()).not.toBeNull()
  })

  it('remembers the database that took the place of the one it knew', async () => {
    await show(projects({ fields: projects().fields.map((f) => (f.id === 'l' ? { ...LINK, relation: { ...LINK.relation!, key: 'old' } } : f)) }))
    await openPicker()
    await click(option('Beta'))
    expect(held().fields[2].relation).toEqual({ database: 'Milestones.base', key: 'mid' })
    expect(links()).toBe('m0 m1')
  })
})

describe('turning a column into Record links', () => {
  it('has the ids of the linked records saved with them', async () => {
    const text = projects({ fields: projects().fields.map((f) => (f.id === 'l' ? { id: 'l', name: 'Steps', type: 'text' } : f)) as DbField[] })
    await show({ ...text, rows: [{ id: 'p0', cells: { pid: 'p0', name: 'Site', l: 'Beta' } }] }, [{ ...milestones(), rowIdsUnsaved: true }])
    const written: string[] = []
    const { updateDatabaseRows } = useStore.getState()
    useStore.setState({
      folders: [{ folder: 'inbox', subpath: 'Milestones.base' }],
      vaultSettings: { ...useStore.getState().vaultSettings, primaryNotesLocation: 'root' },
      updateDatabaseRows: (path: string, next: DatabaseDoc) => (written.push(path), updateDatabaseRows(path, next))
    } as never)
    const buttons = host.querySelectorAll<HTMLElement>('thead [title="Field options"], thead [aria-label="Field options"]')
    await click(buttons[buttons.length - 1])
    await click(menuItem('Type: Record links'))
    await click(menuItem('Milestones'))
    await frame()
    expect(links()).toBe('m1')
    expect(written).toEqual([M])
  })
})

describe('setting a linked total up', () => {
  const openFieldMenu = async (at: Partial<DOMRect>): Promise<void> => {
    const button = host.querySelectorAll<HTMLElement>('thead [title="Field options"], thead [aria-label="Field options"]')
    const last = button[button.length - 1]
    last.getBoundingClientRect = () => ({ left: 0, bottom: 0, top: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}), ...at }) as DOMRect
    await click(last)
  }

  it('never reads the column it would replace', async () => {
    await show()
    await openFieldMenu({ left: 300, bottom: 80 })
    await click(menuItem('Type: Linked total'))
    expect(held().fields[2].type).toBe('relation')
    expect(useToastStore.getState().toasts.at(-1)?.message).toContain('Add a Record links field first')
  })

  it('opens where the column menu was, wherever the cursor is', async () => {
    await show()
    await openFieldMenu({ left: 300, bottom: 80 })
    await click(menuItem('Type: Record links'))
    const menu = document.querySelector<HTMLElement>('[data-ctx-menu]')!
    expect([menu.style.left, menu.style.top]).toEqual(['300px', '80px'])
  })
})

describe('on a board', () => {
  const board = (): DatabaseDoc => {
    const doc = projects()
    return {
      ...doc,
      views: [{ ...TABLE, type: 'board', groupByFieldId: 's' }] as DbView[],
      fields: [...doc.fields, { id: 's', name: 'Status', type: 'select', options: [{ value: 'Todo' }] }] as DbField[],
      rows: doc.rows.map((row) => ({ ...row, cells: { ...row.cells, s: 'Todo' } }))
    }
  }

  it('a jump brings the card into view', async () => {
    await show(board(), [milestones()], true)
    useStore.setState({ openNoteInPane: async () => undefined } as never)
    await act(async () => openDatabaseAtRecord(P, 'p1'))
    await frame()
    const scrolled = vi.mocked(HTMLElement.prototype.scrollIntoView).mock.contexts as HTMLElement[]
    expect(scrolled.some((el) => el.dataset.dbBoardCard === 'p1')).toBe(true)
  })

  it('adds a card named by its links without asking for a title it would lose', async () => {
    const doc = board()
    await show({ ...doc, fields: [doc.fields[0], doc.fields[2], doc.fields[1], doc.fields[3]] }, [milestones()], true)
    await click(host.querySelector('[data-db-board-add-card="Todo"]')!)
    expect(host.querySelector('input[placeholder="Card title"]')).toBeNull()
    expect(held().rows).toHaveLength(3)
  })
})
