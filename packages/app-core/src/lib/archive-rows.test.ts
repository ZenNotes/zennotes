import { describe, expect, it } from 'vitest'
import { DEFAULT_VAULT_SETTINGS, type NoteMeta } from '@shared/ipc'
import { buildArchiveRows } from './archive-rows'

const note = (path: string): NoteMeta => ({ path, title: path, folder: 'archive' }) as NoteMeta
const rows = (paths: string[], open: string[] = [], extra: { folders?: string[]; assets?: string[] } = {}) =>
  buildArchiveRows({
    notes: paths.map(note),
    folders: (extra.folders ?? []).map((subpath) => ({ folder: 'archive' as const, subpath })),
    assetPaths: extra.assets ?? [],
    settings: DEFAULT_VAULT_SETTINGS,
    openFolders: new Set(open)
  }).map((row) => (row.kind === 'folder' ? `${row.open ? '-' : '+'} ${row.label} (${row.count})` : row.note.path))

describe('buildArchiveRows (#1188)', () => {
  it('lists folders first and closed, then loose notes in their own order', () => {
    expect(rows(['archive/B.md', 'archive/Work/P.md', 'archive/A.md', 'archive/Home/H.md'])).toEqual([
      '+ Home (1)',
      '+ Work (1)',
      'archive/B.md',
      'archive/A.md'
    ])
  })

  it('opens one level at a time, and a closed folder hides what is under it', () => {
    const paths = ['archive/Work/P.md', 'archive/Work/Sub/S.md', 'archive/Workshop/W.md']
    expect(rows(paths, ['Work'])).toEqual([
      '- Work (2)',
      'archive/Work/P.md',
      '+ Work / Sub (1)',
      '+ Workshop (1)'
    ])
    expect(rows(paths, ['Work/Sub'])).toEqual(['+ Work (2)', '+ Workshop (1)'])
  })

  it('gives a folder of files or a database a row, and an emptied folder none', () => {
    expect(
      rows([], [], { folders: ['Gone', 'Books.base', 'Books.base/deep'], assets: ['archive/Pics/a.png', 'inbox/x.png'] })
    ).toEqual(['+ Books (0)', '+ Pics (0)'])
  })
})
