// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DatabaseDoc } from '@shared/databases'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { databaseTabPath } from '@shared/databases'
import { useStore } from '../store'
import { DatabaseView } from './DatabaseView'

const CSV = 'Budget.base/data.csv'
const doc: DatabaseDoc = {
  version: 1,
  path: CSV,
  title: 'Budget',
  idFieldId: 'id',
  activeViewId: 'table',
  fields: [
    { id: 'id', name: 'id', type: 'text', hidden: true },
    { id: 'name', name: 'Category', type: 'text' }
  ],
  views: [{ id: 'table', name: 'Table', type: 'table', filters: [], sorts: [] }],
  rows: [{ id: 'a', cells: { id: 'a', name: 'Rent' } }]
}

let host: HTMLDivElement
let root: Root
const labels = ['Raw CSV', 'Filter', 'Columns', 'Field', 'Row']
const buttons = (): HTMLButtonElement[] =>
  [...host.querySelectorAll<HTMLButtonElement>('header button')].filter((b) => labels.includes(b.textContent!.trim()))
const button = (label: string): HTMLButtonElement => buttons().find((b) => b.textContent!.trim() === label)!
const click = (label: string): Promise<void> => act(async () => button(label).click())
const bordered = (label: string): boolean => button(label).classList.contains('border')

beforeEach(async () => {
  Object.defineProperty(window, 'zen', { configurable: true, value: { getCapabilities: () => ({}) } })
  Element.prototype.scrollIntoView = () => {}
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  useStore.setState({ databases: { [CSV]: doc }, loadDatabase: vi.fn(async () => undefined) })
  await act(async () => root.render(createElement(DatabaseView, { tabPath: databaseTabPath(CSV), isActive: true })))
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

// A border that comes and goes, or a neighbour that leaves, shifts the row
// under the pointer.
it('keeps a button bordered whether its panel is open or not', async () => {
  for (const label of ['Filter', 'Columns']) {
    expect(bordered(label), label).toBe(true)
    await click(label)
    expect(bordered(label), label).toBe(true)
    await click(label)
  }
})

it('keeps every button in place over the raw CSV', async () => {
  await click('Raw CSV')
  expect(host.querySelector('pre')!.textContent).toContain('Rent')
  expect(buttons().map((b) => b.textContent!.trim())).toEqual(labels)
  expect(buttons().map((b) => b.disabled)).toEqual([false, true, true, true, true])
  expect(button('Raw CSV').getAttribute('aria-pressed')).toBe('true')
  await click('Raw CSV')
  expect(host.querySelector('[data-zen-db-grid]')).toBeTruthy()
})

it('leads back from Raw CSV by the button or by a view', async () => {
  for (const back of ['Raw CSV', 'Table']) {
    await click('Raw CSV')
    expect(host.querySelector('tbody')).toBeNull()
    await act(async () => [...host.querySelectorAll('header button')].find((b) => b.textContent!.trim() === back)!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(host.querySelector('tbody'), back).not.toBeNull()
  }
})
