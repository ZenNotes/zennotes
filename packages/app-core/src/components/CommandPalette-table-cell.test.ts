// @vitest-environment jsdom

import { act, createElement, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// A command that waits, the way Insert Date… waits for its calendar.
const waiting = vi.hoisted(() => ({ finish: () => {} }))
vi.mock('../lib/commands', () => ({
  buildCommands: () => [
    {
      id: 'test.wait',
      title: 'Wait Something',
      category: 'Editor',
      run: () =>
        new Promise<void>((resolve) => {
          waiting.finish = resolve
        })
    }
  ]
}))

// The table cell the palette remembers is module state: a stand-in records
// what the palette leaves in it.
const cell = vi.hoisted(() => ({ origin: null as unknown, held: null as unknown }))
vi.mock('../lib/table-cell-commands', () => ({
  readPaletteTableCell: () => cell.origin,
  rememberPaletteTableCell: (origin: unknown) => {
    cell.held = origin
  },
  forgetPaletteTableCell: () => {
    cell.held = null
  },
  returnFocusToPaletteTableCell: () => {
    cell.held = null
    return false
  }
}))

import { CommandPalette } from './CommandPalette'

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  Object.defineProperty(window, 'zen', {
    configurable: true,
    value: {
      getAppInfo: () => ({ runtime: 'desktop' }),
      getCapabilities: () => ({ supportsRemoteWorkspace: false })
    }
  })
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  cell.origin = { spot: 'B2', path: 'inbox/T.md' }
  cell.held = null
  useStore.setState({ commandPaletteOpen: true })
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('the table cell the palette was opened from (#1140)', () => {
  it('is held while the palette is up, under StrictMode too', () => {
    act(() => root.render(createElement(StrictMode, null, createElement(CommandPalette))))
    expect(cell.held).toEqual({ spot: 'B2', path: 'inbox/T.md' })
  })

  it('is let go when the palette goes away without running a command', () => {
    // Shift+Cmd+P, a workflow or a vault pick close the palette by unmounting
    // it, not through closePalette.
    act(() => root.render(createElement(CommandPalette)))
    expect(cell.held).not.toBeNull()
    act(() => root.render(null))
    expect(cell.held).toBeNull()
  })

  it('outlives the palette while a command it ran is still running, then is let go', async () => {
    act(() => root.render(createElement(CommandPalette)))
    const input = document.querySelector('input') as HTMLInputElement
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    act(() => {
      setValue.call(input, 'Wait Something')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      await Promise.resolve()
    })
    // The app unmounts the palette as it closes; the command is still waiting.
    act(() => root.render(null))
    expect(cell.held).toEqual({ spot: 'B2', path: 'inbox/T.md' })
    await act(async () => {
      waiting.finish()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(cell.held).toBeNull()
  })
})
