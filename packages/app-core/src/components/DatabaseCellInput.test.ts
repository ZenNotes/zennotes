// @vitest-environment jsdom
import { createElement, createRef } from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DatabaseCellInput, type DatabaseCellInputHandle } from './DatabaseCellInput'

const suggested = vi.hoisted(() => ({ items: [] as unknown[] }))
vi.mock('./DatabaseNoteSuggest', () => ({ NoteSuggestRows: () => null, useNoteSuggestions: () => suggested.items }))

let root: Root | null = null
afterEach(() => {
  act(() => root?.unmount())
  suggested.items = []
  document.body.replaceChildren()
})

function mount(value: string): { input: HTMLInputElement; edit: (seed?: string) => void } {
  const host = document.body.appendChild(document.createElement('div'))
  const ref = createRef<DatabaseCellInputHandle>()
  root = createRoot(host)
  act(() => root!.render(createElement(DatabaseCellInput, { ref, value, standing: true, formulaFields: [], onCommit: vi.fn(), onEndEdit: vi.fn() })))
  return { input: host.querySelector('input')!, edit: (seed) => act(() => ref.current!.edit(seed)) }
}
function type(input: HTMLInputElement, ch: string): void {
  const at = input.selectionStart!
  const next = input.value.slice(0, at) + ch + input.value.slice(at)
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, next)
    input.setSelectionRange(at + ch.length, at + ch.length)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('DatabaseCellInput', () => {
  it('keeps the caret where a formula is being changed', () => {
    const { input, edit } = mount('=100+20')
    edit()
    expect(input.selectionStart).toBe(7)
    input.setSelectionRange(3, 3)
    type(input, '9')
    expect([input.value, input.selectionStart]).toEqual(['=1090+20', 4])
    type(input, '8')
    expect([input.value, input.selectionStart]).toEqual(['=10980+20', 5])
  })
  it('puts the caret after the = it starts a formula with', () => {
    const { input, edit } = mount('Hello')
    edit('=')
    expect([input.value, input.selectionStart]).toEqual(['=', 1])
  })
  it.each([
    ['met [[sam‸', 'met [[Samwise Gamgee|Sam]]‸'],
    ['met [[sam‸]] today', 'met [[Samwise Gamgee|Sam]]‸ today'],
    ['[[sam‸|he]]', '[[Samwise Gamgee‸|he]]'],
    ['[[sam‸#Birth]]', '[[Samwise Gamgee‸#Birth]]'],
    ['![[sam‸', '![[Samwise Gamgee]]‸']
  ])('picks a note by its alias: %s gives %s (#1219)', (before, after) => {
    suggested.items = [{ kind: 'note', target: 'Samwise Gamgee', alias: 'Sam', label: 'Sam' }]
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    const at = before.indexOf('m‸')
    act(() => root!.render(createElement(DatabaseCellInput, { value: before.replace('m‸', ''), notes: true, onCommit: vi.fn(), onEndEdit: vi.fn() })))
    const input = host.querySelector('input')!
    input.setSelectionRange(at, at)
    type(input, 'm')
    act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))
    expect(`${input.value.slice(0, input.selectionStart!)}‸${input.value.slice(input.selectionStart!)}`).toBe(after)
  })
  it('takes a clicked suggestion without the cell under it hearing the press', () => {
    const host = document.body.appendChild(document.createElement('div'))
    const onCellPress = vi.fn()
    const onCommit = vi.fn()
    const fields = [{ id: 'p', name: 'Planned', type: 'number' as const }]
    root = createRoot(host)
    act(() =>
      root!.render(
        createElement('div', { onMouseDown: onCellPress }, createElement(DatabaseCellInput, { value: '', formulaFields: fields, onCommit, onEndEdit: vi.fn() }))
      )
    )
    const input = host.querySelector('input')!
    type(input, '=')
    type(input, '[')
    const row = [...document.querySelectorAll('button')].find((b) => b.textContent!.includes('Planned'))!
    act(() => {
      row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
      row.click()
    })
    expect(onCellPress).not.toHaveBeenCalled()
    expect(onCommit).not.toHaveBeenCalled()
    expect(input.value).toBe('=[@Planned]')
  })
})
