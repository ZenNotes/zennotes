import { describe, expect, it, vi } from 'vitest'
import {
  moveFolderBetweenAreas,
  rekeyFolderMapForAreaMove,
  rewriteFavoritesForAreaMove,
  type FolderAreaMoveIO
} from './folder-area-move'

/** Files by path; `dirs` holds folders, so an empty one exists too. */
function disk(files: Record<string, string>, emptyDirs: string[] = []) {
  const entries = new Map(Object.entries(files))
  const dirs = new Set<string>()
  const addDirs = (path: string): void => {
    const parts = path.split('/')
    for (let i = 1; i <= parts.length; i += 1) dirs.add(parts.slice(0, i).join('/'))
  }
  for (const path of entries.keys()) if (path.includes('/')) addDirs(path.slice(0, path.lastIndexOf('/')))
  emptyDirs.forEach(addDirs)
  let failRename: string | null = null
  const io: FolderAreaMoveIO = {
    stat: async (path) => (entries.has(path) ? 'file' : dirs.has(path) ? 'directory' : null),
    mkdir: async (path) => addDirs(path),
    rename: async (from, to) => {
      if (from === failRename) throw new Error('disk says no')
      if (entries.has(from)) {
        entries.set(to, entries.get(from)!)
        entries.delete(from)
        return
      }
      for (const [path, body] of [...entries])
        if (path.startsWith(`${from}/`)) {
          entries.set(to + path.slice(from.length), body)
          entries.delete(path)
        }
      for (const dir of [...dirs])
        if (dir === from || dir.startsWith(`${from}/`)) {
          dirs.delete(dir)
          dirs.add(to + dir.slice(from.length))
        }
    },
    list: async (path) => [
      ...new Set(
        [...entries.keys(), ...dirs]
          .filter((entry) => entry.startsWith(`${path}/`))
          .map((entry) => entry.slice(path.length + 1).split('/')[0])
      )
    ],
    removeFile: async (path) => void entries.delete(path),
    removeEmptyFolder: async (path) => {
      if ((await io.list(path)).length) throw new Error('not empty')
      dirs.delete(path)
    }
  }
  return {
    io,
    dirs,
    files: () => Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : 1))),
    failOn: (path: string) => {
      failRename = path
    }
  }
}

const move = (d: ReturnType<typeof disk>, from = 'inbox/Work', to = 'archive/Work', commit = async () => {}) =>
  moveFolderBetweenAreas(d.io, from, to, commit)

describe('moveFolderBetweenAreas (#1188)', () => {
  it('moves the folder whole, with everything in it and every sidecar', async () => {
    const d = disk({
      'inbox/Work/Plan.md': 'plan',
      'inbox/Work/Deep/img.png': 'png',
      'inbox/Work/Books.base/data.csv': 'csv',
      '.zennotes/comments/inbox/Work/Plan.md.comments.json': 'c',
      '.zennotes/note-metadata/inbox/Work/Plan.md.metadata.json': 'm',
      '.zennotes/agent-edits/inbox/Work/Plan.md.json': 'e'
    })
    expect(await move(d)).toEqual([{ from: 'inbox/Work', to: 'archive/Work', directory: true }])
    expect(d.files()).toEqual({
      '.zennotes/agent-edits/archive/Work/Plan.md.json': 'e',
      '.zennotes/comments/archive/Work/Plan.md.comments.json': 'c',
      '.zennotes/note-metadata/archive/Work/Plan.md.metadata.json': 'm',
      'archive/Work/Books.base/data.csv': 'csv',
      'archive/Work/Deep/img.png': 'png',
      'archive/Work/Plan.md': 'plan'
    })
    expect(d.dirs.has('inbox/Work')).toBe(false)
  })

  it('merges into a folder the Archive already has, and keeps both of a clash', async () => {
    const d = disk({
      'inbox/Work/Plan.md': 'live',
      'inbox/Work/Plan 2.md': 'live 2',
      'inbox/Work/Sub/A.md': 'a',
      'inbox/Work/.DS_Store': 'junk',
      'archive/Work/Plan.md': 'old',
      'archive/Work/Sub/B.md': 'b',
      'archive/Work/.DS_Store': 'junk',
      '.zennotes/comments/inbox/Work/Plan.md.comments.json': 'live',
      '.zennotes/comments/archive/Work/Plan.md.comments.json': 'old'
    })
    await move(d)
    const files = d.files()
    expect(files['archive/Work/Plan.md']).toBe('old')
    expect(Object.keys(files).filter((path) => path.startsWith('inbox'))).toEqual([])
    const live = Object.keys(files).find((path) => path.startsWith('archive/') && files[path] === 'live')!
    expect(live).toMatch(/^archive\/Work\/Plan .*\d\.md$/)
    expect(files[`.zennotes/comments/${live}.comments.json`]).toBe('live')
    expect(files['.zennotes/comments/archive/Work/Plan.md.comments.json']).toBe('old')
    expect(Object.values(files)).toEqual(expect.arrayContaining(['live 2', 'a', 'b']))
    expect(d.dirs.has('inbox/Work')).toBe(false)
    expect(d.dirs.has('.zennotes/comments/inbox/Work')).toBe(false)
  })

  it('never mixes two databases of the same name', async () => {
    const d = disk({
      'inbox/Work/Books.base/data.csv': 'live',
      'archive/Work/Books.base/data.csv': 'old'
    })
    await move(d)
    expect(d.files()).toEqual({
      'archive/Work/Books 2.base/data.csv': 'live',
      'archive/Work/Books.base/data.csv': 'old'
    })
  })

  it('comes back after a merge, though empty sidecar folders were left', async () => {
    const d = disk(
      { 'archive/Work/Plan.md': 'plan', '.zennotes/note-metadata/archive/Work/Plan.md.metadata.json': 'm' },
      ['.zennotes/note-metadata/inbox/Work', '.zennotes/comments/inbox/Work']
    )
    await move(d, 'archive/Work', 'inbox/Work')
    expect(d.files()).toEqual({
      '.zennotes/note-metadata/inbox/Work/Plan.md.metadata.json': 'm',
      'inbox/Work/Plan.md': 'plan'
    })
  })

  it("refuses to take over another note's comments, and changes nothing", async () => {
    const files = {
      'inbox/Work/Plan.md': 'plan',
      '.zennotes/comments/archive/Work/Gone.md.comments.json': 'someone else',
      '.zennotes/note-metadata/archive/Work/Gone.md.metadata.json': 'm'
    }
    const d = disk(files)
    await expect(move(d)).rejects.toThrow('.zennotes/comments/archive/Work/Gone.md.comments.json')
    expect(d.files()).toEqual(files)
  })

  it('puts everything back when a move or the settings save fails', async () => {
    const files = { 'inbox/Work/A.md': 'a', 'inbox/Work/B.md': 'b', 'archive/Work/C.md': 'c' }
    const first = disk(files)
    first.failOn('inbox/Work/B.md')
    await expect(move(first)).rejects.toThrow('disk says no')
    expect(first.files()).toEqual(files)

    const second = disk(files)
    const commit = vi.fn(async () => {
      throw new Error('settings say no')
    })
    await expect(move(second, 'inbox/Work', 'archive/Work', commit)).rejects.toThrow('settings say no')
    expect(second.files()).toEqual(files)
  })
})

it('carries icons across, and keeps one already chosen on the other side', () => {
  expect(
    rekeyFolderMapForAreaMove(
      { 'inbox:Work': 'star', 'inbox:Work/Sub': 'bolt', 'inbox:Workshop': 'moon', 'archive:Work': 'box' },
      'inbox',
      'archive',
      'Work'
    )
  ).toEqual({ 'inbox:Workshop': 'moon', 'archive:Work': 'box', 'archive:Work/Sub': 'bolt' })
})

it('repoints favorites, a renamed clash included', () => {
  expect(
    rewriteFavoritesForAreaMove(
      ['inbox:Work', 'inbox/Work/Plan.md', 'inbox/Work/Sub/A.md', 'inbox/Workshop/X.md'],
      'inbox',
      'archive',
      'Work',
      [
        { from: 'inbox/Work/Plan.md', to: 'archive/Work/Plan 2.md', directory: false },
        { from: 'inbox/Work/Sub', to: 'archive/Work/Sub', directory: true }
      ]
    )
  ).toEqual(['archive:Work', 'archive/Work/Plan 2.md', 'archive/Work/Sub/A.md', 'inbox/Workshop/X.md'])
})
