// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { VaultTextSearchMatch } from '@shared/ipc'
import { useStore } from '../store'
import { VaultTextSearchPalette } from './VaultTextSearchPalette'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
vi.mock('../lib/editor-focus', () => ({
  focusEditorAfterReadOpen: vi.fn(), focusEditorAfterPaletteClose: vi.fn()
}))

const original = useStore.getState()
const open = vi.fn(async () => {})
const responses = new Map<string, (matches: VaultTextSearchMatch[]) => void>()
const input = (): HTMLInputElement => document.querySelector('input')!
const hit = (title: string): VaultTextSearchMatch => ({
  title, folder: 'inbox', path: title + '.md', lineNumber: 1, offset: 0, lineText: title
})
let root: Root

function type(text: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), text)
    input().dispatchEvent(new Event('input', { bubbles: true }))
  })
}
function key(key: string): void {
  act(() => { input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })) })
}

beforeEach(() => {
  open.mockClear()
  responses.clear()
  vi.useFakeTimers()
  Element.prototype.scrollIntoView = vi.fn()
  Object.assign(window, { zen: {
    searchVaultText: (query: string) => new Promise((resolve) => responses.set(query, resolve))
  } })
  useStore.setState({ openNoteAtOffset: open, vaultTextSearchOpen: true })
  root = createRoot(document.body.appendChild(document.createElement('div')))
  act(() => root.render(createElement(VaultTextSearchPalette)))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
  useStore.setState(original, true)
  vi.useRealTimers()
})

it('flushes on Enter and waits for the new result even with an old match on screen', async () => {
  type('first')
  act(() => { vi.advanceTimersByTime(100) })
  await act(async () => responses.get('first')!([hit('first')]))
  expect(document.body.textContent).toContain('first.md')
  type('second')
  key('Enter')
  expect(open).not.toHaveBeenCalled()
  await act(async () => responses.get('second')!([hit('second')]))
  expect(open).toHaveBeenCalledOnce()
  expect(open).toHaveBeenCalledWith('second.md', 0, { scrollMode: 'center' })
})

it('drops superseded responses, zero hits and Enter followed by Escape', async () => {
  type('late')
  key('Enter')
  type('empty')
  key('Enter')
  await act(async () => responses.get('empty')!([]))
  await act(async () => responses.get('late')!([hit('late')]))
  expect(document.body.textContent).toContain('No text matches')
  type('cancelled')
  key('Enter')
  key('Escape')
  await act(async () => responses.get('cancelled')!([hit('cancelled')]))
  expect(open).not.toHaveBeenCalled()
})
