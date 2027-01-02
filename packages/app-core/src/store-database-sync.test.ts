// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Record pages mirror their database row's fields as frontmatter (the table is
// the source of truth). Editing the table — a cell value or an added field —
// must update an OPEN record page's frontmatter live, preserving its body.

const CSV = 'Untitled Database.base/data.csv'
const PAGE = 'Untitled Database.base/pages/test.md'

function baseDoc() {
  return {
    version: 1,
    idFieldId: 'f_id',
    activeViewId: 'v1',
    fields: [
      { id: 'f_id', name: 'id', type: 'text' },
      { id: 'f_name', name: 'Name', type: 'text' },
      { id: 'f_a', name: 'New field', type: 'text' }
    ],
    views: [{ id: 'v1', type: 'table', name: 'Table', columnOrder: ['f_name', 'f_a'] }],
    rows: [{ id: 'row1', cells: { f_id: 'row1', f_name: 'test', f_a: 'old' } }],
    pages: { row1: PAGE }
  }
}

function pageNote(body: string) {
  return {
    path: PAGE,
    title: 'test',
    folder: 'inbox' as const,
    siblingOrder: 0,
    createdAt: 0,
    updatedAt: 1,
    size: body.length,
    tags: [],
    wikilinks: [],
    assetEmbeds: [],
    hasAttachments: false,
    excerpt: '',
    body
  }
}

function installZen(): void {
  Object.defineProperty(window, 'zen', {
    configurable: true,
    value: {
      getCapabilities: vi.fn().mockReturnValue({
        supportsUpdater: false,
        supportsNativeMenus: false,
        supportsFloatingWindows: false,
        supportsLocalFilesystemPickers: true,
        supportsRemoteWorkspace: false,
        supportsCliInstall: false,
        supportsCustomTemplates: false
      }),
      scanTasks: vi.fn().mockResolvedValue([]),
      listNotes: vi.fn().mockResolvedValue([]),
      listFolders: vi.fn().mockResolvedValue([]),
      listLocalVaults: vi.fn().mockResolvedValue([]),
      listAssets: vi.fn().mockResolvedValue([]),
      hasAssetsDir: vi.fn().mockResolvedValue(false),
      getRemoteWorkspaceInfo: vi.fn().mockResolvedValue(null),
      getVaultSettings: vi.fn().mockResolvedValue({}),
      writeNote: vi.fn().mockResolvedValue(pageNote('')),
      writeDatabaseRows: vi.fn().mockResolvedValue(undefined),
      writeDatabaseSchema: vi.fn().mockResolvedValue(undefined)
    }
  })
}

async function loadStore() {
  vi.resetModules()
  localStorage.clear()
  installZen()
  return import('./store')
}

// A table edit to an open record page schedules the page's debounced save.
// The tests end before it fires, so with real timers it ran after jsdom was
// torn down ("window is not defined") and failed the suite as an unhandled
// rejection. Fake timers keep it inside the test and drop it afterwards.
beforeEach(() => {
  vi.restoreAllMocks()
  vi.useFakeTimers()
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('record page ↔ table sync (table is the source)', () => {
  it('updates an open record page frontmatter when a table cell changes', async () => {
    const { useStore } = await loadStore()
    const doc = baseDoc()
    useStore.setState({
      databases: { [CSV]: doc as never },
      noteContents: { [PAGE]: pageNote('---\nNew field: old\n---\n# test\n\nbody text\n') as never }
    })

    // Edit the "New field" cell from "old" → "new" in the table.
    const next = {
      ...doc,
      rows: [{ id: 'row1', cells: { f_id: 'row1', f_name: 'test', f_a: 'new' } }]
    }
    useStore.getState().updateDatabaseRows(CSV, next as never)

    const body = useStore.getState().noteContents[PAGE]!.body
    expect(body).toContain('New field: new')
    expect(body).not.toContain('New field: old')
    expect(body).toContain('# test') // body preserved
    expect(body).toContain('body text')
  })

  it('adds a newly created field to an open record page frontmatter', async () => {
    const { useStore } = await loadStore()
    const doc = baseDoc()
    useStore.setState({
      databases: { [CSV]: doc as never },
      noteContents: { [PAGE]: pageNote('---\nNew field: old\n---\n# test\n') as never }
    })

    // Add "New field 2" via a schema change.
    const next = {
      ...doc,
      fields: [...doc.fields, { id: 'f_b', name: 'New field 2', type: 'text' }],
      rows: [{ id: 'row1', cells: { f_id: 'row1', f_name: 'test', f_a: 'old', f_b: 'testing' } }]
    }
    useStore.getState().updateDatabaseSchema(CSV, next as never)

    const body = useStore.getState().noteContents[PAGE]!.body
    expect(body).toContain('New field: old')
    expect(body).toContain('New field 2: testing')
  })

  it('leaves a record page that is not open untouched (lazily synced later)', async () => {
    const { useStore } = await loadStore()
    const doc = baseDoc()
    // No noteContents entry for PAGE → it isn't open.
    useStore.setState({ databases: { [CSV]: doc as never }, noteContents: {} })

    const next = { ...doc, rows: [{ id: 'row1', cells: { f_id: 'row1', f_name: 'test', f_a: 'new' } }] }
    useStore.getState().updateDatabaseRows(CSV, next as never)

    expect(useStore.getState().noteContents[PAGE]).toBeUndefined()
  })
})

// An assistant can change a database in the moment after an edit in the app. The app
// used to take every change in the 1.5 seconds behind its own write for the echo of it.
describe('a change on disk right behind an edit in the app', () => {
  const doc = baseDoc()
  const edited = () => ({
    ...doc,
    rows: [{ id: 'row1', cells: { f_id: 'row1', f_name: 'test', f_a: 'new' } }]
  })

  async function afterAnEdit() {
    const { useStore } = await loadStore()
    useStore.setState({ vault: { root: '/test', name: 'Test' }, databases: { [CSV]: doc as never }, noteContents: {} })
    useStore.getState().updateDatabaseRows(CSV, edited() as never)
    await vi.advanceTimersByTimeAsync(400)
    expect(window.zen.writeDatabaseRows).toHaveBeenCalledTimes(1)
    return useStore
  }

  it('is taken in, so the next edit does not write over it', async () => {
    const useStore = await afterAnEdit()
    const disk = edited()
    disk.rows.push({ id: 'row2', cells: { f_id: 'row2', f_name: 'from the assistant', f_a: '' } })
    window.zen.openDatabase = vi.fn().mockResolvedValue(disk)
    await useStore.getState().syncDatabaseFromDisk(CSV)
    expect(useStore.getState().databases[CSV].rows.map((r) => r.id)).toEqual(['row1', 'row2'])
  })

  it('leaves the open database as it is for the echo of our own write', async () => {
    const useStore = await afterAnEdit()
    const before = useStore.getState().databases[CSV]
    window.zen.openDatabase = vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(before)))
    await useStore.getState().syncDatabaseFromDisk(CSV)
    expect(useStore.getState().databases[CSV]).toBe(before)
  })

  it('reads no record page to find the echo of our own write', async () => {
    const useStore = await afterAnEdit()
    const held = { ...edited(), pageHasContent: { row1: true } }
    useStore.setState({ databases: { [CSV]: held as never } })
    window.zen.openDatabase = vi.fn().mockResolvedValue(edited())
    await useStore.getState().syncDatabaseFromDisk(CSV)
    expect(vi.mocked(window.zen.openDatabase).mock.calls).toEqual([[CSV, { pageFlags: false }]])
    expect(useStore.getState().databases[CSV]).toBe(held)
  })

  it('reads once more for all the events that come in during a read', async () => {
    const { useStore } = await loadStore()
    useStore.setState({ vault: { root: '/test', name: 'Test' }, databases: { [CSV]: doc as never }, noteContents: {} })
    const answers: ((doc: unknown) => void)[] = []
    window.zen.openDatabase = vi.fn().mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    const syncs = Array.from({ length: 50 }, () => useStore.getState().syncDatabaseFromDisk(CSV))
    await vi.advanceTimersByTimeAsync(0)
    answers[0](doc)
    await vi.advanceTimersByTimeAsync(0)
    answers[1](edited())
    await Promise.all(syncs)
    expect(window.zen.openDatabase).toHaveBeenCalledTimes(2)
    expect(useStore.getState().databases[CSV].rows[0].cells.f_a).toBe('new')
  })

  it('never puts an older read over a newer edit', async () => {
    const useStore = await afterAnEdit()
    let answer: (doc: unknown) => void = () => {}
    window.zen.openDatabase = vi.fn().mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const reading = useStore.getState().syncDatabaseFromDisk(CSV)
    const newer = edited()
    newer.rows[0].cells.f_a = 'newer'
    useStore.getState().updateDatabaseRows(CSV, newer as never)
    await vi.advanceTimersByTimeAsync(400)
    answer(edited())
    await reading
    expect(useStore.getState().databases[CSV].rows[0].cells.f_a).toBe('newer')
  })
})
