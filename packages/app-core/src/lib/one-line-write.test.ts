// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoteMeta } from '@shared/ipc'

const PATH = 'inbox/One line a day/2026.md'
const files = new Map<string, string>()
const readNote = vi.fn()
const writeNote = vi.fn()
const createNote = vi.fn()
const renameFolder = vi.fn()
const setVaultSettings = vi.fn()

function meta(path: string): NoteMeta {
  return {
    path,
    title: '2026',
    folder: 'inbox',
    siblingOrder: 0,
    createdAt: 0,
    updatedAt: 0,
    size: 0,
    tags: [],
    wikilinks: [],
    hasAttachments: false,
    assetEmbeds: [],
    excerpt: ''
  }
}

async function store(notes: NoteMeta[] = []) {
  const { useStore } = await import('../store')
  useStore.setState({ notes, noteContents: {}, refreshNotes: async () => {} })
  return useStore
}

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  files.clear()
  readNote.mockReset().mockImplementation(async (path: string) => {
    if (!files.has(path)) throw new Error('ENOENT')
    return { ...meta(path), body: files.get(path) }
  })
  writeNote.mockReset().mockImplementation(async (path: string, body: string) => {
    files.set(path, body)
    return meta(path)
  })
  createNote.mockReset().mockImplementation(async (_folder: string, title: string, sub: string) => {
    const path = `inbox/${sub}/${title}.md`
    files.set(path, `# ${title}\n\n`)
    return meta(path)
  })
  renameFolder.mockReset().mockImplementation(async (_folder: string, _old: string, next: string) => next)
  setVaultSettings.mockReset().mockImplementation(async (next: unknown) => next)
  Object.defineProperty(window, 'zen', {
    configurable: true,
    value: {
      getAppInfo: () => ({ runtime: 'desktop' }),
      getCapabilities: () => ({}),
      platformSync: () => 'darwin',
      readNote,
      writeNote,
      createNote,
      renameFolder,
      setVaultSettings
    }
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('writeOneLine', () => {
  it('makes the year note with the first line, and not for an empty one', async () => {
    const s = await store()
    expect(await s.getState().writeOneLine('2026-12-21', '  ', '')).toBe('')
    expect(createNote).not.toHaveBeenCalled()
    expect(await s.getState().writeOneLine('2026-12-21', 'First.', '')).toBe('First.')
    expect(files.get(PATH)).toBe('# 2026\n\n- 2026-12-21 First.\n')
  })

  it('writes into a year note the listing has not caught up with', async () => {
    files.set(PATH, '- 2026-12-20 Yesterday.\n')
    const s = await store()
    await s.getState().writeOneLine('2026-12-21', 'Today.', '')
    expect(createNote).not.toHaveBeenCalled()
    expect(files.get(PATH)).toBe('- 2026-12-20 Yesterday.\n- 2026-12-21 Today.\n')
  })

  it('puts the time on a new line and leaves it there afterwards', async () => {
    const s = await store()
    await s.getState().writeOneLine('2026-12-21', 'First.', '', { time: '21:14', place: 'Lisbon' })
    expect(await s.getState().writeOneLine('2026-12-21', 'First!', 'First.', { time: '22:00' })).toBe('First!')
    expect(files.get(PATH)).toBe('# 2026\n\n- 2026-12-21 (21:14 @ Lisbon) First!\n')
  })

  it('keeps a line that arrived since the page was read', async () => {
    files.set(PATH, '- 2026-12-21 From the phone.\n')
    const s = await store([meta(PATH)])
    expect(await s.getState().writeOneLine('2026-12-21', 'From here.', '')).toBe(
      'From the phone. From here.'
    )
  })

  it('says so when a listed note cannot be read, and makes no second one', async () => {
    const s = await store([meta(PATH)])
    expect(await s.getState().writeOneLine('2026-12-21', 'Today.', '')).toBeNull()
    expect(createNote).not.toHaveBeenCalled()
    expect(writeNote).not.toHaveBeenCalled()
  })

  it('sends the version it read when the host can check it', async () => {
    readNote.mockResolvedValue({ ...meta(PATH), sha256: 'abc', body: '- 2026-12-20 Y\n' })
    const s = await store([meta(PATH)])
    await s.getState().writeOneLine('2026-12-21', 'Today.', '')
    expect(writeNote).toHaveBeenCalledWith(PATH, expect.any(String), { baseSha256: 'abc' })
  })
})

describe('renameOneLine', () => {
  const inbox = (subpath: string) => ({ folder: 'inbox' as const, subpath, siblingOrder: 0 })

  it('saves the name before there is a folder, and makes the folder under it', async () => {
    const s = await store()
    expect(await s.getState().renameOneLine('What happened?')).toBeNull()
    expect(renameFolder).not.toHaveBeenCalled()
    expect(s.getState().vaultSettings.oneLine).toEqual({ folder: 'What happened' })
    await s.getState().writeOneLine('2026-12-21', 'First.', '')
    expect(createNote).toHaveBeenCalledWith('inbox', '2026', 'What happened')
  })

  it('renames the folder, where it stands, and the name follows', async () => {
    const s = await store()
    s.setState((state) => ({
      folders: [inbox('Journal'), inbox('Journal/Diary')],
      vaultSettings: { ...state.vaultSettings, oneLine: { folder: 'Journal/Diary' } }
    }))
    expect(await s.getState().renameOneLine('Moments')).toBeNull()
    expect(renameFolder).toHaveBeenCalledWith('inbox', 'Journal/Diary', 'Journal/Moments')
    expect(s.getState().vaultSettings.oneLine).toEqual({ folder: 'Journal/Moments' })
  })

  it('follows a rename of the folder itself, from the first name and back to it', async () => {
    const s = await store()
    s.setState({ folders: [inbox('One line a day')] })
    await s.getState().renameFolder('inbox', 'One line a day', 'Diary')
    expect(s.getState().vaultSettings.oneLine).toEqual({ folder: 'Diary' })
    expect(await s.getState().renameOneLine(null)).toBeNull()
    expect(s.getState().vaultSettings.oneLine).toBeUndefined()
  })

  it('says why, and keeps the name, when it cannot', async () => {
    const s = await store()
    s.setState({ folders: [inbox('One line a day')] })
    renameFolder.mockRejectedValue(new Error('A folder already exists at "Diary"'))
    expect(await s.getState().renameOneLine('Diary')).toBe('There is already a folder called Diary.')
    expect(await s.getState().renameOneLine('???')).toMatch(/nothing/)
    expect(s.getState().vaultSettings.oneLine).toBeUndefined()
  })
})
