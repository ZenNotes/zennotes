// @vitest-environment jsdom

// Databases that link to each other, in the store: a linked one is read beside
// the one that is opened, a change in it reaches every total at once, and only
// the database someone changed is ever written.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseDoc } from '@shared/databases'

const M = 'Milestones.base/data.csv'
const P = 'Projects.base/data.csv'

const view = { id: 'v', name: 'Table', type: 'table' as const, filters: [], sorts: [] }

function milestones(): DatabaseDoc {
  return {
    version: 1, path: M, title: 'Milestones', idFieldId: 'mid', activeViewId: 'v', views: [view],
    fields: [
      { id: 'mid', name: 'id', type: 'text', hidden: true },
      { id: 'name', name: 'Name', type: 'text' },
      { id: 'cost', name: 'Cost', type: 'number' }
    ],
    rows: [
      { id: 'm1', cells: { mid: 'm1', name: 'Design', cost: '100' } },
      { id: 'm2', cells: { mid: 'm2', name: 'Build', cost: '250' } }
    ]
  }
}

function projects(): DatabaseDoc {
  return {
    version: 1, path: P, title: 'Projects', idFieldId: 'pid', activeViewId: 'v', views: [view],
    fields: [
      { id: 'pid', name: 'id', type: 'text', hidden: true },
      { id: 'name', name: 'Name', type: 'text' },
      { id: 'links', name: 'Milestones', type: 'relation', relation: { database: 'Milestones.base', key: 'mid' } },
      { id: 'total', name: 'Cost', type: 'rollup', rollup: { relation: 'links', field: 'cost', total: 'sum' } }
    ],
    rows: [{ id: 'p1', cells: { pid: 'p1', name: 'Website', links: 'm1 m2', total: '7' } }]
  }
}

let files: Record<string, DatabaseDoc | null>
const openDatabase = vi.fn(async (path: string) => files[path] ?? null)
const writeDatabaseRows = vi.fn(async () => undefined)
const writeDatabaseSchema = vi.fn(async () => undefined)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  files = { [M]: milestones(), [P]: projects() }
  for (const mock of [openDatabase, writeDatabaseRows, writeDatabaseSchema]) mock.mockClear()
})
afterEach(() => vi.useRealTimers())

async function loadStore() {
  vi.resetModules()
  localStorage.clear()
  Object.defineProperty(window, 'zen', {
    configurable: true,
    value: {
      getCapabilities: () => ({}),
      listNotes: async () => [],
      listFolders: async () => [],
      listAssets: async () => [],
      hasAssetsDir: async () => false,
      getVaultSettings: async () => ({}),
      scanTasks: async () => [],
      openDatabase,
      writeDatabaseRows,
      writeDatabaseSchema
    }
  })
  return (await import('./store')).useStore
}

const total = (databases: Record<string, DatabaseDoc>): string => databases[P].rows[0].cells.total

describe('linked databases in the store', () => {
  it('are read with the one that is opened, whose totals are right at once', async () => {
    const store = await loadStore()
    await store.getState().loadDatabase(P)
    const { databases } = store.getState()
    expect(databases[M].linkedOnly).toBe(true)
    expect(total(databases)).toBe('350')
    await vi.advanceTimersByTimeAsync(5000)
    expect(writeDatabaseRows).not.toHaveBeenCalled()
    expect(writeDatabaseSchema).not.toHaveBeenCalled()
  })

  it('pass a change on, and only the changed database is written', async () => {
    const store = await loadStore()
    await store.getState().loadDatabase(P)
    await store.getState().loadDatabase(M)
    const doc = store.getState().databases[M]
    expect(doc.linkedOnly).toBeUndefined()
    store.getState().updateDatabaseRows(M, {
      ...doc,
      rows: doc.rows.map((row) => (row.id === 'm1' ? { ...row, cells: { ...row.cells, cost: '1000', name: 'Research' } } : row))
    })
    expect(total(store.getState().databases)).toBe('1250')
    expect(store.getState().databases[P].rows[0].cells.links).toBe('m1 m2')
    await vi.advanceTimersByTimeAsync(5000)
    expect(writeDatabaseRows.mock.calls.map(([path]: unknown[]) => path)).toEqual([M])
    expect(writeDatabaseSchema).not.toHaveBeenCalled()
  })

  it('open a database whose link cannot be read, with its totals as they were', async () => {
    openDatabase.mockImplementation(async (path) => {
      if (path === M) throw new Error('Server unreachable')
      return files[path] ?? null
    })
    const store = await loadStore()
    await store.getState().loadDatabase(P)
    expect(total(store.getState().databases)).toBe('7')
    expect(store.getState().databasesLoadError[P]).toBeUndefined()
    openDatabase.mockImplementation(async (path) => files[path] ?? null)
  })

  it('save the new place of a linked database with the next change of a row', async () => {
    files[P] = { ...projects(), linksMoved: true }
    const store = await loadStore()
    await store.getState().loadDatabase(P)
    const doc = store.getState().databases[P]
    store.getState().updateDatabaseRows(P, { ...doc, rows: [...doc.rows] })
    await vi.advanceTimersByTimeAsync(5000)
    expect(writeDatabaseSchema).toHaveBeenCalledTimes(1)
    expect(store.getState().databases[P].linksMoved).toBeUndefined()
  })

  it('give a database read to be linked to the same totals and no tab', async () => {
    const store = await loadStore()
    const tabs = JSON.stringify(store.getState().paneLayout)
    expect((await store.getState().loadLinkedDatabase(M))?.title).toBe('Milestones')
    expect(JSON.stringify(store.getState().paneLayout)).toBe(tabs)
    expect(await store.getState().loadLinkedDatabase('Gone.base/data.csv')).toBeNull()
  })
})
