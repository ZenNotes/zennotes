import { beforeEach, describe, expect, it, vi } from 'vitest'
import { watchSoftKeyboard } from './soft-keyboard'

class Viewport extends EventTarget {
  width = 402
  height = 874
  size(height: number, width = this.width): void {
    Object.assign(this, { width, height })
    this.dispatchEvent(new Event('resize'))
  }
}

let viewport: Viewport
let page: EventTarget & { hasFocus: () => boolean }
let win: Window
let focused: boolean
const putAway = vi.fn()

beforeEach(() => {
  putAway.mockClear()
  focused = true
  viewport = new Viewport()
  page = Object.assign(new EventTarget(), { hasFocus: () => focused })
  win = Object.assign(new EventTarget(), { visualViewport: viewport, document: page }) as unknown as Window
})

const watch = (full = { width: 0, height: 0 }): (() => void) => watchSoftKeyboard(win, full, putAway)

describe('watchSoftKeyboard', () => {
  it('says when the keyboard is put away, once', () => {
    watch()
    viewport.size(546)
    expect(putAway).not.toHaveBeenCalled()
    viewport.size(874)
    viewport.size(874)
    expect(putAway).toHaveBeenCalledTimes(1)
  })

  it('takes a keyboard sliding in for what it is', () => {
    watch()
    viewport.size(242)
    viewport.size(578)
    expect(putAway).not.toHaveBeenCalled()
  })

  // The order both phones report, measured on each.
  it('does not take leaving the app for putting the keyboard away', () => {
    watch()
    viewport.size(546)
    page.dispatchEvent(new Event('visibilitychange'))
    page.dispatchEvent(new Event('visibilitychange'))
    viewport.size(874)
    expect(putAway).not.toHaveBeenCalled()
  })

  it('goes on watching once the keyboard is back', () => {
    watch()
    viewport.size(546)
    page.dispatchEvent(new Event('visibilitychange'))
    viewport.size(874)
    viewport.size(546)
    viewport.size(874)
    expect(putAway).toHaveBeenCalledTimes(1)
  })

  it('leaves the keyboard alone while something else has the focus', () => {
    watch()
    viewport.size(546)
    focused = false
    viewport.size(874)
    expect(putAway).not.toHaveBeenCalled()
  })

  it('knows a keyboard that was up before it watched', () => {
    const full = { width: 0, height: 0 }
    watch(full)()
    viewport.size(546)
    watch(full)
    viewport.size(874)
    expect(putAway).toHaveBeenCalledTimes(1)
  })

  it('takes a turned phone for another page', () => {
    watch()
    viewport.size(402, 874)
    expect(putAway).not.toHaveBeenCalled()
  })

  it('stops when told to', () => {
    const stop = watch()
    viewport.size(546)
    stop()
    viewport.size(874)
    expect(putAway).not.toHaveBeenCalled()
  })
})
