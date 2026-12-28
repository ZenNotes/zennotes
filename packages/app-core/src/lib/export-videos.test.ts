// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { settleExportVideos } from './export-videos'

/** jsdom has no media engine: say what the video holds and record its seeks. */
function video(state: { readyState?: number; error?: object } = {}) {
  const el = document.createElement('video')
  const seeks: number[] = []
  Object.defineProperty(el, 'readyState', { value: state.readyState ?? 0 })
  Object.defineProperty(el, 'error', { value: state.error ?? null })
  Object.defineProperty(el, 'currentTime', { set: (at: number) => seeks.push(at), get: () => 0 })
  document.body.append(el)
  return { el, seeks }
}

function settling(timeoutMs?: number): { settled: () => Promise<boolean> } {
  let done = false
  void settleExportVideos(document, timeoutMs).then(() => {
    done = true
  })
  return {
    settled: async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve()
      return done
    }
  }
}

afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
})

describe('settleExportVideos', () => {
  it('seeks a loaded video, which is what makes it paint, and waits for that', async () => {
    const { el, seeks } = video({ readyState: 4 })
    const run = settling()
    expect(seeks).toHaveLength(1)
    expect(seeks[0]).toBeGreaterThan(0)
    expect(await run.settled()).toBe(false)
    el.dispatchEvent(new Event('seeked'))
    expect(await run.settled()).toBe(true)
  })

  it('loads a video that has no frame yet before it seeks', async () => {
    const { el, seeks } = video()
    const run = settling()
    expect(el.preload).toBe('auto')
    expect(seeks).toHaveLength(0)
    el.dispatchEvent(new Event('loadeddata'))
    expect(seeks).toHaveLength(1)
    el.dispatchEvent(new Event('seeked'))
    expect(await run.settled()).toBe(true)
  })

  it('does not wait for a video that cannot be read', async () => {
    video({ error: {} })
    const { el } = video()
    const run = settling()
    expect(await run.settled()).toBe(false)
    el.dispatchEvent(new Event('error'))
    expect(await run.settled()).toBe(true)
  })

  it('gives up after the timeout, so a silent source cannot hang the export', async () => {
    vi.useFakeTimers()
    video()
    const run = settling(500)
    await vi.advanceTimersByTimeAsync(499)
    expect(await run.settled()).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await run.settled()).toBe(true)
  })
})
