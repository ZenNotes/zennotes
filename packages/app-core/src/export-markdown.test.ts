// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest'

// #1216: save a copy of the open note as a .md file.

const PATH = 'inbox/Plan.md'
const calls: string[] = []
const exportNoteMarkdown = vi.fn<(path: string) => Promise<string | null>>()
const writeNote = vi.fn<(path: string, body: string) => Promise<unknown>>()

async function open(body: string, dirty: boolean) {
  vi.resetModules()
  localStorage.clear()
  const { useStore } = await import('./store')
  const { useToastStore } = await import('./lib/toast')
  const note = { path: PATH, title: 'Plan', folder: 'inbox', body, siblingOrder: 0 }
  useStore.setState({
    vault: { root: '/v', name: 'v' },
    // A tab of its own: an edit works out the open note from the layout.
    paneLayout: { kind: 'leaf', id: 'p', tabs: [PATH], pinnedTabs: [], activeTab: PATH },
    activePaneId: 'p',
    selectedPath: PATH,
    activeNote: note,
    noteContents: { [PATH]: note },
    noteDirty: { [PATH]: dirty }
  } as never)
  return { store: useStore, toasts: () => useToastStore.getState().toasts }
}

beforeEach(() => {
  calls.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
  writeNote.mockReset().mockImplementation(async (path, body) => {
    calls.push(`write ${body}`)
    return { path, title: 'Plan', folder: 'inbox' }
  })
  exportNoteMarkdown.mockReset().mockImplementation(async (path) => {
    calls.push(`export ${path}`)
    return '/Users/me/Desktop/Plan.md'
  })
  Object.defineProperty(window, 'zen', {
    configurable: true,
    value: {
      platformSync: () => 'darwin',
      getAppInfo: () => ({ runtime: 'desktop' }),
      getCapabilities: () => ({}),
      writeNote,
      exportNoteMarkdown,
      revealFilePath: vi.fn()
    }
  })
})

describe('exportActiveNoteMarkdown', () => {
  it('saves what is on screen before it exports', async () => {
    const { store, toasts } = await open('typed just now', true)
    await store.getState().exportActiveNoteMarkdown()
    expect(calls).toEqual(['write typed just now', `export ${PATH}`])
    expect(toasts().map((t) => t.message)).toEqual(['Markdown exported'])
  })

  it('exports nothing when the edits could not be saved', async () => {
    writeNote.mockRejectedValue(new Error('disk full'))
    const { store, toasts } = await open('typed just now', true)
    await store.getState().exportActiveNoteMarkdown()
    expect(exportNoteMarkdown).not.toHaveBeenCalled()
    expect(toasts().map((t) => t.message)).toContain('Could not save the note before exporting it.')
  })

  it('takes in a table cell that is still being typed in', async () => {
    const { store } = await open('| old |', false)
    const { holdPendingEdits } = await import('./lib/pending-edits')
    const release = holdPendingEdits(() => store.getState().updateNoteBody(PATH, '| new |'))
    await store.getState().exportActiveNoteMarkdown()
    release()
    expect(calls).toEqual(['write | new |', `export ${PATH}`])
  })

  it('exports the saved note when typing goes on during the save', async () => {
    const { store, toasts } = await open('before', false)
    store.getState().updateNoteBody(PATH, 'asked for')
    writeNote.mockImplementationOnce(async (path, body) => {
      calls.push(`write ${body}`)
      store.getState().updateNoteBody(PATH, 'asked for, and more')
      return { path, title: 'Plan', folder: 'inbox', tags: [] }
    })
    await store.getState().exportActiveNoteMarkdown()
    expect(calls).toEqual(['write asked for', `export ${PATH}`])
    expect(toasts().map((t) => t.message)).toEqual(['Markdown exported'])
  })

  it('exports nothing when the save fails while typing goes on', async () => {
    const { store } = await open('before', false)
    store.getState().updateNoteBody(PATH, 'asked for')
    writeNote.mockImplementationOnce(async (_path, body) => {
      calls.push(`write ${body}`)
      store.getState().updateNoteBody(PATH, 'asked for, and more')
      throw new Error('disk full')
    })
    await store.getState().exportActiveNoteMarkdown()
    expect(calls).toEqual(['write asked for'])
  })

  it('says that embedded files were left behind', async () => {
    const { store, toasts } = await open('![[chart.png]]', false)
    await store.getState().exportActiveNoteMarkdown()
    expect(toasts().map((t) => t.message)).toEqual([
      'Markdown exported. Embedded files stay in your vault.'
    ])
  })

  it('says nothing when the dialog was cancelled', async () => {
    exportNoteMarkdown.mockResolvedValue(null)
    const { store, toasts } = await open('text', false)
    await store.getState().exportActiveNoteMarkdown()
    expect(toasts()).toEqual([])
  })

  it('shows a refusal in plain words', async () => {
    exportNoteMarkdown.mockRejectedValue(
      new Error("Error invoking remote method 'vault:export-note-markdown': Error: Choose another name.")
    )
    const { store, toasts } = await open('text', false)
    await store.getState().exportActiveNoteMarkdown()
    expect(toasts().map((t) => t.message)).toEqual(['Choose another name.'])
  })
})
