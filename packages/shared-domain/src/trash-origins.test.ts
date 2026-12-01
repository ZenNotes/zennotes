import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  TRASH_ORIGINS_PATH,
  followMove,
  forgetTrashed,
  forgetTrashedUnder,
  parseTrashOrigins,
  recordTrashed,
  restoreTarget,
  serializeTrashOrigins,
  type TrashOrigins
} from './trash-origins'
import { shouldSyncVaultPath } from './cloud-sync'

// The table every program that moves notes in and out of the trash runs.
const cases = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../bridge-contract/fixtures/trash-origins.cases.json', import.meta.url)),
    'utf8'
  )
) as {
  path: string
  parse: Array<{ name: string; text: string | null; origins: TrashOrigins }>
  serialize: Array<{ name: string; origins: TrashOrigins; text: string }>
  record: Array<{ name: string; origins: TrashOrigins; trashPath: string; from: string; after: TrashOrigins }>
  restore: Array<{ name: string; origins: TrashOrigins; trashPath: string; target: string; after: TrashOrigins }>
  forget: Array<{ name: string; origins: TrashOrigins; trashPath: string; after: TrashOrigins }>
  forgetUnder: Array<{ name: string; origins: TrashOrigins; dir: string; after: TrashOrigins }>
  move: Array<{
    name: string
    origins: TrashOrigins
    from: string
    fromFolder: string
    to: string
    toFolder: string
    after: TrashOrigins
  }>
}

describe('the trash origins record, by the shared table', () => {
  it('lives where the table says', () => {
    expect(TRASH_ORIGINS_PATH).toBe(cases.path)
  })

  it.each(cases.parse)('reads: $name', ({ text, origins }) => {
    expect(parseTrashOrigins(text)).toEqual(origins)
  })

  it.each(cases.serialize)('writes: $name', ({ origins, text }) => {
    expect(serializeTrashOrigins(origins)).toBe(text)
    // And reads back what it wrote.
    expect(parseTrashOrigins(text)).toEqual(origins)
  })

  it.each(cases.record)('records a note moved to the trash: $name', ({ origins, trashPath, from, after }) => {
    expect(recordTrashed(origins, trashPath, from)).toEqual(after)
  })

  it.each(cases.restore)('restores: $name', ({ origins, trashPath, target, after }) => {
    expect(restoreTarget(origins, trashPath)).toBe(target)
    expect(forgetTrashed(origins, trashPath)).toEqual(after)
  })

  it.each(cases.forget)('forgets a note deleted for good: $name', ({ origins, trashPath, after }) => {
    expect(forgetTrashed(origins, trashPath)).toEqual(after)
  })

  it.each(cases.forgetUnder)('forgets a folder: $name', ({ origins, dir, after }) => {
    expect(forgetTrashedUnder(origins, dir)).toEqual(after)
  })

  it.each(cases.move)('follows a move: $name', ({ origins, from, fromFolder, to, toFolder, after }) => {
    expect(followMove(origins, from, fromFolder, to, toFolder)).toEqual(after)
  })

  it('hands back the same record when nothing changes, so nothing is written', () => {
    const origins: TrashOrigins = { 'trash/a.md': 'archive' }
    expect(recordTrashed(origins, 'trash/b.md', 'inbox')).toBe(origins)
    expect(recordTrashed(origins, 'trash/a.md', 'archive')).toBe(origins)
    expect(forgetTrashed(origins, 'trash/b.md')).toBe(origins)
    expect(forgetTrashedUnder(origins, 'trash/Work')).toBe(origins)
    expect(followMove(origins, 'Plan.md', 'inbox', 'archive/Plan.md', 'archive')).toBe(origins)
    expect(followMove(origins, 'trash/b.md', 'trash', 'trash/c.md', 'trash')).toBe(origins)
    expect(followMove(origins, 'trash/b.md', 'trash', 'Plan.md', 'inbox')).toBe(origins)
    expect(recordTrashed(origins, 'trash/a.md', 'quick')).not.toBe(origins)
  })

  it('stays on the device: the Cloud does not carry it', () => {
    // A note restored on another device goes to the notes area, as before.
    expect(shouldSyncVaultPath(TRASH_ORIGINS_PATH)).toBe(false)
  })

  it('never changes the record it is given', () => {
    const origins: TrashOrigins = Object.freeze({ 'trash/a.md': 'archive' })
    recordTrashed(origins, 'trash/b.md', 'quick')
    forgetTrashed(origins, 'trash/a.md')
    forgetTrashedUnder(origins, 'trash')
    followMove(origins, 'trash/a.md', 'trash', 'trash/z.md', 'trash')
    expect(origins).toEqual({ 'trash/a.md': 'archive' })
  })
})
