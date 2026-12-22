// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WhatsNewEntry } from './lib/whats-new'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const withAction: WhatsNewEntry = {
  version: '2.102.0',
  highlights: [{ title: 'Minimal', body: 'Less.', action: 'minimal-interface' }]
}
const without: WhatsNewEntry = { version: '2.101.0', highlights: [{ title: 'Else', body: 'More.' }] }

describe('Minimal in What’s New', () => {
  let root: Root
  let useStore: typeof import('./store').useStore

  beforeEach(async () => {
    vi.resetModules()
    ;({ useStore } = await import('./store'))
    document.body.innerHTML = '<div id="host"></div>'
    root = createRoot(document.getElementById('host')!)
  })
  afterEach(() => act(() => root.unmount()))

  const open = async (entry: WhatsNewEntry, vimMode: boolean): Promise<void> => {
    const { default: WhatsNewModal } = await import('./components/WhatsNewModal')
    useStore.setState({
      vimMode,
      interfaceStyle: 'default',
      whatsNewOpen: true,
      whatsNew: { version: entry.version, entries: [entry], showCloud: false }
    })
    act(() => root.render(createElement(WhatsNewModal)))
  }
  const button = (): HTMLButtonElement | null => document.querySelector('[data-whats-new-minimal]')
  const press = (key: string): void =>
    act(() => {
      document
        .querySelector('[data-whats-new-close]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    })

  it('switches to it and back, and the window stays open', async () => {
    await open(withAction, false)
    expect(button()?.textContent).toBe('Switch to Minimal')
    act(() => button()!.click())
    expect(useStore.getState().interfaceStyle).toBe('minimal')
    expect(button()?.textContent).toBe('Switch back to Default')
    act(() => button()!.click())
    expect(useStore.getState().interfaceStyle).toBe('default')
    expect(useStore.getState().whatsNewOpen).toBe(true)
  })

  it('answers m in Vim mode only', async () => {
    await open(withAction, false)
    press('m')
    expect(useStore.getState().interfaceStyle).toBe('default')
    act(() => useStore.setState({ vimMode: true }))
    press('m')
    expect(useStore.getState().interfaceStyle).toBe('minimal')
  })

  it('is only in the release that brings it', async () => {
    await open(without, true)
    expect(button()).toBeNull()
    press('m')
    expect(useStore.getState().interfaceStyle).toBe('default')
  })
})
