import { afterEach, describe, expect, it, vi } from 'vitest'
import { httpBridge } from './bridge/http-bridge'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('exportNoteMarkdown in a browser (#1216)', () => {
  it('downloads the note as the server has it, under its own name', async () => {
    vi.useFakeTimers()
    const link = { click: vi.fn(), remove: vi.fn(), style: {}, href: '', download: '' }
    vi.stubGlobal('document', { createElement: () => link, body: { appendChild: vi.fn() } })
    const fetched: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      fetched.push(String(url))
      return new Response(JSON.stringify({ path: 'Work/Café plan.md', body: '# Café\r\n' }), {
        headers: { 'content-type': 'application/json' }
      })
    })
    let blob: Blob | undefined
    vi.spyOn(URL, 'createObjectURL').mockImplementation((value) => {
      blob = value as Blob
      return 'blob:note'
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    expect(await httpBridge.exportNoteMarkdown('Work/Café plan.md')).toBeNull()
    expect(fetched).toEqual([expect.stringContaining(encodeURIComponent('Work/Café plan.md'))])
    expect(link.download).toBe('Café plan.md')
    expect(link.click).toHaveBeenCalledOnce()
    expect(blob?.type).toContain('text/markdown')
    expect(await blob?.text()).toBe('# Café\r\n')
  })
})
