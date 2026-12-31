import { mkdtemp, mkdir, rm, writeFile, access } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { migrateLegacyAttachments, listAssets } from './vault'

const tempDirs: string[] = []

async function makeVault(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'zen-amig-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

const exists = (root: string, rel: string): Promise<boolean> =>
  access(path.join(root, rel))
    .then(() => true)
    .catch(() => false)

describe('migrateLegacyAttachments (#185 assets/ unification)', () => {
  it('moves the legacy dirs into assets/ and leaves everything at the vault root (#1204)', async () => {
    const root = await makeVault()
    await writeFile(path.join(root, 'photo.png'), 'x', 'utf8')
    await writeFile(path.join(root, 'note.md'), '# hi', 'utf8')
    await writeFile(path.join(root, 'books.csv'), 'id\n', 'utf8')
    await writeFile(path.join(root, 'Untitled drawing.excalidraw'), '{}', 'utf8') // #1086
    await mkdir(path.join(root, 'attachements'), { recursive: true })
    await writeFile(path.join(root, 'attachements', 'doc.pdf'), 'x', 'utf8')

    const { moved, skipped } = await migrateLegacyAttachments(root)
    expect(moved).toEqual(['assets/doc.pdf'])
    expect(skipped).toEqual([])
    expect(await exists(root, 'attachements')).toBe(false) // emptied + removed
    for (const kept of ['photo.png', 'note.md', 'books.csv', 'Untitled drawing.excalidraw']) {
      expect(await exists(root, kept)).toBe(true)
    }
  })

  it('makes no assets/ folder when there is nothing to move', async () => {
    const root = await makeVault()
    await writeFile(path.join(root, 'photo.png'), 'x', 'utf8')
    expect((await migrateLegacyAttachments(root)).moved).toEqual([])
    expect(await exists(root, 'assets')).toBe(false)
  })

  it('skips a file whose basename already exists in assets/ (keeps refs unambiguous)', async () => {
    const root = await makeVault()
    await mkdir(path.join(root, 'assets'), { recursive: true })
    await mkdir(path.join(root, '_assets'), { recursive: true })
    await writeFile(path.join(root, 'assets', 'logo.png'), 'existing', 'utf8')
    await writeFile(path.join(root, '_assets', 'logo.png'), 'legacy', 'utf8')

    const { moved, skipped } = await migrateLegacyAttachments(root)
    expect(moved).toEqual([])
    expect(skipped).toEqual(['_assets/logo.png'])
    expect(await exists(root, '_assets/logo.png')).toBe(true) // left in place
  })

  it('is idempotent and surfaces migrated assets via listAssets', async () => {
    const root = await makeVault()
    await mkdir(path.join(root, '_assets'), { recursive: true })
    await writeFile(path.join(root, '_assets', 'pic.png'), 'x', 'utf8')
    expect((await migrateLegacyAttachments(root)).moved).toEqual(['assets/pic.png'])
    expect((await migrateLegacyAttachments(root)).moved).toEqual([])

    const assets = await listAssets(root)
    expect(assets.map((a) => a.path)).toContain('assets/pic.png')
  })
})
