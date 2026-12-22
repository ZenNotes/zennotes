// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  interfaceStyle: 'minimal',
  keymapOverrides: {} as Record<string, string>,
  focusedPanel: 'tabs' as string | null,
  activePaneId: 'two',
  setFocusedPanel: (panel: string | null) => {
    state.focusedPanel = panel
  }
}))
const focusPanel = vi.hoisted(() => vi.fn())

vi.mock('../store', () => ({ useStore: { getState: () => state } }))
vi.mock('./pane-nav', () => ({ focusPanel }))

import { enterNoteTools, handleNoteToolsKey } from './note-tools-keys'

const toTabs = vi.fn(() => true)
const pressed: string[] = []

function press(key: string): boolean {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  handleNoteToolsKey(event, toTabs)
  return event.defaultPrevented
}
const focused = (): string | null => document.activeElement?.getAttribute('data-name') ?? null
const line = (pane: string): string => `
  <div data-pane-id="${pane}">
    <div data-line-new><button data-name="${pane}-new"></button></div>
    <div data-line-sync><button data-name="${pane}-cloud"></button></div>
    <div data-note-end>
      <div data-note-tools="hover">
        <button data-name="${pane}-side"></button>
        <button disabled data-name="${pane}-off"></button>
        <button data-name="${pane}-preview"></button>
      </div>
      <div data-note-more><button data-name="${pane}-more"></button></div>
    </div>
  </div>`

beforeEach(() => {
  Object.assign(state, { interfaceStyle: 'minimal', keymapOverrides: {}, focusedPanel: 'tabs' })
  focusPanel.mockClear()
  toTabs.mockClear()
  pressed.length = 0
  document.body.innerHTML = line('one') + line('two')
  document.querySelectorAll('button').forEach((button) =>
    button.addEventListener('click', () => pressed.push(button.dataset.name ?? ''))
  )
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('note tools keys', () => {
  it('comes in at the start from the tabs, at the tools from the leader key', () => {
    expect(enterNoteTools('start')).toBe(true)
    expect([state.focusedPanel, focused()]).toEqual(['notetools', 'two-new'])
    enterNoteTools('tools')
    expect(focused()).toBe('two-side')
    enterNoteTools('end')
    expect(focused()).toBe('two-more')
  })

  it('walks the enabled buttons of the active pane and stops at the end', () => {
    enterNoteTools('start')
    const seen = ['l', 'l', 'l', 'l', 'l'].map((key) => (press(key), focused()))
    expect(seen).toEqual(['two-cloud', 'two-side', 'two-preview', 'two-more', 'two-more'])
    press('h')
    expect(focused()).toBe('two-preview')
    press('$')
    expect(focused()).toBe('two-more')
  })

  it('goes back to the tabs from the first button', () => {
    enterNoteTools('start')
    press('h')
    expect(toTabs).toHaveBeenCalledTimes(1)
  })

  it('presses with Enter and leaves with j or Escape', () => {
    enterNoteTools('tools')
    press('Enter')
    expect(pressed).toEqual(['two-side'])
    press('j')
    enterNoteTools('tools')
    press('Escape')
    expect(focusPanel.mock.calls).toEqual([['editor'], ['editor']])
  })

  it('leaves the leader and other keys alone', () => {
    enterNoteTools('tools')
    for (const key of [' ', 'x', ':']) expect(press(key)).toBe(false)
  })

  it('has nothing to enter in the default interface or without a note', () => {
    state.interfaceStyle = 'default'
    expect(enterNoteTools('tools')).toBe(false)
    state.interfaceStyle = 'minimal'
    document.querySelectorAll('[data-note-end]').forEach((end) => end.remove())
    expect(enterNoteTools('tools')).toBe(false)
    expect(enterNoteTools('start')).toBe(true)
  })
})
