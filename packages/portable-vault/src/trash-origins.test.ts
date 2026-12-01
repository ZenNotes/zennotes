import assert from 'node:assert/strict'
import { test } from 'vitest'
import { DEFAULT_VAULT_SETTINGS } from '@zennotes/bridge-contract/ipc'
import { TRASH_ORIGINS_PATH } from '@zennotes/shared-domain/trash-origins'
import { MemoryVaultFileSystem } from './memory-fs'
import { PortableVault } from './vault-fs'

// Found on the Android candidate walk (2.96.0): a note trashed from the
// Archive came back in the notes area. These run the shared vault code the web
// app and both phones use, through remapped system folders, as people have.
function fixture(rootMode = false) {
  const fs = new MemoryVaultFileSystem()
  const vault = new PortableVault('Fixture', fs)
  Object.assign(vault, {
    settingsCache: {
      ...structuredClone(DEFAULT_VAULT_SETTINGS),
      primaryNotesLocation: rootMode ? 'root' : 'inbox',
      systemFolderPaths: { inbox: 'Notes', archive: 'Old', trash: 'Bin', quick: 'Capture' }
    },
    listNotes: async () => [],
    invalidateMeta: () => {},
    metaForPath: async (path: string) => ({ path, title: path.split('/').pop() })
  })
  const notes = rootMode ? '' : 'Notes/'
  fs.put(`${notes}Work/Plan.md`, '# Plan\n')
  fs.put('Old/Work/Report.md', '# Report\n')
  fs.put('Capture/Idea.md', '# Idea\n')
  return { fs, vault, notes }
}

const record = (fs: MemoryVaultFileSystem): unknown => {
  const text = fs.text(TRASH_ORIGINS_PATH)
  return text === undefined || text === null ? null : JSON.parse(text)
}

for (const rootMode of [false, true]) {
  test(`a note trashed from the Archive goes back to the Archive, subfolder and all (root=${rootMode})`, async () => {
    const { fs, vault } = fixture(rootMode)
    const trashed = await vault.moveToTrash('Old/Work/Report.md')
    assert.equal(trashed.path, 'Bin/Work/Report.md')
    assert.deepEqual(record(fs), { version: 1, origins: { 'Bin/Work/Report.md': 'archive' } })

    const restored = await vault.restoreFromTrash(trashed.path)
    assert.equal(restored.path, 'Old/Work/Report.md')
    assert.equal(fs.text('Old/Work/Report.md'), '# Report\n')
    // Restored, it has no entry left.
    assert.deepEqual(record(fs), { version: 1, origins: {} })
  })

  test(`a note trashed from the Quick Notes goes back there; from the notes area, to the notes area (root=${rootMode})`, async () => {
    const { fs, vault, notes } = fixture(rootMode)
    const idea = await vault.moveToTrash('Capture/Idea.md')
    assert.equal((await vault.restoreFromTrash(idea.path)).path, 'Capture/Idea.md')

    const plan = await vault.moveToTrash(`${notes}Work/Plan.md`)
    assert.equal((await vault.restoreFromTrash(plan.path)).path, `${notes}Work/Plan.md`)
    assert.ok(fs.text(`${notes}Work/Plan.md`))
  })
}

test('a vault that only ever trashes from the notes area never gets the file', async () => {
  const { fs, vault } = fixture()
  const plan = await vault.moveToTrash('Notes/Work/Plan.md')
  await vault.restoreFromTrash(plan.path)
  assert.equal(record(fs), null)
})

test('a later note trashed from the notes area clears a stale entry at its path', async () => {
  const { fs, vault } = fixture()
  // An older program restored a note without reading the record, leaving its entry.
  fs.put(TRASH_ORIGINS_PATH, JSON.stringify({ version: 1, origins: { 'Bin/Work/Plan.md': 'archive' } }))
  const plan = await vault.moveToTrash('Notes/Work/Plan.md')
  assert.equal(plan.path, 'Bin/Work/Plan.md')
  assert.deepEqual(record(fs), { version: 1, origins: {} })
  assert.equal((await vault.restoreFromTrash(plan.path)).path, 'Notes/Work/Plan.md')
})

test('deleting a trashed note for good, deleting a trash folder and emptying the trash drop their entries', async () => {
  const { fs, vault } = fixture()
  fs.put('Old/Work/Two.md', '# Two\n')
  fs.put('Old/Other/Three.md', '# Three\n')
  const report = await vault.moveToTrash('Old/Work/Report.md')
  const two = await vault.moveToTrash('Old/Work/Two.md')
  const three = await vault.moveToTrash('Old/Other/Three.md')
  const idea = await vault.moveToTrash('Capture/Idea.md')
  assert.equal(Object.keys((record(fs) as { origins: object }).origins).length, 4)

  await vault.deleteNote(report.path)
  assert.deepEqual(Object.keys((record(fs) as { origins: object }).origins).sort(), [three.path, idea.path, two.path].sort())

  await vault.deleteFolder('trash', 'Work')
  assert.deepEqual(Object.keys((record(fs) as { origins: object }).origins).sort(), [three.path, idea.path].sort())

  await vault.emptyTrash()
  assert.deepEqual(record(fs), { version: 1, origins: {} })
})

test('a record that cannot be read restores to the notes area, and the trash still works', async () => {
  const { fs, vault } = fixture()
  const trashed = await vault.moveToTrash('Old/Work/Report.md')
  fs.put(TRASH_ORIGINS_PATH, '{ this is not json')
  assert.equal((await vault.restoreFromTrash(trashed.path)).path, 'Notes/Work/Report.md')
})

// The moves past Trash and Restore (shared table, `move` section): a note
// renamed or moved inside the trash keeps its origin, Move into the trash
// records one, and Move or Archive out of it forgets it.
test('a note renamed or moved in the trash, or its folder renamed, still goes back to the Archive', async () => {
  const { fs, vault } = fixture()
  const trashed = await vault.moveToTrash('Old/Work/Report.md')
  const renamed = await vault.renameNote(trashed.path, 'Final')
  assert.equal(renamed.path, 'Bin/Work/Final.md')
  assert.deepEqual(record(fs), { version: 1, origins: { 'Bin/Work/Final.md': 'archive' } })

  await vault.renameFolder('trash', 'Work', 'Jobs')
  assert.deepEqual(record(fs), { version: 1, origins: { 'Bin/Jobs/Final.md': 'archive' } })

  const moved = await vault.moveNote('Bin/Jobs/Final.md', 'trash', '')
  assert.equal(moved.path, 'Bin/Final.md')
  assert.equal((await vault.restoreFromTrash(moved.path)).path, 'Old/Final.md')
  assert.deepEqual(record(fs), { version: 1, origins: {} })
})

test('Move into the trash records where the note was; Move or Archive out of it forgets', async () => {
  const { fs, vault } = fixture()
  const moved = await vault.moveNote('Capture/Idea.md', 'trash', 'Ideas')
  assert.deepEqual(record(fs), { version: 1, origins: { [moved.path]: 'quick' } })
  await vault.moveNote(moved.path, 'inbox', '')
  assert.deepEqual(record(fs), { version: 1, origins: {} })

  const report = await vault.moveToTrash('Old/Work/Report.md')
  await vault.archiveNote(report.path)
  assert.deepEqual(record(fs), { version: 1, origins: {} })
})
