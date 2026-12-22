import assert from 'node:assert/strict'
import { test } from 'vitest'
import { MemoryVaultFileSystem } from './memory-fs'
import { PortableVault } from './vault-fs'

// #1189: a vault kept in the GitLab wiki order (`[[label|note]]`) renames on
// this device as desktop main does: only the side after the pipe names the
// note, and the note index, which keeps the part before it, hides no link.

function fixture(order?: 'alias-target') {
  const fs = new MemoryVaultFileSystem(), vault = new PortableVault('Fixture', fs)
  fs.put(
    '.zennotes/vault.json',
    JSON.stringify({ primaryNotesLocation: 'inbox', ...(order ? { links: { wikilinkOrder: order } } : {}) })
  )
  fs.put('inbox/Plan.md', 'A plan.\n')
  fs.put('inbox/x.md', 'The note.\n')
  fs.put('inbox/Links.md', 'See [[Plan|x]].\n')
  return { fs, vault }
}

test('a GitLab-order vault rewrites the note side of a link, never its label', async () => {
  const { fs, vault } = fixture('alias-target')
  await vault.listNotes()
  await vault.renameNote('inbox/Plan.md', 'Roadmap')
  assert.equal(await fs.readTextOrNull('inbox/Links.md'), 'See [[Plan|x]].\n')
  await vault.renameNote('inbox/x.md', 'y')
  assert.equal(await fs.readTextOrNull('inbox/Links.md'), 'See [[Plan|y]].\n')
})

test('the default order keeps rewriting the first side', async () => {
  const { fs, vault } = fixture()
  await vault.listNotes()
  await vault.renameNote('inbox/Plan.md', 'Roadmap')
  assert.equal(await fs.readTextOrNull('inbox/Links.md'), 'See [[Roadmap|x]].\n')
})
