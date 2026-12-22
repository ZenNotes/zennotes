// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseDoc, DbField } from '@shared/databases'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { recalcDatabase } from '@shared/database-formulas'
import { useStore } from '../store'
import { getConfirmRequest, settleConfirmRequest } from '../lib/confirm-requests'
import { requestDatabaseViewCommand } from '../lib/database-view-commands'
import { isMacPlatform } from '../lib/keymaps'
import { useToastStore } from '../lib/toast'
import { DatabaseTableView } from './DatabaseTableView'

const CSV = 'Budget.base/data.csv'

const budget = (): DatabaseDoc => ({
  version: 1,
  path: CSV,
  title: 'Budget',
  idFieldId: 'id',
  activeViewId: 'table',
  fields: [
    { id: 'id', name: 'id', type: 'text', hidden: true },
    { id: 'name', name: 'Category', type: 'text' },
    { id: 'plan', name: 'Budget', type: 'number' },
    { id: 'spent', name: 'Actual', type: 'number' },
    { id: 'left', name: 'Left', type: 'number' }
  ],
  views: [{ id: 'table', name: 'Table', type: 'table', filters: [], sorts: [] }],
  rows: [
    { id: 'a', cells: { id: 'a', name: 'Rent', plan: '2400', spent: '2400' } },
    { id: 'b', cells: { id: 'b', name: 'Food', plan: '800', spent: '650.5' } },
    { id: 'c', cells: { id: 'c', name: 'Fun', plan: '300', spent: '410' } }
  ]
})

let host: HTMLDivElement
let root: Root
const deleteDatabaseRows = vi.fn(async () => {})

/** The Table over the live store, so what a key writes is what is drawn. */
function Live(): JSX.Element | null {
  const doc = useStore((s) => s.databases[CSV])
  return doc ? createElement(DatabaseTableView, { csvPath: CSV, doc, view: doc.views[0], isActive: true }) : null
}

const doc = (): DatabaseDoc => useStore.getState().databases[CSV]!
const field = (id: string): DbField => doc().fields.find((f) => f.id === id)!
const grid = (): HTMLElement => host.querySelector<HTMLElement>('[data-zen-db-grid]')!
const td = (row: number, col: number): HTMLElement =>
  host.querySelectorAll<HTMLElement>('tbody tr.group\\/row')[row].querySelectorAll('td')[col + 1]
const bar = (): HTMLInputElement => host.querySelector<HTMLInputElement>('[data-db-formula-bar] input')!
const tool = (name: string): HTMLButtonElement => host.querySelector<HTMLButtonElement>(`[data-db-tool="${name}"]`)!
const menu = (): HTMLElement | null => document.querySelector('[data-ctx-menu]')
const inBlock = (): number => host.querySelectorAll('[data-db-in-block]').length

async function show(start: DatabaseDoc = budget(), vimMode = false): Promise<void> {
  const put = (_csv: string, next: DatabaseDoc): void => {
    useStore.setState((s) => ({ databases: { ...s.databases, [CSV]: recalcDatabase(next) } }))
  }
  useStore.setState({
    deleteDatabaseRows,
    updateDatabaseRows: put,
    updateDatabaseSchema: put,
    vimMode,
    focusedPanel: 'editor',
    databases: { [CSV]: recalcDatabase(start) }
  })
  await act(async () => root.render(createElement(Live)))
  await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
  act(() => grid().focus())
}

async function press(key: string, init: KeyboardEventInit = {}, on: Element = document.activeElement!): Promise<void> {
  await act(async () => {
    on.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
  })
}
async function keys(...list: string[]): Promise<void> {
  for (const key of list) await press(key)
}
const mouse = (el: Element, type: string, init: MouseEventInit = {}): Promise<void> =>
  act(async () => void el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init })))
async function click(el: Element, init: MouseEventInit = {}): Promise<void> {
  await mouse(el, 'mousedown', init)
  await mouse(el, 'mouseup', init)
  await mouse(el, 'click', init)
}
async function choose(label: string): Promise<void> {
  const row = [...menu()!.querySelectorAll('button')].find((b) => b.querySelector('.truncate')?.textContent === label)
  expect(row, label).toBeTruthy()
  await act(async () => row!.click())
}
async function type(input: HTMLInputElement, text: string): Promise<void> {
  await act(async () => {
    input.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.setSelectionRange(text.length, text.length)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function answer(ok: boolean): Promise<string> {
  const request = getConfirmRequest()!
  await act(async () => {
    settleConfirmRequest(request, ok)
    await new Promise((resolve) => setTimeout(resolve))
  })
  return request.options.title
}

beforeEach(() => {
  Object.defineProperty(window, 'zen', { configurable: true, value: { getCapabilities: () => ({}) } })
  Element.prototype.scrollIntoView = () => {}
  deleteDatabaseRows.mockClear()
  useToastStore.setState({ toasts: [] })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('the formatting bar', () => {
  it('formats the cell at the cursor and leaves the stored value alone', async () => {
    await show()
    await keys('ArrowRight')
    await click(tool('number'))
    await choose('Currency')
    expect(td(0, 1).textContent).toBe('$2,400.00')
    expect(td(1, 1).textContent).toBe('800')
    expect(doc().rows[0].cells.plan).toBe('2400')
    expect(tool('number').textContent).toBe('Currency')
    expect(document.activeElement).toBe(grid())
  })

  it('formats a whole column from its header', async () => {
    await show()
    const header = [...host.querySelectorAll<HTMLButtonElement>('th button')].find((b) => b.textContent === 'Budget')!
    await click(header)
    await click(tool('bold'))
    expect(field('plan').format).toEqual({ bold: true })
    expect(field('plan').cellFormats).toBeUndefined()
    expect(tool('bold').getAttribute('aria-pressed')).toBe('true')
    await click(tool('bold'))
    expect(field('plan').format).toBeUndefined()
  })

  it('formats every cell of a dragged block', async () => {
    await show()
    await mouse(td(0, 1), 'mousedown', { button: 0, buttons: 1 })
    for (const at of [td(1, 1), td(1, 2)]) {
      await act(async () => {
        at.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, buttons: 1 }))
      })
    }
    await mouse(td(1, 2).querySelector('button')!, 'click')
    expect(inBlock()).toBe(4)
    // The click a drag ends with starts no edit.
    expect(td(1, 2).querySelector('input')).toBeNull()
    await click(tool('fill'))
    await choose('Yellow')
    expect(field('plan').cellFormats).toEqual({ a: { fill: 'yellow' }, b: { fill: 'yellow' } })
    expect(field('spent').cellFormats).toEqual({ a: { fill: 'yellow' }, b: { fill: 'yellow' } })
    expect(td(0, 1).style.backgroundColor).toContain('--z-yellow')
  })

  it('offers another currency, decimals, wrapping and a way back to plain', async () => {
    await show()
    await keys('ArrowRight')
    await click(tool('number'))
    await choose('Other currency…')
    await choose('Euro')
    expect(field('plan').cellFormats?.a).toEqual({ number: 'currency', currency: 'EUR' })
    await click(tool('more'))
    await choose('Fewer decimal places')
    expect(field('plan').cellFormats?.a.decimals).toBe(1)
    await click(tool('more'))
    await choose('Wrap text')
    expect(field('plan').cellFormats?.a.wrap).toBe(true)
    await click(tool('more'))
    await choose('Clear formatting')
    expect(field('plan').cellFormats).toBeUndefined()
  })

  it('has every tool in the command palette', async () => {
    await show()
    await act(async () => requestDatabaseViewCommand(CSV, 'format-italic'))
    expect(field('name').cellFormats).toEqual({ a: { italic: true } })
    await act(async () => requestDatabaseViewCommand(CSV, 'format-align'))
    await choose('Right')
    expect(field('name').cellFormats).toEqual({ a: { italic: true, align: 'right' } })
    await act(async () => requestDatabaseViewCommand(CSV, 'edit-formula'))
    expect(document.activeElement).toBe(bar())
    expect(bar().value).toBe('=')
  })
})

describe('the formatting keys', () => {
  it('take Mod+B in either mode, and f pairs with Vim on', async () => {
    await show(budget(), true)
    await press('b', isMacPlatform() ? { metaKey: true } : { ctrlKey: true })
    expect(field('name').cellFormats).toEqual({ a: { bold: true } })
    await keys('f', 'b')
    expect(field('name').cellFormats).toBeUndefined()
    await keys('f', 'r')
    expect(field('name').cellFormats).toEqual({ a: { align: 'right' } })
    await keys('f', 'c')
    expect(menu()?.textContent).toContain('Text color')
  })

  it('leave every letter and = alone with Vim off', async () => {
    await show()
    const before = doc()
    for (const key of 'fbicnlersmvVxdaoOgGhjk='.split('')) await press(key)
    expect(doc()).toBe(before)
    expect(menu()).toBeNull()
    expect(inBlock()).toBe(0)
    expect(document.activeElement).toBe(grid())
  })
})

describe('row numbers', () => {
  const numbers = (): string[] => [...host.querySelectorAll('[data-db-row-number]')].map((n) => n.textContent!)
  const boxes = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('tbody [role="checkbox"][aria-label^="Select row"]')]

  it('count the rows on screen, whatever their order', async () => {
    const start = budget()
    start.views[0].sorts = [{ fieldId: 'plan', direction: 'asc' }]
    await show(start)
    expect(numbers()).toEqual(['1', '2', '3'])
    expect(td(0, 0).textContent).toContain('Fun')
  })

  it('light up with their rows, by click, Shift+click and block', async () => {
    await show()
    await click(boxes()[0])
    expect(boxes().map((b) => b.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false'])
    expect(host.querySelectorAll('[data-db-row-number].text-accent')).toHaveLength(1)
    await click(boxes()[2], { shiftKey: true })
    expect(boxes().map((b) => b.getAttribute('aria-checked'))).toEqual(['true', 'true', 'true'])
    await press('ArrowUp', { shiftKey: true }, grid())
    // A block takes over from the checked rows.
    expect(boxes().map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false'])
    expect(host.querySelectorAll('[data-db-row-number].text-accent')).toHaveLength(2)
  })

  it('can be left out of a view, which then shows its checkboxes as before', async () => {
    await show()
    await click(tool('more'))
    await choose('Show row numbers')
    expect(doc().views[0].hideRowNumbers).toBe(true)
    expect(numbers()).toEqual([])
    await click(boxes()[1])
    expect(host.textContent).toContain('1 selected')
    await click(tool('more'))
    await choose('Show row numbers')
    expect('hideRowNumbers' in JSON.parse(JSON.stringify(doc().views[0]))).toBe(false)
  })
})

describe('a block of cells', () => {
  const summary = (): string | undefined => host.querySelector('[data-db-selection-summary]')?.textContent ?? undefined

  it('stretches with Shift and the arrows, sums itself up, and Escape lets it go', async () => {
    await show()
    await keys('ArrowRight')
    expect(summary()).toBeUndefined()
    await press('ArrowDown', { shiftKey: true })
    await press('ArrowDown', { shiftKey: true })
    expect(inBlock()).toBe(3)
    expect(summary()).toBe('Average 1166.6667Count 3Sum 3500')
    await keys('Escape')
    expect(inBlock()).toBe(0)
    expect(document.activeElement).toBe(grid())
  })

  it('follows Vim’s v and V', async () => {
    await show(budget(), true)
    await keys('v', 'l', 'j')
    expect(inBlock()).toBe(4)
    await keys('v')
    expect(inBlock()).toBe(0)
    await keys('V')
    expect(inBlock()).toBe(4)
    await keys('x')
    expect(host.textContent).toContain('1 selected')
  })

  it('is emptied by Delete after asking, formulas included', async () => {
    const start = budget()
    start.fields[4].formula = '={@plan}-{@spent}'
    await show(start)
    await keys('ArrowRight', 'ArrowRight')
    await press('ArrowRight', { shiftKey: true })
    await keys('Delete')
    expect(await answer(false)).toBe('Clear 2 cells?')
    expect(doc().rows[0].cells.spent).toBe('2400')
    await keys('Delete')
    await answer(true)
    expect(doc().rows[0].cells).toMatchObject({ plan: '2400', spent: '', left: '' })
    expect(doc().rows[1].cells.left).toBe('149.5')
    expect(deleteDatabaseRows).not.toHaveBeenCalled()
  })

  it('deletes whole rows picked with V', async () => {
    await show(budget(), true)
    await keys('V', 'j', 'd')
    expect(deleteDatabaseRows).toHaveBeenCalledWith(CSV, ['a', 'b'], { confirm: true })
  })
})

describe('formulas', () => {
  it('typed in one cell of an empty column fill it, and follow their inputs', async () => {
    await show()
    await keys('ArrowRight', 'ArrowRight', 'ArrowRight', 'Enter')
    const input = td(0, 3).querySelector('input')!
    await type(input, '=[@Budget]-[@Actual]')
    await press('Enter')
    expect(field('left').formula).toBe('={@plan}-{@spent}')
    expect(doc().rows.map((row) => row.cells.left)).toEqual(['0', '149.5', '-110'])
    expect(bar().value).toBe('=[@Budget]-[@Actual]')
    expect(document.activeElement).toBe(grid())

    await keys('ArrowLeft', 'Enter')
    await type(td(0, 2).querySelector('input')!, '$2,000')
    await press('Enter')
    expect(doc().rows[0].cells).toMatchObject({ spent: '2000', left: '400' })
  })

  it('are written in the bar with the column list', async () => {
    await show(budget(), true)
    await keys('$', '=')
    expect(document.activeElement).toBe(bar())
    await type(bar(), '=SUM(bud')
    await press('Enter')
    expect(bar().value).toBe('=SUM([Budget]')
    await type(bar(), '=SUM([Budget])')
    await press('Enter')
    // It reads no cell of its own row, so it is this cell's alone.
    expect(field('left').cellFormulas).toEqual({ a: '=SUM({plan})' })
    expect(doc().rows.map((row) => row.cells.left)).toEqual(['3500', undefined, undefined])
  })

  it('leave the cell as it was on Escape, and say what is wrong', async () => {
    await show()
    await keys('ArrowRight')
    await type(bar(), '=1/0')
    await press('Escape')
    expect(bar().value).toBe('2400')
    expect(document.activeElement).toBe(grid())
    await type(bar(), '=1/0')
    await press('Enter')
    expect(td(0, 1).textContent).toBe('#DIV/0!')
    expect(host.querySelector('[data-db-formula-bar]')?.textContent).toMatch(/zero/i)
  })

  it('ask before a column formula writes over typed values', async () => {
    await show()
    await keys('ArrowRight', 'ArrowUp')
    await type(bar(), '=[@Actual]')
    await press('Enter')
    expect(await answer(false)).toBe('Fill Budget with this formula?')
    expect(field('plan').formula).toBeUndefined()
    await type(bar(), '=[@Actual]')
    await press('Enter')
    await answer(true)
    expect(doc().rows.map((row) => row.cells.plan)).toEqual(['2400', '650.5', '410'])
  })

  it('refuse text in a number column and keep what was there', async () => {
    await show()
    await keys('ArrowRight', 'Enter')
    await type(td(0, 1).querySelector('input')!, 'lots')
    await press('Enter')
    expect(doc().rows[0].cells.plan).toBe('2400')
    expect(useToastStore.getState().toasts[0].message).toContain('is not a number')
  })
})

describe('the total row', () => {
  const totals = (): string[] => [...host.querySelectorAll('tfoot button')].map((b) => b.textContent!)

  it('adds a sum in the column’s format, changes kind and goes again', async () => {
    const start = budget()
    start.fields[2].format = { number: 'currency', currency: 'USD' }
    await show(start)
    expect(host.querySelector('tfoot')).toBeNull()
    await keys('ArrowRight')
    await click(tool('total'))
    expect(totals()).toEqual(['', 'Sum$3,500.00', '', ''])
    expect(doc().rows).toHaveLength(3)
    await click(tool('total'))
    await choose('Average')
    expect(totals()[1]).toBe('Average$1,166.67')
    await click(host.querySelectorAll('tfoot button')[1])
    await choose('None')
    expect(host.querySelector('tfoot')).toBeNull()
    expect(doc().views[0].totals).toBeUndefined()
  })

  it('counts a column without numbers and covers only the rows on screen', async () => {
    const start = budget()
    start.views[0].filters = [{ fieldId: 'name', op: 'contains', value: 'F' }] as typeof start.views[0]['filters']
    await show(start)
    await click(tool('total'))
    expect(totals()[0]).toBe('Count2')
  })
})

describe('editing in place', () => {
  // What holds a column's width is the text in the flow; an editor there would
  // bring a width of its own and shift the whole table.
  const inFlow = (cell: Element): string | null | undefined =>
    cell.querySelector('.invisible:not(.absolute *)')?.textContent

  it('keeps the cell text under its editor', async () => {
    const start = budget()
    start.fields[2].format = { number: 'currency', currency: 'USD' }
    await show(start)
    await click(td(0, 1).querySelector('button')!)
    const input = td(0, 1).querySelector('input')!
    expect(input.value).toBe('2400')
    expect(input.closest('.absolute')).toBeTruthy()
    expect(inFlow(td(0, 1))).toBe('$2,400.00')
    await type(input, '99999999999999')
    expect(inFlow(td(0, 1))).toBe('$2,400.00')
  })

  // The browser ends the edit while focus is still on its way to the pressed
  // field; the grid taking it there left the bar without the keyboard.
  it('leaves the keyboard to the formula bar when a press there ends the edit', async () => {
    await show()
    await click(td(0, 1).querySelector('button')!)
    await type(td(0, 1).querySelector('input')!, '2500')
    // As a browser does it on a press: nothing is focused while the edit ends,
    // and the event names the field the focus is on its way to.
    const input = td(0, 1).querySelector('input')!
    const hide = (e: Event): void => e.stopImmediatePropagation()
    window.addEventListener('focusout', hide, true)
    input.blur()
    window.removeEventListener('focusout', hide, true)
    expect(document.activeElement).toBe(document.body)
    const taken = vi.spyOn(grid(), 'focus')
    await act(async () => void input.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: bar() })))
    expect(td(0, 1).querySelector('input')).toBeNull()
    expect(taken).not.toHaveBeenCalled()
  })

  it('keeps the column name under its rename field', async () => {
    await show()
    await press('ArrowUp')
    await press('Enter')
    const header = host.querySelectorAll('thead th')[1]
    expect(header.querySelector('input')!.className).toContain('absolute')
    expect(inFlow(header)).toContain('Category')
  })
})
