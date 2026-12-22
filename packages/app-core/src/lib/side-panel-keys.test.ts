// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  interfaceStyle: 'minimal',
  vimMode: true,
  keymapOverrides: {} as Record<string, string>,
  focusedPanel: 'outline' as string | null,
  activePaneId: 'one',
  setFocusedPanel: (panel: string | null) => {
    state.focusedPanel = panel
  }
}))
const focusPanel = vi.hoisted(() => vi.fn())

vi.mock('../store', () => ({ useStore: { getState: () => state } }))
vi.mock('./pane-nav', () => ({ focusPanel }))

import { enterSidePanelHead, handleSidePanelKey } from './side-panel-keys'

const pressed: string[] = []

function press(key: string): boolean {
  let taken = false
  const listener = (e: KeyboardEvent): void => {
    taken = handleSidePanelKey(e)
  }
  window.addEventListener('keydown', listener, { capture: true, once: true })
  ;(document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent('keydown', { key, shiftKey: /^[A-Z]$/.test(key), bubbles: true, cancelable: true })
  )
  return taken
}

const focused = (): string | null => document.activeElement?.getAttribute('data-name') ?? null

beforeEach(() => {
  Object.assign(state, {
    interfaceStyle: 'minimal',
    vimMode: true,
    keymapOverrides: {},
    focusedPanel: 'outline'
  })
  focusPanel.mockClear()
  pressed.length = 0
  document.body.innerHTML = `
    <div data-pane-id="one">
      <div data-side-panel="tabs" data-side-panel-id="outline">
        <div data-side-row>
          <button role="tab" aria-selected="false" data-toolbar-button="connections" data-name="connections"></button>
          <button role="tab" aria-selected="true" data-toolbar-button="outline" data-name="outline"></button>
          <button role="tab" aria-selected="false" data-toolbar-button="timeline" data-name="timeline"></button>
          <span data-side-pin><button data-name="pin"></button></span>
          <span data-side-close><button data-name="close"></button></span>
        </div>
        <div data-side-row><button data-name="first"></button><button data-name="second"></button></div>
        <input data-name="filter" />
      </div>
    </div>`
  document.querySelectorAll('button').forEach((button) =>
    button.addEventListener('click', () => pressed.push(button.dataset.name ?? ''))
  )
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('side panel keys', () => {
  it('switches, pins and closes from inside a panel', () => {
    expect(press('L')).toBe(true)
    expect(press('H')).toBe(true)
    expect(press('P')).toBe(true)
    expect(press('q')).toBe(true)
    expect(pressed).toEqual(['timeline', 'connections', 'pin', 'close'])
  })

  it('leaves every other key to the panel', () => {
    for (const key of ['j', 'k', 'h', 'l', 'Enter', 'Escape', 'g', 'x']) expect(press(key)).toBe(false)
  })

  it('walks the header: along a row, between rows and back into the panel', () => {
    expect(enterSidePanelHead('outline')).toBe(true)
    expect([state.focusedPanel, focused()]).toEqual(['sidehead', 'first'])
    press('l')
    expect(focused()).toBe('second')
    press('l')
    expect(focused()).toBe('second')
    press('k')
    expect(focused()).toBe('outline')
    press('k')
    expect(focused()).toBe('outline')
    press('h')
    press('h')
    expect(focused()).toBe('connections')
    press('j')
    expect(focused()).toBe('first')
    press('j')
    expect(focusPanel).toHaveBeenLastCalledWith('outline')
  })

  it('presses the button it is on and leaves with Escape', () => {
    enterSidePanelHead('outline')
    press('l')
    press('Enter')
    expect(pressed).toEqual(['second'])
    press('Escape')
    expect(focusPanel).toHaveBeenLastCalledWith('editor')
  })

  it('keeps the letters off with Vim off, and the arrows on', () => {
    state.vimMode = false
    for (const key of ['H', 'L', 'P', 'q']) expect(press(key)).toBe(false)
    enterSidePanelHead('outline')
    for (const key of ['l', 'k', 'q']) expect(press(key)).toBe(false)
    expect(focused()).toBe('first')
    expect(press('ArrowRight')).toBe(true)
    expect(focused()).toBe('second')
    expect(pressed).toEqual([])
  })

  it('follows a changed key and stands down for an unbound one', () => {
    state.keymapOverrides = { 'nav.sidePanelClose': 'X', 'nav.sidePanelPin': '' }
    expect(press('q')).toBe(false)
    expect(press('P')).toBe(false)
    expect(press('X')).toBe(true)
    expect(pressed).toEqual(['close'])
  })

  it('never takes a letter typed into a field, or anything in the default interface', () => {
    document.querySelector<HTMLInputElement>('input')?.focus()
    expect(press('q')).toBe(false)
    document.querySelector<HTMLInputElement>('input')?.blur()
    state.interfaceStyle = 'default'
    expect(press('q')).toBe(false)
  })
})
