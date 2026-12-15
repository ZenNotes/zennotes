// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useStore } from '../store'
import { makeLeaf } from './pane-layout'
import { readPlaces, updatePlace } from './saved-places'

const original = useStore.getState()
const vault = { root: '/demo/travel', name: 'Travel' }
const note = {
  path: 'inbox/Travel.md', title: 'Travel', folder: 'inbox' as const, siblingOrder: 0,
  createdAt: 0, updatedAt: 0, size: 0, tags: [], wikilinks: [], assetEmbeds: [],
  hasAttachments: false, excerpt: ''
}
beforeEach(() => {
  vi.useFakeTimers()
  useStore.setState({ vault, notes: [note], workspaceRestored: true })
})
afterEach(() => {
  localStorage.clear()
  useStore.setState(original, true)
  vi.useRealTimers()
})

it('scopes bookmarks per vault and keeps searches and blocks distinct', () => {
  const search = { kind: 'search', query: 'path:Travel' } as const
  const block = { kind: 'block', path: note.path, anchor: 'station' } as const
  updatePlace(search)
  updatePlace(block)
  updatePlace(block)
  expect(readPlaces()).toEqual([block, search])
  useStore.setState({ vault: { ...vault, root: '/other' } })
  expect(readPlaces()).toEqual([])
  useStore.setState({ vault })
  expect(updatePlace(block, true)).toEqual([search])
})

it('saves dirty buffers before loading a layout and drops deleted tabs', async () => {
  const pane = makeLeaf([note.path, 'inbox/gone.md'])
  const current = { ...note, body: 'unsaved text' }
  let saved = ''
  const persistNote = vi.fn(async () => {
    saved = useStore.getState().noteContents[note.path].body
    useStore.setState({ noteDirty: {} })
  })
  const readNote = vi.fn(async () => ({ ...note, body: saved }))
  Object.assign(window, { zen: { readNote } })
  useStore.setState({ noteContents: { [note.path]: current }, noteDirty: { [note.path]: true }, persistNote })
  const snapshot = { ...useStore.getState().captureLayout(), paneLayout: pane, activePaneId: pane.id, sidebarWidth: 290 }
  updatePlace({ kind: 'layout', name: 'Travel', snapshot })
  expect(JSON.stringify(readPlaces())).not.toContain(current.body)
  await useStore.getState().restoreNamedLayout(snapshot)
  expect(persistNote).toHaveBeenCalledOnce()
  expect(readNote).toHaveBeenCalledOnce()
  expect(useStore.getState().activeNote?.body).toBe(current.body)
  expect(useStore.getState().paneLayout).toMatchObject({ tabs: [note.path] })
  expect(useStore.getState().sidebarWidth).toBe(290)
})

it('leaves the original layout in place if saving fails', async () => {
  const old = useStore.getState().paneLayout
  useStore.setState({ flushDirtyNotes: async () => { throw new Error('disk full') } })
  await useStore.getState().restoreNamedLayout({ ...useStore.getState().captureLayout(), paneLayout: makeLeaf() })
  expect(useStore.getState().paneLayout).toBe(old)
  expect(useStore.getState().workspaceTransitioning).toBe(false)
})
