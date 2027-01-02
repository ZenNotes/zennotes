import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { writeMarkdownExport } from './note-markdown-export'

// #1216: a copy of a note, anywhere on disk, that never costs another note.

let dir: string
let vault: string
let note: string
let other: string
const read = (file: string): Promise<string> => fs.readFile(file, 'utf8')

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zn-md-export-'))
  vault = path.join(dir, 'vault')
  note = path.join(vault, 'Plan.md')
  other = path.join(vault, 'Work', 'Other.md')
  await fs.mkdir(path.dirname(other), { recursive: true })
  await fs.writeFile(note, 'the plan')
  await fs.writeFile(other, 'the other note')
})

afterEach(() => fs.rm(dir, { recursive: true, force: true }))

describe('writeMarkdownExport', () => {
  it('writes the bytes it was given outside the vault and leaves the note alone', async () => {
    const bytes = Buffer.from([0xef, 0xbb, 0xbf, 0x61, 0x0d, 0x0a, 0xe9])
    const target = path.join(dir, 'Desktop', 'Plan.md')
    expect(await writeMarkdownExport(target, bytes, vault)).toBe(target)
    expect(await fs.readFile(target)).toEqual(bytes)
    expect(await read(note)).toBe('the plan')
  })

  it('replaces a file outside the vault, which the dialog asked about', async () => {
    const target = path.join(dir, 'Plan.md')
    await fs.writeFile(target, 'an older and much longer export')
    await writeMarkdownExport(target, 'new', vault)
    expect(await read(target)).toBe('new')
  })

  it('refuses the note itself and any other file in the vault', async () => {
    for (const target of [note, other]) {
      await expect(writeMarkdownExport(target, 'copy', vault)).rejects.toThrow(/in your vault/)
    }
    expect(await read(note)).toBe('the plan')
    expect(await read(other)).toBe('the other note')
  })

  it('refuses a vault note reached another way: no extension, or a symlink', async () => {
    await expect(
      writeMarkdownExport(path.join(vault, 'Work', 'Other'), 'copy', vault)
    ).rejects.toThrow(/in your vault/)
    if (process.platform !== 'win32') {
      const link = path.join(dir, 'link.md')
      await fs.symlink(other, link)
      await expect(writeMarkdownExport(link, 'copy', vault)).rejects.toThrow(/in your vault/)
    }
    expect(await read(other)).toBe('the other note')
  })

  it.skipIf(process.platform === 'win32')(
    'refuses a vault file that is, or sits behind, a symlink out of the vault',
    async () => {
      const shared = path.join(dir, 'Dropbox', 'Shared.md')
      await fs.mkdir(path.dirname(shared))
      await fs.writeFile(shared, 'the team note')
      await fs.symlink(path.dirname(shared), path.join(vault, 'Team'))
      await fs.symlink(shared, path.join(vault, 'Linked.md'))
      // The same vault under another name, as /tmp is of /private/tmp.
      const alias = path.join(dir, 'vault-alias')
      await fs.symlink(vault, alias)
      for (const target of [
        path.join(vault, 'Team', 'Shared.md'),
        path.join(vault, 'Linked.md'),
        path.join(alias, 'Team', 'Shared.md'),
        path.join(alias, 'Linked.md')
      ]) {
        await expect(writeMarkdownExport(target, 'copy', vault)).rejects.toThrow(/in your vault/)
      }
      expect(await read(shared)).toBe('the team note')
    }
  )

  it('may add a new note to the vault', async () => {
    const target = path.join(vault, 'Work', 'Plan copy.md')
    await writeMarkdownExport(target, 'copy', vault)
    expect(await read(target)).toBe('copy')
  })

  it('does not take a folder beside the vault for the vault', async () => {
    const sibling = path.join(dir, 'vault-exports', 'Plan.md')
    await writeMarkdownExport(sibling, 'one', vault)
    await writeMarkdownExport(sibling, 'two', vault)
    expect(await read(sibling)).toBe('two')
  })

  it('adds a missing .md, and never replaces a file the dialog did not ask about', async () => {
    const bare = path.join(dir, 'Plan v1.2')
    expect(await writeMarkdownExport(bare, 'one', vault)).toBe(`${bare}.md`)
    await expect(writeMarkdownExport(bare, 'two', vault)).rejects.toThrow(
      'Plan v1.2.md already exists there.'
    )
    expect(await read(`${bare}.md`)).toBe('one')
  })

  it('writes a note from a server, where there is no vault folder to guard', async () => {
    const target = path.join(dir, 'Remote.md')
    await writeMarkdownExport(target, 'from the server', null)
    expect(await read(target)).toBe('from the server')
  })
})
