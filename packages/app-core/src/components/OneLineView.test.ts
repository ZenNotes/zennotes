// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ONE_LINE_OPEN_EVENT, askForOneLine, takeOneLineAsk } from '../lib/one-line'
import type { NoteMeta } from '@shared/ipc'
import { useStore } from '../store'
import { OneLineView } from './OneLineView'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const opensToRead = vi.hoisted(() => ({ value: true }))
vi.mock('../lib/editor-host', async (original) => ({
  ...(await original<typeof import('../lib/editor-host')>()),
  hostOpensNotesToRead: () => opensToRead.value
}))

describe('OneLineView: coming to an unwritten today', () => {
  let host: HTMLDivElement
  let root: Root
  const original = useStore.getState()

  beforeEach(() => {
    takeOneLineAsk()
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    useStore.setState({ notes: [], oneLineEnabled: true })
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useStore.setState(original, true)
    vi.unstubAllGlobals()
  })

  // Effects run as an act ends, so what they schedule needs another one.
  const frames = async (): Promise<void> => {
    for (let n = 0; n < 4; n += 1) await act(async () => new Promise((done) => setTimeout(done, 20)))
  }
  const show = async (): Promise<void> => {
    act(() => root.render(createElement(OneLineView, { isActive: true })))
    await frames()
  }
  const focused = (): string | undefined => document.activeElement?.tagName

  it('only shows the page on a phone that came back to it', async () => {
    opensToRead.value = true
    await show()
    expect(document.activeElement?.hasAttribute('data-one-line-view')).toBe(true)
  })

  it('is ready to write on a phone that asked for it before the page was up', async () => {
    opensToRead.value = true
    askForOneLine()
    await show()
    expect(focused()).toBe('TEXTAREA')
  })

  it('is ready to write on a phone that asked for it again', async () => {
    opensToRead.value = true
    await show()
    ;(document.activeElement as HTMLElement).blur()
    askForOneLine()
    window.dispatchEvent(new Event(ONE_LINE_OPEN_EVENT))
    await frames()
    expect(focused()).toBe('TEXTAREA')
  })

  it('is ready to write on a computer either way', async () => {
    opensToRead.value = false
    await show()
    expect(focused()).toBe('TEXTAREA')
  })
})

describe('OneLineView: writing', () => {
  const files = new Map<string, string>()
  const path = (year: string): string => `inbox/One line a day/${year}.md`
  const meta = (at: string) => ({ path: at, title: '', folder: 'inbox', updatedAt: 0 }) as unknown as NoteMeta
  let host: HTMLDivElement
  let root: Root
  const original = useStore.getState()

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 5, 10, 23, 58) })
    opensToRead.value = false
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    files.clear()
    files.set(path('2026'), '- 2026-06-09 (08:05 @ Rome) Yesterday.\n')
    vi.stubGlobal('zen', {
      readNote: async (at: string) => ({ ...meta(at), body: files.get(at) }),
      writeNote: async (at: string, body: string) => {
        files.set(at, body)
        useStore.setState((s) => ({ notes: s.notes.map((n) => ({ ...n, updatedAt: n.updatedAt + 1 })) }))
        return meta(at)
      }
    })
    useStore.setState({ notes: [meta(path('2026'))], oneLineEnabled: true, refreshNotes: async () => {} })
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
  })

  afterEach(async () => {
    act(() => root.unmount())
    host.remove()
    await vi.advanceTimersByTimeAsync(10)
    useStore.setState(original, true)
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  const wait = async (ms: number): Promise<void> => {
    for (let n = 0; n < 4; n += 1) await act(async () => void (await vi.advanceTimersByTimeAsync(ms / 4)))
  }
  const show = async (): Promise<HTMLTextAreaElement> => {
    act(() => root.render(createElement(OneLineView, { isActive: true })))
    await wait(80)
    return field()
  }
  const field = (): HTMLTextAreaElement => host.querySelector('textarea')!
  const type = (text: string): void => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    act(() => {
      setter.call(field(), text)
      field().dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  const note = (): string => files.get(path('2026'))!

  it('keeps a line begun before midnight on its day, then moves on', async () => {
    await show()
    type('A long')
    await wait(1_000)
    for (const text of ['A long one', 'A long one, typed', 'A long one, typed late.']) {
      await wait(55_000)
      type(text)
    }
    await wait(1_000)
    expect(note()).toBe('- 2026-06-09 (08:05 @ Rome) Yesterday.\n- 2026-06-10 (23:58 @ Rome) A long one, typed late.\n')
    await wait(4 * 60_000)
    expect(field().value).toBe('')
    type('Next.')
    await wait(1_000)
    expect(note()).toContain('\n- 2026-06-11 ')
  })

  it('keeps the time and place of a line that is cleared and written again', async () => {
    files.set(path('2026'), '- 2026-06-10 (08:05 @ Rome) Before.\n')
    await show()
    act(() => host.querySelector<HTMLElement>('[data-one-line-view]')!.focus())
    act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    await wait(80)
    type('')
    await wait(2_000)
    expect(note()).toContain('Before.')
    type('After.')
    await wait(1_000)
    expect(note()).toBe('- 2026-06-10 (08:05 @ Rome) After.\n')
  })

  it('leaves the caret at the end when a line from another device joins this one', async () => {
    await show()
    type('Mine ')
    files.set(path('2026'), `${note()}- 2026-06-10 From the phone.\n`)
    await wait(1_000)
    expect(field().value).toBe('From the phone. Mine ')
    expect(field().selectionStart).toBe(field().value.length)
  })

  it('writes the line when its tab is closed, and has it on coming back while offline', async () => {
    const written = window.zen.writeNote
    window.zen.writeNote = async () => Promise.reject(new Error('offline'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await show()
    type('Not lost.')
    act(() => root.unmount())
    await wait(100)
    root = createRoot(host)
    expect((await show()).value).toBe('Not lost.')
    window.zen.writeNote = written
    await wait(3_000)
    expect(note()).toContain('Not lost.')
  })

  it('leaves its keys to an open dialog', async () => {
    await show()
    act(() => (document.activeElement as HTMLElement).blur())
    const dialog = document.body.appendChild(document.createElement('div'))
    dialog.setAttribute('aria-modal', 'true')
    const day = host.textContent
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })))
    await wait(80)
    expect(host.textContent).toBe(day)
    dialog.remove()
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })))
    await wait(80)
    expect(host.textContent).not.toBe(day)
  })

  it('shows what is typed in the year note while it is open', async () => {
    await show()
    act(() =>
      useStore.setState({
        noteContents: { [path('2026')]: { ...meta(path('2026')), body: '- 2026-06-10 From the note.\n' } as never }
      })
    )
    await wait(80)
    expect(field()?.value ?? host.textContent).toContain('From the note.')
  })
})
