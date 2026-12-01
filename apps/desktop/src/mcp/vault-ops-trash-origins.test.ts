import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  archiveNote,
  deleteFolder,
  deleteNote,
  emptyTrash,
  moveNote,
  moveToTrash,
  renameFolder,
  renameNote,
  restoreFromTrash
} from './vault-ops'

// The command line's and MCP server's copy of the vault keeps the same trash
// origins record as the desktop app (shared-domain/trash-origins), so a note
// trashed by an agent and restored in the app, or the other way round, goes
// back where it was. Found on the Android candidate walk (2.96.0).

let root: string

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'zn-mcp-trash-origins-'))
  for (const dir of ['inbox/Work', 'archive/Work', 'quick', 'trash']) {
    await mkdir(path.join(root, dir), { recursive: true })
  }
  await writeFile(path.join(root, 'archive/Work/Report.md'), '# Report\n')
  await writeFile(path.join(root, 'quick/Idea.md'), '# Idea\n')
  await writeFile(path.join(root, 'inbox/Work/Plan.md'), '# Plan\n')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const origins = async (): Promise<unknown> =>
  JSON.parse(await readFile(path.join(root, '.zennotes/trash-origins.json'), 'utf8').catch(() => 'null'))

describe('the command line copy of trash and restore', () => {
  it('puts a note back in the Archive and the Quick Notes it came from', async () => {
    const report = await moveToTrash(root, 'archive/Work/Report.md')
    const idea = await moveToTrash(root, 'quick/Idea.md')
    expect(await origins()).toEqual({
      version: 1,
      origins: { [report.path]: 'archive', [idea.path]: 'quick' }
    })
    expect((await restoreFromTrash(root, report.path)).path).toBe('archive/Work/Report.md')
    expect((await restoreFromTrash(root, idea.path)).path).toBe('quick/Idea.md')
    expect(await origins()).toEqual({ version: 1, origins: {} })
  })

  it('reads a record the desktop app wrote, and the desktop reads its record', async () => {
    // The app archived and trashed the note; the record is all that says so.
    const archived = await archiveNote(root, 'inbox/Work/Plan.md')
    const trashed = await moveToTrash(root, archived.path)
    expect((await restoreFromTrash(root, trashed.path)).path).toBe('archive/Work/Plan.md')
  })

  it('writes nothing for the notes area, and forgets what is deleted or emptied', async () => {
    const plan = await moveToTrash(root, 'inbox/Work/Plan.md')
    expect(await origins()).toBeNull()
    await restoreFromTrash(root, plan.path)

    const report = await moveToTrash(root, 'archive/Work/Report.md')
    const idea = await moveToTrash(root, 'quick/Idea.md')
    await deleteNote(root, idea.path)
    expect(await origins()).toEqual({ version: 1, origins: { [report.path]: 'archive' } })
    await deleteFolder(root, 'trash', 'Work')
    expect(await origins()).toEqual({ version: 1, origins: {} })

    await writeFile(path.join(root, 'archive/Again.md'), '# Again\n')
    await moveToTrash(root, 'archive/Again.md')
    await emptyTrash(root)
    expect(await origins()).toEqual({ version: 1, origins: {} })
  })

  // The shared table's `move` section, on disk.
  it('keeps the origin through a rename, a folder rename and a move inside the trash', async () => {
    const trashed = await moveToTrash(root, 'archive/Work/Report.md')
    const renamed = await renameNote(root, trashed.path, 'Final')
    expect(await origins()).toEqual({ version: 1, origins: { [renamed.path]: 'archive' } })
    await renameFolder(root, 'trash', 'Work', 'Jobs')
    expect(await origins()).toEqual({ version: 1, origins: { 'trash/Jobs/Final.md': 'archive' } })
    const moved = await moveNote(root, 'trash/Jobs/Final.md', 'trash', '')
    expect((await restoreFromTrash(root, moved.path)).path).toBe('archive/Final.md')
    expect(await origins()).toEqual({ version: 1, origins: {} })
  })

  it('records a Move into the trash, and forgets a Move or Archive out of it', async () => {
    const moved = await moveNote(root, 'quick/Idea.md', 'trash', 'Ideas')
    expect(await origins()).toEqual({ version: 1, origins: { [moved.path]: 'quick' } })
    await moveNote(root, moved.path, 'inbox', '')
    expect(await origins()).toEqual({ version: 1, origins: {} })
    const report = await moveToTrash(root, 'archive/Work/Report.md')
    await archiveNote(root, report.path)
    expect(await origins()).toEqual({ version: 1, origins: {} })
  })
})
