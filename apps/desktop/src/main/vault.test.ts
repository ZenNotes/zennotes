import { promises as fsPromises } from 'node:fs'
import { chmod, mkdtemp, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VaultSettings } from '@shared/ipc'
import {
  absolutePath,
  appendToNote,
  archiveNote,
  deleteAsset,
  deleteNote,
  describeVault,
  duplicateAsset,
  emptyDeletedAssets,
  emptyTrash,
  createNote,
  ensureVaultLayout,
  folderForRelativePath,
  forgetLocalVault,
  generateDemoTour,
  getVaultSettings,
  importFiles,
  importPastedImage,
  invalidateNoteMetaCache,
  invalidateVaultSettingsCache,
  listDeletedAssets,
  listAssets,
  listNotes,
  listFolders,
  migrateLegacyAttachments,
  moveAsset,
  moveNote,
  renameNote,
  moveToTrash,
  rememberLocalVault,
  purgeDeletedAsset,
  renameAsset,
  moveFolder,
  renameFolder,
  renameLocalVault,
  deleteFolder,
  readNote,
  readNoteComments,
  removeDemoTour,
  writeNoteComments,
  restoreDeletedAsset,
  restoreFromTrash,
  rootContentHiddenByInboxMode,
  settleSeededInbox,
  searchVaultText,
  searchVaultTextCapabilities,
  setVaultSettings,
  unarchiveNote,
  vaultChangeAffectsSettings,
  isAtomicWriteTempPath,
  renameWithRetry,
  writeNote
} from './vault'

import { registerEphemeralRoot, unregisterEphemeralRoot } from './ephemeral-vaults'
import { NEIGHBOUR_FILE_IDS, useWindowsFileIds } from './windows-file-ids.testing'

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  const dirs = tempDirs.splice(0)
  // listNotes writes its metadata snapshot into `.zennotes` a second later.
  // On a slow Windows runner that write landed while the folder was being
  // removed, and rmdir failed with ENOTEMPTY. Invalidating a root also cancels
  // its pending write.
  for (const dir of dirs) invalidateNoteMetaCache(dir)
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('rootContentHiddenByInboxMode (#195)', () => {
  it('flags an Obsidian-style vault (root notes + custom folders) stuck in inbox mode', async () => {
    const root = await makeTempDir('zennotes-vault-hidden-')
    await mkdir(root, { recursive: true })
    await writeFile(path.join(root, 'index.md'), '# Index\n')
    await mkdir(path.join(root, 'concepts'), { recursive: true })
    const base = await getVaultSettings(root)
    await setVaultSettings(root, { ...base, primaryNotesLocation: 'inbox' })
    expect(await rootContentHiddenByInboxMode(root)).toBe(true)
  })

  it('is false once the vault is switched to root mode', async () => {
    const root = await makeTempDir('zennotes-vault-rootmode-')
    await mkdir(root, { recursive: true })
    await writeFile(path.join(root, 'index.md'), '# Index\n')
    const base = await getVaultSettings(root)
    await setVaultSettings(root, { ...base, primaryNotesLocation: 'root' })
    expect(await rootContentHiddenByInboxMode(root)).toBe(false)
  })

  it('is false for an inbox-mode vault with no root content to hide', async () => {
    const root = await makeTempDir('zennotes-vault-emptyroot-')
    await mkdir(path.join(root, 'inbox'), { recursive: true })
    const base = await getVaultSettings(root)
    await setVaultSettings(root, { ...base, primaryNotesLocation: 'inbox' })
    expect(await rootContentHiddenByInboxMode(root)).toBe(false)
  })
})

describe('opening a folder leaves it as it was (#1204)', () => {
  const visible = async (dir: string): Promise<string[]> =>
    (await fsPromises.readdir(dir)).filter((name) => !name.startsWith('.')).sort()

  it('creates no folder and moves no file in a project', async () => {
    const root = await makeTempDir('zennotes-quiet-project-')
    await mkdir(path.join(root, 'docs'))
    await writeFile(path.join(root, 'README.md'), '![logo](logo.png)\n')
    await writeFile(path.join(root, 'docs', 'Guide.md'), '# Guide\n')
    await writeFile(path.join(root, 'logo.png'), 'x')
    await ensureVaultLayout(root)
    expect(await visible(root)).toEqual(['README.md', 'docs', 'logo.png'])
    expect((await listNotes(root)).map((note) => note.path).sort()).toEqual(['README.md', 'docs/Guide.md'])
    expect((await listAssets(root)).map((asset) => asset.path)).toEqual(['logo.png'])
  })

  it.each(['folder', 'file'])('writes no Welcome in an empty git repository (.git is a %s)', async (kind) => {
    const root = await makeTempDir('zennotes-quiet-git-')
    if (kind === 'folder') await mkdir(path.join(root, '.git'))
    else await writeFile(path.join(root, '.git'), 'gitdir: elsewhere\n')
    await ensureVaultLayout(root)
    expect(await visible(root)).toEqual([])
  })

  it('welcomes a brand new vault, and makes only the folder the note is in', async () => {
    const root = await makeTempDir('zennotes-quiet-new-')
    await ensureVaultLayout(root)
    expect(await visible(root)).toEqual(['inbox'])
    expect(await visible(path.join(root, 'inbox'))).toEqual(['Welcome.md'])
  })

  it('does not bring the Welcome back once the vault was used and emptied', async () => {
    const root = await makeTempDir('zennotes-quiet-emptied-')
    await mkdir(path.join(root, '.zennotes'))
    await writeFile(path.join(root, '.zennotes', 'workspace.json'), '{}')
    await ensureVaultLayout(root)
    expect(await visible(root)).toEqual([])
  })

  it('makes each system folder with the first note that goes into it', async () => {
    const root = await makeTempDir('zennotes-quiet-lazy-')
    await writeFile(path.join(root, 'One.md'), '# One\n')
    await writeFile(path.join(root, 'Two.md'), '# Two\n')
    await ensureVaultLayout(root)
    await createNote(root, 'quick', 'Scratch')
    expect(await visible(root)).toEqual(['One.md', 'Two.md', 'quick'])
    await archiveNote(root, 'One.md')
    await moveToTrash(root, 'Two.md')
    expect(await visible(root)).toEqual(['archive', 'quick', 'trash'])
  })

  it('takes missing folders as empty everywhere it lists or empties them', async () => {
    const root = await makeTempDir('zennotes-quiet-missing-')
    await writeFile(path.join(root, 'One.md'), '# One\n')
    await ensureVaultLayout(root)
    expect(await listFolders(root)).toEqual([])
    await emptyTrash(root)
    expect(await visible(root)).toEqual(['One.md'])
  })
})

describe('a folder opened empty, then filled', () => {
  const exists = (p: string): Promise<boolean> =>
    stat(p).then(
      () => true,
      () => false
    )

  async function seededVault(): Promise<string> {
    const root = await makeTempDir('zennotes-vault-seeded-')
    await ensureVaultLayout(root)
    expect(await exists(path.join(root, 'inbox', 'Welcome.md'))).toBe(true)
    expect((await getVaultSettings(root)).primaryNotesLocation).toBe('inbox')
    return root
  }

  async function copyFolderIn(root: string): Promise<void> {
    await mkdir(path.join(root, 'Projects'), { recursive: true })
    await writeFile(path.join(root, 'Projects', 'Plan.md'), '# Plan\n')
    invalidateVaultSettingsCache(root)
  }

  it('takes away the system inbox holding only an untouched Welcome', async () => {
    const root = await seededVault()
    await copyFolderIn(root)
    expect(await settleSeededInbox(root)).toBe(true)
    expect(await exists(path.join(root, 'inbox'))).toBe(false)
    expect((await getVaultSettings(root)).primaryNotesLocation).toBe('root')
    expect(await readFile(path.join(root, 'Projects', 'Plan.md'), 'utf8')).toBe('# Plan\n')
  })

  it('heals a vault that already turned, the next time it opens', async () => {
    const root = await seededVault()
    await copyFolderIn(root)
    await ensureVaultLayout(root)
    expect(await exists(path.join(root, 'inbox'))).toBe(false)
  })

  it('leaves an empty inbox on its own: it may be a capture tool\'s', async () => {
    const root = await seededVault()
    await rm(path.join(root, 'inbox', 'Welcome.md'))
    await writeFile(path.join(root, 'inbox', '.DS_Store'), 'x')
    await copyFolderIn(root)
    expect(await settleSeededInbox(root)).toBe(false)
    await ensureVaultLayout(root)
    expect(await exists(path.join(root, 'inbox'))).toBe(true)
  })

  it('takes away an empty inbox and what Finder left in it on a switch to root mode', async () => {
    const root = await seededVault()
    await rm(path.join(root, 'inbox', 'Welcome.md'))
    await writeFile(path.join(root, 'inbox', '.DS_Store'), 'x')
    const base = await getVaultSettings(root)
    const stated = await setVaultSettings(root, { ...base, primaryNotesLocation: 'inbox' })
    await setVaultSettings(root, { ...stated, primaryNotesLocation: 'root' })
    expect(await exists(path.join(root, 'inbox'))).toBe(false)
  })

  it('keeps an edit that lands while the Welcome is being looked at', async () => {
    const root = await seededVault()
    await copyFolderIn(root)
    const welcome = path.join(root, 'inbox', 'Welcome.md')
    const realRename = fsPromises.rename
    const rename = vi.spyOn(fsPromises, 'rename').mockImplementationOnce(async (from, to) => {
      // The first hash has passed. The edit lands before the file moves.
      await writeFile(welcome, '# Mine now\n')
      await realRename(from, to)
    })
    expect(await settleSeededInbox(root)).toBe(false)
    rename.mockRestore()
    expect(await readFile(welcome, 'utf8')).toBe('# Mine now\n')
    expect((await fsPromises.readdir(path.join(root, 'inbox'))).sort()).toEqual(['Welcome.md'])
  })

  it('keeps a file saved while the Welcome is out of the way, and the folder with it', async () => {
    const root = await seededVault()
    await copyFolderIn(root)
    const welcome = path.join(root, 'inbox', 'Welcome.md')
    const realRename = fsPromises.rename
    const rename = vi.spyOn(fsPromises, 'rename').mockImplementationOnce(async (from, to) => {
      await realRename(from, to)
      await writeFile(welcome, '# Saved after the move\n')
    })
    await settleSeededInbox(root)
    rename.mockRestore()
    expect(await readFile(welcome, 'utf8')).toBe('# Saved after the move\n')
    expect(await fsPromises.readdir(path.join(root, 'inbox'))).toEqual(['Welcome.md'])
  })

  it('keeps a Welcome with comments on it', async () => {
    const root = await seededVault()
    await writeNoteComments(root, 'inbox/Welcome.md', [
      {
        id: 'c1',
        body: 'mine',
        anchorStart: 0,
        anchorEnd: 1,
        anchorText: '#',
        createdAt: 1,
        updatedAt: 1
      } as never
    ])
    await copyFolderIn(root)
    expect(await settleSeededInbox(root)).toBe(false)
    expect(await exists(path.join(root, 'inbox', 'Welcome.md'))).toBe(true)
  })

  it('keeps the Welcome when root mode is chosen with nothing else in the vault', async () => {
    const root = await seededVault()
    const base = await getVaultSettings(root)
    const asRoot = await setVaultSettings(root, { ...base, primaryNotesLocation: 'root' })
    expect(await exists(path.join(root, 'inbox', 'Welcome.md'))).toBe(true)
    // Switching back in the same breath finds the vault as it was.
    await setVaultSettings(root, { ...asRoot, primaryNotesLocation: 'inbox' })
    expect(await exists(path.join(root, 'inbox', 'Welcome.md'))).toBe(true)
  })

  it('lets the Welcome go once a vault that chose root mode gets something else', async () => {
    const root = await seededVault()
    const base = await getVaultSettings(root)
    await setVaultSettings(root, { ...base, primaryNotesLocation: 'root' })
    await copyFolderIn(root)
    expect(await settleSeededInbox(root)).toBe(true)
    expect(await exists(path.join(root, 'inbox'))).toBe(false)
  })

  it.each([
    ['an edited Welcome', 'Welcome.md', '# Mine now\n'],
    ['a note of the same bytes under another name', 'Copy.md', null]
  ])('never touches %s', async (_label, name, body) => {
    const root = await seededVault()
    const seeded = await readFile(path.join(root, 'inbox', 'Welcome.md'), 'utf8')
    await writeFile(path.join(root, 'inbox', name), body ?? seeded)
    if (name !== 'Welcome.md') await rm(path.join(root, 'inbox', 'Welcome.md'))
    await copyFolderIn(root)
    expect(await settleSeededInbox(root)).toBe(false)
    expect(await readFile(path.join(root, 'inbox', name), 'utf8')).toBe(body ?? seeded)
  })

  it('never touches an untouched Welcome beside another note', async () => {
    const root = await seededVault()
    await writeFile(path.join(root, 'inbox', 'Mine.md'), 'mine')
    await copyFolderIn(root)
    expect(await settleSeededInbox(root)).toBe(false)
    expect(await exists(path.join(root, 'inbox', 'Welcome.md'))).toBe(true)
    expect(await exists(path.join(root, 'inbox', 'Mine.md'))).toBe(true)
  })

  it('does nothing while the layout still reads as inbox mode', async () => {
    const root = await seededVault()
    expect(await settleSeededInbox(root)).toBe(false)
    expect(await exists(path.join(root, 'inbox', 'Welcome.md'))).toBe(true)
  })

  it('does nothing in a vault that states its layout', async () => {
    const root = await seededVault()
    const base = await getVaultSettings(root)
    await setVaultSettings(root, { ...base, primaryNotesLocation: 'inbox' })
    await copyFolderIn(root)
    expect(await settleSeededInbox(root)).toBe(false)
    expect(await exists(path.join(root, 'inbox', 'Welcome.md'))).toBe(true)
    expect(await rootContentHiddenByInboxMode(root)).toBe(true)
  })

  it('leaves a folder the inbox was remapped to', async () => {
    const root = await makeTempDir('zennotes-vault-remapped-')
    await mkdir(path.join(root, '.zennotes'), { recursive: true })
    await writeFile(
      path.join(root, '.zennotes', 'vault.json'),
      JSON.stringify({ systemFolderPaths: { inbox: 'inbox-of-mine' } })
    )
    await mkdir(path.join(root, 'inbox'), { recursive: true })
    await mkdir(path.join(root, 'Projects'), { recursive: true })
    expect(await settleSeededInbox(root)).toBe(false)
    expect(await exists(path.join(root, 'inbox'))).toBe(true)
  })

  it('leaves a capitalized Inbox, which is a folder of the owner', async () => {
    const root = await makeTempDir('zennotes-vault-capital-')
    await mkdir(path.join(root, 'Inbox'), { recursive: true })
    await mkdir(path.join(root, 'Projects'), { recursive: true })
    expect(await settleSeededInbox(root)).toBe(false)
    expect(await exists(path.join(root, 'Inbox'))).toBe(true)
  })

  it('switching a stated vault to root mode takes the seed-only inbox with it', async () => {
    const root = await seededVault()
    const base = await getVaultSettings(root)
    const stated = await setVaultSettings(root, { ...base, primaryNotesLocation: 'inbox' })
    await copyFolderIn(root)
    await setVaultSettings(root, { ...stated, primaryNotesLocation: 'root' })
    expect(await exists(path.join(root, 'inbox'))).toBe(false)
    expect(await rootContentHiddenByInboxMode(root)).toBe(false)
  })

  it('switching to root mode keeps an inbox with an edited Welcome', async () => {
    const root = await seededVault()
    const base = await getVaultSettings(root)
    const stated = await setVaultSettings(root, { ...base, primaryNotesLocation: 'inbox' })
    await writeFile(path.join(root, 'inbox', 'Welcome.md'), '# Mine now\n')
    await setVaultSettings(root, { ...stated, primaryNotesLocation: 'root' })
    expect(await readFile(path.join(root, 'inbox', 'Welcome.md'), 'utf8')).toBe('# Mine now\n')
  })
})

describe('daily-notes task settings round-trip (#288)', () => {
  it('persists the Harper dictionary and ignored suggestions through set/get', async () => {
    const root = await makeTempDir('zennotes-vault-harper-')
    await mkdir(root, { recursive: true })
    const base = await getVaultSettings(root)
    const returned = await setVaultSettings(root, {
      ...base,
      harper: { words: ['zennotes', ' zennotes '], ignoredLints: ['9722060015410969502', 'x'] }
    })
    // The renderer keeps the returned value, so it must carry the field too.
    expect(returned.harper).toEqual({ words: ['zennotes'], ignoredLints: ['9722060015410969502'] })
    const saved = await getVaultSettings(root)
    expect(saved.harper).toEqual({ words: ['zennotes'], ignoredLints: ['9722060015410969502'] })
    await setVaultSettings(root, { ...saved, harper: { words: [], ignoredLints: [] } })
    expect((await getVaultSettings(root)).harper).toBeUndefined()
  })

  it('persists tasksDueOnNoteDate + rolloverUnfinishedTasks through set/get', async () => {
    const root = await makeTempDir('zennotes-vault-dailytasks-')
    await mkdir(root, { recursive: true })
    const base = await getVaultSettings(root)
    // Flip both away from their defaults (true / false). Before the fix the
    // main process dropped these fields on save, so they snapped back.
    await setVaultSettings(root, {
      ...base,
      dailyNotes: { ...base.dailyNotes, tasksDueOnNoteDate: false, rolloverUnfinishedTasks: true }
    })
    const saved = await getVaultSettings(root)
    expect(saved.dailyNotes.tasksDueOnNoteDate).toBe(false)
    expect(saved.dailyNotes.rolloverUnfinishedTasks).toBe(true)
  })

  it('defaults tasksDueOnNoteDate=true, rolloverUnfinishedTasks=false when unset', async () => {
    const root = await makeTempDir('zennotes-vault-dailydefaults-')
    await mkdir(root, { recursive: true })
    const settings = await getVaultSettings(root)
    expect(settings.dailyNotes.tasksDueOnNoteDate).toBe(true)
    expect(settings.dailyNotes.rolloverUnfinishedTasks).toBe(false)
  })
})

describe('vault display name (#692)', () => {
  it('round-trips through set/get, normalized, and leaves vault.json without the key when cleared', async () => {
    const root = await makeTempDir('zennotes-vault-displayname-')
    const base = await getVaultSettings(root)
    expect(base.displayName).toBeUndefined()
    const returned = await setVaultSettings(root, { ...base, displayName: '  Acme   API docs ' })
    expect(returned.displayName).toBe('Acme API docs')
    expect((await getVaultSettings(root)).displayName).toBe('Acme API docs')
    const onDisk = JSON.parse(await readFile(path.join(root, '.zennotes', 'vault.json'), 'utf8'))
    expect(onDisk.displayName).toBe('Acme API docs')

    await setVaultSettings(root, { ...returned, displayName: '   ' })
    expect((await getVaultSettings(root)).displayName).toBeUndefined()
    const cleared = JSON.parse(await readFile(path.join(root, '.zennotes', 'vault.json'), 'utf8'))
    expect('displayName' in cleared).toBe(false)
  })

  it('describeVault names the vault by its display name, else by its folder', async () => {
    const root = await makeTempDir('zennotes-vault-describe-')
    expect(await describeVault(root)).toEqual({ root, name: path.basename(root) })
    const base = await getVaultSettings(root)
    await setVaultSettings(root, { ...base, displayName: 'Acme API docs' })
    expect(await describeVault(root)).toEqual({ root, name: 'Acme API docs' })
    // A folder that is gone still describes itself rather than throwing.
    const missing = path.join(root, 'nope')
    expect(await describeVault(missing)).toEqual({ root: missing, name: 'nope' })
  })

  it('renameLocalVault changes one entry in place and is not a visit', () => {
    const entries = [
      { root: '/vaults/a', name: 'a', lastOpenedAt: 30 },
      { root: '/vaults/docs', name: 'docs', lastOpenedAt: 20 },
      { root: '/vaults/c', name: 'c', lastOpenedAt: 10 }
    ]
    expect(renameLocalVault(entries, '/vaults/docs/', 'Acme API docs')).toEqual([
      { root: '/vaults/a', name: 'a', lastOpenedAt: 30 },
      { root: '/vaults/docs', name: 'Acme API docs', lastOpenedAt: 20 },
      { root: '/vaults/c', name: 'c', lastOpenedAt: 10 }
    ])
    expect(renameLocalVault(entries, '/vaults/unknown', 'x')).toEqual(entries)
  })
})

describe('file-location settings round-trip (#446)', () => {
  it('persists tasksLocation through set/get (drawings/databases already worked)', async () => {
    const root = await makeTempDir('zennotes-vault-tasksloc-')
    await mkdir(root, { recursive: true })
    const base = await getVaultSettings(root)
    // Before the fix the main process sanitizer dropped tasksLocation on save
    // (drawings and databases were kept), so the Tasks-location control snapped
    // back and every new task landed in the inbox regardless of the choice.
    await setVaultSettings(root, {
      ...base,
      tasksLocation: { mode: 'folder', folder: 'Tasks' },
      drawingsLocation: { mode: 'active-note' }
    })
    const saved = await getVaultSettings(root)
    expect(saved.tasksLocation).toEqual({ mode: 'folder', folder: 'Tasks' })
    expect(saved.drawingsLocation).toEqual({ mode: 'active-note' })
  })

  it('defaults tasksLocation to primary when unset', async () => {
    const root = await makeTempDir('zennotes-vault-tasksloc-default-')
    await mkdir(root, { recursive: true })
    const settings = await getVaultSettings(root)
    expect(settings.tasksLocation).toEqual({ mode: 'primary' })
  })

  it('keeps where shares are filed through set/get, Quick Notes when unset', async () => {
    const root = await makeTempDir('zennotes-vault-sharesloc-')
    await mkdir(root, { recursive: true })
    const base = await getVaultSettings(root)
    expect(base.sharesLocation).toEqual({ mode: 'quick' })
    await setVaultSettings(root, { ...base, sharesLocation: { mode: 'folder', folder: '/Clippings/' } })
    expect((await getVaultSettings(root)).sharesLocation).toEqual({ mode: 'folder', folder: 'Clippings' })
  })
})

// #1024: the template folder is a vault setting. It survives a save, it
// follows its folder through a rename, and its notes stay out of text search.
describe('template folder (#1024)', () => {
  async function rootVault(prefix: string): Promise<string> {
    const root = await makeTempDir(prefix)
    await ensureVaultLayout(root)
    const settings = await getVaultSettings(root)
    await setVaultSettings(root, { ...settings, primaryNotesLocation: 'root' })
    return root
  }

  it('keeps the folder through set/get, cleaned, and drops an unusable one', async () => {
    const root = await rootVault('zennotes-template-folder-settings-')
    const base = await getVaultSettings(root)
    expect(base.templates).toBeUndefined()

    const returned = await setVaultSettings(root, { ...base, templates: { folder: ' /Templates/ ' } })
    expect(returned.templates).toEqual({ folder: 'Templates' })
    invalidateVaultSettingsCache(root)
    expect((await getVaultSettings(root)).templates).toEqual({ folder: 'Templates' })
    const onDisk = JSON.parse(await readFile(path.join(root, '.zennotes', 'vault.json'), 'utf8'))
    expect(onDisk.templates).toEqual({ folder: 'Templates' })

    await setVaultSettings(root, { ...base, templates: { folder: '../outside' } })
    invalidateVaultSettingsCache(root)
    expect((await getVaultSettings(root)).templates).toBeUndefined()
  })

  it('follows the folder when it is renamed', async () => {
    const root = await rootVault('zennotes-template-folder-rename-')
    await mkdir(path.join(root, 'Templates'), { recursive: true })
    await writeFile(path.join(root, 'Templates', 'Meeting.md'), '# {{title}}\n', 'utf8')
    const settings = await getVaultSettings(root)
    await setVaultSettings(root, { ...settings, templates: { folder: 'Templates' } })

    await renameFolder(root, 'inbox', 'Templates', 'Blueprints')

    expect((await getVaultSettings(root)).templates).toEqual({ folder: 'Blueprints' })
  })

  it('the one line a day journal follows its folder too, from its first name and back', async () => {
    const root = await rootVault('zennotes-one-line-rename-')
    await mkdir(path.join(root, 'One line a day'), { recursive: true })
    await renameFolder(root, 'inbox', 'One line a day', 'Diary')
    expect((await getVaultSettings(root)).oneLine).toEqual({ folder: 'Diary' })
    await renameFolder(root, 'inbox', 'Diary', 'One line a day')
    expect((await getVaultSettings(root)).oneLine).toBeUndefined()
  })

  it('leaves template notes out of text search, with every backend', async () => {
    const root = await rootVault('zennotes-template-folder-search-')
    await mkdir(path.join(root, 'Templates'), { recursive: true })
    await mkdir(path.join(root, 'Notes'), { recursive: true })
    // A word the seeded Welcome note cannot fuzzy-match.
    await writeFile(path.join(root, 'Templates', 'Meeting.md'), '## zqxagenda item\n', 'utf8')
    await writeFile(path.join(root, 'Notes', 'Sync.md'), '## zqxagenda item\n', 'utf8')
    const settings = await getVaultSettings(root)
    const paths = async (backend: 'builtin' | 'auto'): Promise<string[]> =>
      (await searchVaultText(root, 'zqxagenda', backend)).map((m) => m.path).sort()

    expect(await paths('builtin')).toEqual(['Notes/Sync.md', 'Templates/Meeting.md'])

    await setVaultSettings(root, { ...settings, templates: { folder: 'Templates' } })
    expect(await paths('builtin')).toEqual(['Notes/Sync.md'])
    expect(await paths('auto')).toEqual(['Notes/Sync.md'])
  })
})

describe('remapped system folders (#398)', () => {
  it('saves a remapped inbox without making a folder, and files the first note in it', async () => {
    const root = await makeTempDir('zennotes-vault-remap-mkdir-')
    await mkdir(root, { recursive: true })
    const base = await getVaultSettings(root)
    await setVaultSettings(root, {
      ...base,
      primaryNotesLocation: 'inbox',
      systemFolderPaths: { inbox: '01 - Entry' }
    })
    expect(await fsPromises.readdir(root)).toEqual(['.zennotes'])
    const note = await createNote(root, 'inbox', 'First')
    expect(note.path).toBe('01 - Entry/First.md')
    // The stray literal directory was the whole bug: it existed, classified as
    // the system inbox, and every listing walked the remapped one instead.
    await expect(stat(path.join(root, 'inbox'))).rejects.toThrow()
  })

  it('seeds the welcome note into the remapped inbox', async () => {
    const root = await makeTempDir('zennotes-vault-remap-welcome-')
    await mkdir(path.join(root, '.zennotes'), { recursive: true })
    await writeFile(
      path.join(root, '.zennotes', 'vault.json'),
      JSON.stringify({ primaryNotesLocation: 'inbox', systemFolderPaths: { inbox: '01 - Entry' } })
    )
    await ensureVaultLayout(root)
    expect((await stat(path.join(root, '01 - Entry', 'Welcome.md'))).isFile()).toBe(true)
  })

  it('classifies the remapped directory, and a leftover literal one as a user folder', async () => {
    const settings = {
      primaryNotesLocation: 'inbox',
      systemFolderPaths: { archive: '99 - Archive' }
    } as VaultSettings
    expect(folderForRelativePath('99 - Archive/Old.md', settings)).toBe('archive')
    // `archive/` is not the archive any more; it is an ordinary folder.
    expect(folderForRelativePath('archive/Kept.md', settings)).toBe('inbox')
    expect(folderForRelativePath('quick/Note.md', settings)).toBe('quick')
    expect(folderForRelativePath('assets/pic.png', settings)).toBeNull()
  })

  it('classifies a swap by the resolved names, not the default ones', async () => {
    // normalizeSystemFolderPaths rejects this now, but classification must not
    // depend on that: whatever a folder resolves to is what it is.
    const swapped = {
      primaryNotesLocation: 'inbox',
      systemFolderPaths: { inbox: 'archive', archive: 'inbox' }
    } as VaultSettings
    expect(folderForRelativePath('archive/A.md', swapped)).toBe('inbox')
    expect(folderForRelativePath('inbox/B.md', swapped)).toBe('archive')
  })
})

// getVaultSettings is awaited by folderOf() on every note read and write, and
// its fallback is a whole-root readdir. A vault.json that states its
// primaryNotesLocation answers the question by itself, so a cache hit (and
// even a cold read of such a file) must not list the root at all.
describe('vault settings readdir cost', () => {
  it('performs no readdir on a cache hit', async () => {
    const root = await makeTempDir('zennotes-vault-settings-readdir-')
    await mkdir(root, { recursive: true })
    const base = await getVaultSettings(root)
    await setVaultSettings(root, { ...base, primaryNotesLocation: 'inbox' })
    await getVaultSettings(root) // prime the cache

    const spy = vi.spyOn(fsPromises, 'readdir')
    try {
      await getVaultSettings(root)
      await getVaultSettings(root)
      expect(spy).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })

  it('performs no readdir on a cold read of a vault.json that states its mode', async () => {
    const root = await makeTempDir('zennotes-vault-settings-cold-')
    await mkdir(path.join(root, '.zennotes'), { recursive: true })
    await writeFile(
      path.join(root, '.zennotes', 'vault.json'),
      JSON.stringify({ primaryNotesLocation: 'root' })
    )
    invalidateVaultSettingsCache(root)

    const spy = vi.spyOn(fsPromises, 'readdir')
    try {
      expect((await getVaultSettings(root)).primaryNotesLocation).toBe('root')
      expect(spy).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })

  it('still infers when vault.json leaves the mode unstated', async () => {
    const root = await makeTempDir('zennotes-vault-settings-infer-')
    await mkdir(path.join(root, '.zennotes'), { recursive: true })
    await mkdir(path.join(root, 'concepts'), { recursive: true })
    await writeFile(path.join(root, '.zennotes', 'vault.json'), JSON.stringify({}))
    invalidateVaultSettingsCache(root)
    expect((await getVaultSettings(root)).primaryNotesLocation).toBe('root')
  })
})

describe('vaultChangeAffectsSettings', () => {
  it('is true for vault.json and for root-level entries the inference reads', () => {
    expect(
      vaultChangeAffectsSettings({
        kind: 'change',
        path: '.zennotes/vault.json',
        folder: 'inbox',
        scope: 'vault-settings'
      })
    ).toBe(true)
    expect(vaultChangeAffectsSettings({ kind: 'add', path: 'Notes.md', folder: 'inbox' })).toBe(
      true
    )
    expect(
      vaultChangeAffectsSettings({ kind: 'add', path: 'concepts', folder: 'inbox', scope: 'folder' })
    ).toBe(true)
  })

  it('is false for the nested writes a save burst is made of', () => {
    expect(
      vaultChangeAffectsSettings({ kind: 'change', path: 'inbox/Deep/Note.md', folder: 'inbox' })
    ).toBe(false)
    expect(
      vaultChangeAffectsSettings({
        kind: 'change',
        path: 'inbox/Books.base/data.csv',
        folder: 'inbox',
        scope: 'database'
      })
    ).toBe(false)
    expect(
      vaultChangeAffectsSettings({
        kind: 'change',
        path: 'inbox/Note.md',
        folder: 'inbox',
        scope: 'comments'
      })
    ).toBe(false)
  })
})

describe('absolutePath', () => {
  it('rejects sibling-prefix escapes outside the vault root', async () => {
    const parent = await makeTempDir('zennotes-vault-parent-')
    const root = path.join(parent, 'vault')
    const sibling = path.join(parent, 'vault-evil')
    await mkdir(root, { recursive: true })
    await mkdir(sibling, { recursive: true })

    expect(() => absolutePath(root, '../vault-evil/secret.md')).toThrow(/Path escapes vault/)
  })

  it('allows paths that stay inside the vault root', async () => {
    const parent = await makeTempDir('zennotes-vault-allowed-')
    const root = path.join(parent, 'vault')
    await mkdir(path.join(root, 'inbox'), { recursive: true })

    expect(absolutePath(root, 'inbox/note.md')).toBe(path.join(root, 'inbox', 'note.md'))
  })
})

describe('rememberLocalVault', () => {
  it('moves an opened vault to the top and deduplicates by root', () => {
    const firstRoot = path.resolve('/tmp/zennotes-first')
    const secondRoot = path.resolve('/tmp/zennotes-second')

    const remembered = rememberLocalVault(
      [
        { root: firstRoot, name: 'First', lastOpenedAt: 10 },
        { root: secondRoot, name: 'Second', lastOpenedAt: 20 }
      ],
      { root: firstRoot, name: 'First renamed' },
      30
    )

    expect(remembered).toEqual([
      { root: firstRoot, name: 'First renamed', lastOpenedAt: 30 },
      { root: secondRoot, name: 'Second', lastOpenedAt: 20 }
    ])
  })

  it('forgets a closed vault by normalized root', () => {
    const firstRoot = path.resolve('/tmp/zennotes-first')
    const secondRoot = path.resolve('/tmp/zennotes-second')

    expect(
      forgetLocalVault(
        [
          { root: firstRoot, name: 'First', lastOpenedAt: 10 },
          { root: secondRoot, name: 'Second', lastOpenedAt: 20 }
        ],
        path.join(firstRoot, '.')
      )
    ).toEqual([{ root: secondRoot, name: 'Second', lastOpenedAt: 20 }])
  })
})

describe('appendToNote', () => {
  it('appends to the end with a separating blank line when target lacks trailing newline', async () => {
    const root = await makeTempDir('zennotes-append-end-')
    await ensureVaultLayout(root)
    const rel = 'inbox/quick.md'
    await writeFile(path.join(root, rel), '# Quick\n\nfirst line', 'utf8')

    await appendToNote(root, rel, 'second thought', 'end')

    const next = await readFile(path.join(root, rel), 'utf8')
    expect(next).toBe('# Quick\n\nfirst line\n\nsecond thought\n')
  })

  it('prepends to the start with a separating blank line', async () => {
    const root = await makeTempDir('zennotes-append-start-')
    await ensureVaultLayout(root)
    const rel = 'inbox/quick.md'
    await writeFile(path.join(root, rel), '# Quick\n\noriginal\n', 'utf8')

    await appendToNote(root, rel, 'breaking news', 'start')

    const next = await readFile(path.join(root, rel), 'utf8')
    expect(next).toBe('breaking news\n\n# Quick\n\noriginal\n')
  })

  it('is a no-op when the addition is whitespace-only', async () => {
    const root = await makeTempDir('zennotes-append-empty-')
    await ensureVaultLayout(root)
    const rel = 'inbox/quick.md'
    const original = '# Quick\n\nbody\n'
    await writeFile(path.join(root, rel), original, 'utf8')

    await appendToNote(root, rel, '   \n  ', 'end')

    const next = await readFile(path.join(root, rel), 'utf8')
    expect(next).toBe(original)
  })
})

describe('importPastedImage', () => {
  it('writes clipboard image bytes into assets/ and returns a wiki embed', async () => {
    const root = await makeTempDir('zennotes-paste-image-')
    await ensureVaultLayout(root)

    const imported = await importPastedImage(
      root,
      {
        data: Uint8Array.from([137, 80, 78, 71]).buffer,
        mimeType: 'image/png',
        suggestedName: 'Screenshot 2026-05-13.png'
      },
      new Date(2026, 4, 13, 15, 4, 5)
    )

    expect(imported).toEqual({
      name: 'Screenshot 2026-05-13.png',
      path: 'assets/Screenshot 2026-05-13.png',
      markdown: '![[assets/Screenshot 2026-05-13.png]]',
      kind: 'image'
    })
    await expect(readFile(path.join(root, 'assets/Screenshot 2026-05-13.png'))).resolves.toEqual(
      Buffer.from([137, 80, 78, 71])
    )
  })

  it('generates a unique filename in assets/ when the clipboard has no useful name', async () => {
    const root = await makeTempDir('zennotes-paste-image-name-')
    await ensureVaultLayout(root)
    await mkdir(path.join(root, 'assets'), { recursive: true })
    await writeFile(path.join(root, 'assets/Pasted Image 2026-05-13 150405.webp'), 'existing', 'utf8')

    const imported = await importPastedImage(
      root,
      {
        data: Uint8Array.from([1, 2, 3]).buffer,
        mimeType: 'image/webp'
      },
      new Date(2026, 4, 13, 15, 4, 5)
    )

    expect(imported.name).toBe('Pasted Image 2026-05-13 150405 2.webp')
    expect(imported.path).toBe('assets/Pasted Image 2026-05-13 150405 2.webp')
    expect(imported.markdown).toBe('![[assets/Pasted Image 2026-05-13 150405 2.webp]]')
    await expect(readFile(path.join(root, imported.path))).resolves.toEqual(Buffer.from([1, 2, 3]))
  })
})

describe('importFiles', () => {
  it('copies dropped files into assets/ (not the vault root) for a root-mode note', async () => {
    const root = await makeTempDir('zennotes-import-files-')
    await ensureVaultLayout(root)
    // Source file living outside the vault, as an OS drag would provide.
    const srcDir = await makeTempDir('zennotes-import-src-')
    const src = path.join(srcDir, 'Diagram.png')
    await writeFile(src, Buffer.from([137, 80, 78, 71]))

    const imported = await importFiles(root, 'Note.md', [src])

    expect(imported).toHaveLength(1)
    expect(imported[0]?.path).toBe('assets/Diagram.png')
    expect(imported[0]?.kind).toBe('image')
    expect(imported[0]?.markdown).toContain('assets/Diagram.png')
    await expect(readFile(path.join(root, 'assets/Diagram.png'))).resolves.toEqual(
      Buffer.from([137, 80, 78, 71])
    )
    // Must NOT be dumped in the vault root (the #377 regression).
    await expect(readFile(path.join(root, 'Diagram.png'))).rejects.toThrow()
  })

  it('stores in assets/ for an inbox-mode note too, linked by vault-relative wikilink', async () => {
    const root = await makeTempDir('zennotes-import-files-inbox-')
    await ensureVaultLayout(root)
    const srcDir = await makeTempDir('zennotes-import-src-inbox-')
    const src = path.join(srcDir, 'Photo.png')
    await writeFile(src, Buffer.from([1, 2, 3]))

    const imported = await importFiles(root, 'inbox/Note.md', [src])

    expect(imported[0]?.path).toBe('assets/Photo.png')
    // A dropped image embeds by vault-relative wikilink, the same form paste
    // and the mobile apps write, so the link survives the note being moved.
    expect(imported[0]?.markdown).toBe('![[assets/Photo.png]]')
    await expect(readFile(path.join(root, 'assets/Photo.png'))).resolves.toEqual(
      Buffer.from([1, 2, 3])
    )
  })

  it('embeds dropped media so the note shows a player, and links other files', async () => {
    const root = await makeTempDir('zennotes-import-files-media-')
    await ensureVaultLayout(root)
    const srcDir = await makeTempDir('zennotes-import-src-media-')
    const sources = ['Clip.mov', 'Talk.mp3', 'Year end.pdf', 'Archive.zip'].map((name) =>
      path.join(srcDir, name)
    )
    for (const src of sources) await writeFile(src, Buffer.from([1, 2, 3]))

    const imported = await importFiles(root, 'Note.md', sources)

    expect(imported.map((asset) => [asset.kind, asset.markdown])).toEqual([
      ['video', '![[assets/Clip.mov]]'],
      ['audio', '![[assets/Talk.mp3]]'],
      ['pdf', '![[assets/Year end.pdf]]'],
      ['file', '[Archive.zip](<assets/Archive.zip>)']
    ])
  })

  it('scrubs dropped image names that would break or retarget the wikilink', async () => {
    const root = await makeTempDir('zennotes-import-files-wikilink-name-')
    await ensureVaultLayout(root)
    const srcDir = await makeTempDir('zennotes-import-src-wikilink-name-')
    const src = path.join(srcDir, 'Photo%5D [v2] #3.png')
    await writeFile(src, Buffer.from([1, 2, 3]))

    const imported = await importFiles(root, 'Note.md', [src])

    expect(imported[0]?.path).toBe('assets/Photo-5D -v2- -3.png')
    expect(imported[0]?.markdown).toBe('![[assets/Photo-5D -v2- -3.png]]')
    await expect(readFile(path.join(root, 'assets/Photo-5D -v2- -3.png'))).resolves.toEqual(
      Buffer.from([1, 2, 3])
    )
  })

  it('uniquifies names against existing files already in assets/', async () => {
    const root = await makeTempDir('zennotes-import-files-unique-')
    await ensureVaultLayout(root)
    await mkdir(path.join(root, 'assets'), { recursive: true })
    await writeFile(path.join(root, 'assets/Photo.png'), 'existing', 'utf8')
    const srcDir = await makeTempDir('zennotes-import-src-unique-')
    const src = path.join(srcDir, 'Photo.png')
    await writeFile(src, Buffer.from([9, 9, 9]))

    const imported = await importFiles(root, 'Note.md', [src])

    expect(imported[0]?.path).toBe('assets/Photo 2.png')
    await expect(readFile(path.join(root, 'assets/Photo.png'), 'utf8')).resolves.toBe('existing')
  })
})

describe('atomic save scratch files', () => {
  it('never presents an in-flight note save as an asset', async () => {
    const root = await makeTempDir('zennotes-atomic-assets-')
    await ensureVaultLayout(root)
    const scratchName = 'Daily.md.3252272.1787800172047252.tmp'
    await writeFile(path.join(root, 'inbox', scratchName), 'in-flight save', 'utf8')
    await writeFile(path.join(root, 'inbox', 'report.2024.01.tmp'), 'user file', 'utf8')

    const assets = await listAssets(root)

    expect(assets.map((asset) => asset.name)).not.toContain(scratchName)
    expect(assets.map((asset) => asset.name)).toContain('report.2024.01.tmp')
  })

  it('does not migrate an in-flight root note save into assets', async () => {
    const root = await makeTempDir('zennotes-atomic-migration-')
    const scratchName = 'Daily.md.3252272.1787800172047252.tmp'
    await writeFile(path.join(root, 'Existing.md'), '# Existing\n', 'utf8')
    await writeFile(path.join(root, scratchName), 'in-flight save', 'utf8')
    await mkdir(path.join(root, '_assets'))
    await writeFile(path.join(root, '_assets', scratchName), 'in-flight save', 'utf8')
    await writeFile(path.join(root, '_assets', 'diagram.png'), 'real asset', 'utf8')

    const result = await migrateLegacyAttachments(root)

    expect(result.moved).toEqual(['assets/diagram.png'])
    await expect(readFile(path.join(root, scratchName), 'utf8')).resolves.toBe('in-flight save')
    await expect(readFile(path.join(root, 'assets', scratchName), 'utf8')).rejects.toMatchObject({
      code: 'ENOENT'
    })
  })
})

describe('deleteAsset', () => {
  it('renames, moves, and duplicates non-markdown assets', async () => {
    const root = await makeTempDir('zennotes-asset-actions-')
    await ensureVaultLayout(root)
    await writeFile(path.join(root, 'Image.png'), 'image-bytes', 'utf8')

    const renamed = await renameAsset(root, 'Image.png', 'Renamed.png')
    expect(renamed.path).toBe('Renamed.png')
    await expect(readFile(path.join(root, 'Renamed.png'), 'utf8')).resolves.toBe('image-bytes')

    const moved = await moveAsset(root, renamed.path, 'media/screenshots')
    expect(moved.path).toBe('media/screenshots/Renamed.png')
    await expect(readFile(path.join(root, moved.path), 'utf8')).resolves.toBe('image-bytes')

    const duplicated = await duplicateAsset(root, moved.path)
    expect(duplicated.path).toBe('media/screenshots/Renamed copy.png')
    await expect(readFile(path.join(root, duplicated.path), 'utf8')).resolves.toBe('image-bytes')
  })

  it('refuses a rename onto another asset whose Windows file id rounds to the same number', async () => {
    const root = await makeTempDir('zennotes-asset-rename-taken-')
    await ensureVaultLayout(root)
    await writeFile(path.join(root, 'One.png'), 'first', 'utf8')
    await writeFile(path.join(root, 'Two.png'), 'second', 'utf8')
    const ids = useWindowsFileIds({ 'One.png': NEIGHBOUR_FILE_IDS[0], 'Two.png': NEIGHBOUR_FILE_IDS[1] })
    try {
      await expect(renameAsset(root, 'One.png', 'Two.png')).rejects.toThrow(
        'An asset named "Two.png" already exists in this folder.'
      )
    } finally {
      ids.mockRestore()
    }
    await expect(readFile(path.join(root, 'One.png'), 'utf8')).resolves.toBe('first')
    await expect(readFile(path.join(root, 'Two.png'), 'utf8')).resolves.toBe('second')
  })

  it('leaves a wikilink that names a note when a file with that name moves', async () => {
    const root = await makeTempDir('zennotes-asset-names-a-note-')
    await ensureVaultLayout(root)
    await mkdir(path.join(root, 'Docs'), { recursive: true })
    await writeFile(path.join(root, 'Docs', 'Plan'), 'data')
    await writeFile(path.join(root, 'inbox', 'Plan.md'), '# Plan\n')
    await writeFile(path.join(root, 'inbox', 'N.md'), 'See [[Plan]] and ![[pic.png]].\n')
    await renameAsset(root, 'Docs/Plan', 'Other')
    await expect(readFile(path.join(root, 'inbox', 'N.md'), 'utf8')).resolves.toBe(
      'See [[Plan]] and ![[pic.png]].\n'
    )
  })

  it('rewrites every reference to a renamed asset, in the shapes people write them (#785)', async () => {
    const root = await makeTempDir('zennotes-asset-rename-links-')
    await ensureVaultLayout(root)
    await mkdir(path.join(root, 'assets'), { recursive: true })
    await writeFile(path.join(root, 'assets', 'shot.png'), 'png', 'utf8')
    await writeFile(path.join(root, 'assets', 'other.png'), 'png', 'utf8')
    const embeds = [
      '# Embeds',
      '',
      '![[assets/shot.png]]',
      '![[assets/shot.png|300]]',
      '![alt](assets/shot.png "Shot")',
      '[[assets/shot.png|open it]]',
      '[page two](/assets/shot.png#page=2)',
      '`![[assets/shot.png]]` stays literal',
      '![[assets/other.png]]',
      ''
    ]
    await writeFile(path.join(root, 'inbox', 'Embeds.md'), embeds.join('\n'), 'utf8')
    // Bare basenames resolve while unique in the vault; a plain file link is
    // neither an embed nor a note wikilink, so it rides on `hasAttachments`.
    await writeFile(
      path.join(root, 'inbox', 'Bare.md'),
      'See ![[shot.png]] and [the file](shot.png).\n',
      'utf8'
    )
    await writeFile(path.join(root, 'inbox', 'Unrelated.md'), 'Nothing here, just [[Embeds]].\n', 'utf8')
    const untouchedBefore = await stat(path.join(root, 'inbox', 'Unrelated.md'))

    const renamed = await renameAsset(root, 'assets/shot.png', 'screenshot.png')
    expect(renamed.path).toBe('assets/screenshot.png')

    await expect(readFile(path.join(root, 'inbox', 'Embeds.md'), 'utf8')).resolves.toBe(
      embeds
        .join('\n')
        .replace(/assets\/shot\.png/g, 'assets/screenshot.png')
        .replace('`![[assets/screenshot.png]]`', '`![[assets/shot.png]]`')
    )
    await expect(readFile(path.join(root, 'inbox', 'Bare.md'), 'utf8')).resolves.toBe(
      'See ![[screenshot.png]] and [the file](screenshot.png).\n'
    )
    const untouchedAfter = await stat(path.join(root, 'inbox', 'Unrelated.md'))
    expect(untouchedAfter.mtimeMs).toBe(untouchedBefore.mtimeMs)
  })

  it('re-targets references when an asset moves to another folder, in the author\'s style (#785)', async () => {
    const root = await makeTempDir('zennotes-asset-move-links-')
    await ensureVaultLayout(root)
    await mkdir(path.join(root, 'assets'), { recursive: true })
    await mkdir(path.join(root, 'inbox', 'Daily'), { recursive: true })
    await writeFile(path.join(root, 'assets', 'shot.png'), 'png', 'utf8')
    await writeFile(
      path.join(root, 'inbox', 'Rooted.md'),
      '# Rooted\n\n![[assets/shot.png|300]]\n[page](/assets/shot.png#page=2)\n',
      'utf8'
    )
    await writeFile(
      path.join(root, 'inbox', 'Daily', '2026-09-15.md'),
      '# Daily\n\n![shot](../../assets/shot.png "Shot")\n',
      'utf8'
    )
    // A bare name keeps resolving by basename after the move, so it is left as written.
    await writeFile(path.join(root, 'inbox', 'Bare.md'), 'See ![[shot.png]] and [the file](shot.png).\n', 'utf8')
    const bareBefore = await stat(path.join(root, 'inbox', 'Bare.md'))

    const moved = await moveAsset(root, 'assets/shot.png', 'media/screenshots')
    expect(moved.path).toBe('media/screenshots/shot.png')

    await expect(readFile(path.join(root, 'inbox', 'Rooted.md'), 'utf8')).resolves.toBe(
      '# Rooted\n\n![[media/screenshots/shot.png|300]]\n[page](/media/screenshots/shot.png#page=2)\n'
    )
    await expect(readFile(path.join(root, 'inbox', 'Daily', '2026-09-15.md'), 'utf8')).resolves.toBe(
      '# Daily\n\n![shot](../../media/screenshots/shot.png "Shot")\n'
    )
    const bareAfter = await stat(path.join(root, 'inbox', 'Bare.md'))
    expect(bareAfter.mtimeMs).toBe(bareBefore.mtimeMs)
  })

  it('removes a non-markdown asset inside the vault and can restore it', async () => {
    const root = await makeTempDir('zennotes-delete-asset-')
    await ensureVaultLayout(root)
    const rel = 'Screenshot.png'
    await writeFile(path.join(root, rel), 'image-bytes', 'utf8')

    const deleted = await deleteAsset(root, rel)

    expect(deleted).toMatchObject({ path: rel, name: 'Screenshot.png' })
    await expect(readFile(path.join(root, rel), 'utf8')).rejects.toMatchObject({
      code: 'ENOENT'
    })

    const restored = await restoreDeletedAsset(root, deleted)

    expect(restored.path).toBe(rel)
    await expect(readFile(path.join(root, rel), 'utf8')).resolves.toBe('image-bytes')
  })

  it('lists deleted assets so they are restorable without the in-session undo (#330)', async () => {
    const root = await makeTempDir('zennotes-list-deleted-assets-')
    await ensureVaultLayout(root)
    await writeFile(path.join(root, 'One.png'), 'one-bytes', 'utf8')
    await writeFile(path.join(root, 'Two.pdf'), 'two-bytes', 'utf8')

    await deleteAsset(root, 'One.png')
    await deleteAsset(root, 'Two.pdf')

    const listed = await listDeletedAssets(root)
    expect(listed).toHaveLength(2)
    expect(listed.map((d) => d.name).sort()).toEqual(['One.png', 'Two.pdf'])
    for (const d of listed) {
      expect(typeof d.undoToken).toBe('string')
      expect(typeof d.deletedAt).toBe('string')
    }

    // Restore straight from the listed record — no in-memory undo entry needed.
    const entry = listed.find((d) => d.name === 'One.png')
    expect(entry).toBeTruthy()
    const restored = await restoreDeletedAsset(root, entry!)
    expect(restored.path).toBe('One.png')
    await expect(readFile(path.join(root, 'One.png'), 'utf8')).resolves.toBe('one-bytes')
    expect(await listDeletedAssets(root)).toHaveLength(1)
  })

  it('purges a single deleted asset and empties them all (#330)', async () => {
    const root = await makeTempDir('zennotes-purge-deleted-assets-')
    await ensureVaultLayout(root)
    await writeFile(path.join(root, 'A.png'), 'a', 'utf8')
    await writeFile(path.join(root, 'B.png'), 'b', 'utf8')
    const a = await deleteAsset(root, 'A.png')
    await deleteAsset(root, 'B.png')

    await purgeDeletedAsset(root, a.undoToken)
    expect((await listDeletedAssets(root)).map((d) => d.name)).toEqual(['B.png'])

    await emptyDeletedAssets(root)
    expect(await listDeletedAssets(root)).toHaveLength(0)
  })

  it('does not delete markdown notes through the asset path', async () => {
    const root = await makeTempDir('zennotes-delete-note-as-asset-')
    await ensureVaultLayout(root)
    const rel = 'inbox/Keep.md'
    await writeFile(path.join(root, rel), '# Keep\n', 'utf8')

    await expect(deleteAsset(root, rel)).rejects.toThrow(/note actions/i)
    await expect(readFile(path.join(root, rel), 'utf8')).resolves.toBe('# Keep\n')
  })
})

describe('renameFolder', () => {
  it('can promote a nested inbox folder to the vault root in root mode', async () => {
    const root = await makeTempDir('zennotes-rename-root-mode-')
    await ensureVaultLayout(root)
    const settings = await getVaultSettings(root)
    await setVaultSettings(root, { ...settings, primaryNotesLocation: 'root' })
    await mkdir(path.join(root, 'inbox', 'demo'), { recursive: true })
    await writeFile(path.join(root, 'inbox', 'demo', 'Start.md'), '# Start\n', 'utf8')

    const next = await renameFolder(root, 'inbox', 'inbox/demo', 'demo')

    expect(next).toBe('demo')
    await expect(readFile(path.join(root, 'demo', 'Start.md'), 'utf8')).resolves.toBe(
      '# Start\n'
    )
    const folders = await listFolders(root)
    expect(folders.some((folder) => folder.folder === 'inbox' && folder.subpath === 'demo')).toBe(
      true
    )
  })
})

describe('searchVaultTextCapabilities', () => {
  it('treats invalid custom executable paths as unavailable', async () => {
    const root = await makeTempDir('zennotes-search-tools-')
    const fake = path.join(root, 'evil-tool')
    await writeFile(fake, 'not a real search binary', 'utf8')

    const capabilities = await searchVaultTextCapabilities(
      { ripgrepPath: fake, fzfPath: fake },
      true
    )

    expect(capabilities.ripgrep).toBe(false)
    expect(capabilities.fzf).toBe(false)
  })
})

describe('searchVaultText', () => {
  it('invalidates cached candidates when a note is written', async () => {
    const root = await makeTempDir('zennotes-search-cache-')
    await ensureVaultLayout(root)
    const rel = 'inbox/cache.md'
    await writeFile(path.join(root, rel), 'alpha only\n', 'utf8')

    expect((await searchVaultText(root, 'alpha', 'builtin')).map((m) => m.path)).toContain(rel)

    await writeNote(root, rel, 'beta only\n')

    expect((await searchVaultText(root, 'alpha', 'builtin')).map((m) => m.path)).not.toContain(
      rel
    )
    expect((await searchVaultText(root, 'beta', 'builtin')).map((m) => m.path)).toContain(rel)
  })

  it('shares overlapping sibling listings only within a directory and retries after failures', async () => {
    const root = await makeTempDir('zennotes-read-order-')
    await ensureVaultLayout(root)
    const dir = path.join(root, 'inbox')
    await writeFile(path.join(dir, 'a.md'), 'first')
    await writeFile(path.join(dir, 'b.md'), 'second')
    await mkdir(path.join(root, 'archive'))
    await writeFile(path.join(root, 'archive/c.md'), 'third')
    await listNotes(root)
    const listing = await fsPromises.readdir(dir, { withFileTypes: true })
    const spy = vi.spyOn(fsPromises, 'readdir')
    // A read joins by finding the listing in flight. Nothing outside vault.ts
    // shows that, and on a busy machine the second read gets there last.
    const mapGet = Map.prototype.get
    let joined = 0
    Map.prototype.get = function (key: unknown) {
      const value: unknown = mapGet.call(this, key)
      if (key === dir && value instanceof Promise) joined++
      return value
    }
    try {
      let release!: () => void
      const gate = new Promise<void>((resolve) => { release = resolve })
      spy.mockImplementationOnce(async () => {
        await gate
        return listing as unknown as Awaited<ReturnType<typeof fsPromises.readdir>>
      })
      const first = readNote(root, 'inbox/a.md')
      await vi.waitFor(() => expect(spy).toHaveBeenCalledOnce())
      const second = readNote(root, 'inbox/b.md')
      const other = await readNote(root, 'archive/c.md')
      await vi.waitFor(() => expect(joined).toBe(1))
      release()
      const pair = await Promise.all([first, second])
      expect(other.siblingOrder).toBe(0)
      expect(pair.map((note) => note.siblingOrder)).toEqual(['a.md', 'b.md'].map((name) =>
        listing.findIndex((entry) => entry.name === name)))
      expect(spy.mock.calls.filter(([file]) => file === dir)).toHaveLength(1)
      spy.mockRejectedValueOnce(new Error('listing failed'))
      expect((await readNote(root, 'inbox/a.md')).siblingOrder).toBe(Number.MAX_SAFE_INTEGER)
      await fsPromises.rename(path.join(dir, 'a.md'), path.join(dir, 'z.md'))
      const fresh = await fsPromises.readdir(dir)
      expect((await readNote(root, 'inbox/z.md')).siblingOrder).toBe(fresh.indexOf('z.md'))
    } finally {
      Map.prototype.get = mapGet
      spy.mockRestore()
    }
  })

  it('filters paths, tags and exact phrases before limiting text matches', async () => {
    const root = await makeTempDir('zennotes-filtered-search-')
    await ensureVaultLayout(root)
    const body = '#trip\ntrain then station\nTrain station on the left\n'
    await writeFile(path.join(root, 'inbox/Weekend plans.md'), body)
    await writeFile(path.join(root, 'inbox/Weekend off.md'), 'train station\n')
    await writeFile(path.join(root, 'inbox/Other.md'), body)
    const hits = await searchVaultText(root, 'tag:#trip path:"weekend" "train station"', 'builtin', {}, 1)
    expect(hits).toMatchObject([{ path: 'inbox/Weekend plans.md', offset: body.indexOf('Train'), lineNumber: 3 }])
    expect(await searchVaultText(root, 'tag:missing "train station"', 'builtin')).toEqual([])
  })

  it('matches note body text when auto resolves to fzf', async () => {
    const root = await makeTempDir('zennotes-search-fzf-')
    await ensureVaultLayout(root)
    const rel = 'inbox/fzf.md'
    await writeFile(path.join(root, rel), 'first line\nneedle unique body\n', 'utf8')

    const fzfPath = path.join(root, 'fzf')
    await writeFile(
      fzfPath,
      [
        '#!/usr/bin/env node',
        "const args = process.argv.slice(2);",
        "if (args.includes('--version')) { console.log('fake fzf'); process.exit(0); }",
        "const filter = args[args.indexOf('--filter') + 1] ?? '';",
        "const delimiterArg = args.find((arg) => arg.startsWith('--delimiter='));",
        "const delimiter = delimiterArg ? delimiterArg.slice('--delimiter='.length) : null;",
        "const nthArg = args.find((arg) => arg.startsWith('--nth='));",
        "const fields = (nthArg ? nthArg.slice('--nth='.length) : '').split(',').map((part) => Number(part)).filter(Boolean);",
        "let input = '';",
        "process.stdin.setEncoding('utf8');",
        "process.stdin.on('data', (chunk) => { input += chunk; });",
        "process.stdin.on('end', () => {",
        "  const rows = input.split(/\\r?\\n/).filter(Boolean);",
        "  const matches = rows.filter((row) => {",
        "    const parts = delimiter === '\\t' ? row.split('\\t') : row.trim().split(/\\s+/);",
        "    const haystack = (fields.length > 0 ? fields.map((field) => parts[field - 1] ?? '').join(' ') : row).toLowerCase();",
        "    return haystack.includes(filter.toLowerCase());",
        "  });",
        "  process.stdout.write(matches.join('\\n'));",
        "  if (matches.length > 0) process.stdout.write('\\n');",
        "});",
        ''
      ].join('\n'),
      'utf8'
    )
    await chmod(fzfPath, 0o755)

    const matches = await searchVaultText(root, 'needle', 'auto', {
      fzfPath,
      ripgrepPath: path.join(root, 'rg')
    })

    expect(matches[0]).toMatchObject({
      path: rel,
      lineNumber: 2,
      offset: 'first line\n'.length
    })
  })

  it('normalizes root-mode ripgrep candidates before fzf search', async () => {
    const root = await makeTempDir('zennotes-search-rg-root-')
    await ensureVaultLayout(root)
    const settings = await getVaultSettings(root)
    await setVaultSettings(root, { ...settings, primaryNotesLocation: 'root' })

    await mkdir(path.join(root, 'demo'), { recursive: true })
    await mkdir(path.join(root, 'quick'), { recursive: true })
    await mkdir(path.join(root, 'trash'), { recursive: true })
    await writeFile(path.join(root, 'demo/root.md'), '# Root\n\nneedle in root mode\n', 'utf8')
    await writeFile(path.join(root, 'quick/quick.md'), '# Quick\n\nneedle in quick\n', 'utf8')
    await writeFile(path.join(root, 'trash/trash.md'), '# Trash\n\nneedle should stay hidden\n', 'utf8')

    const ripgrepPath = path.join(root, 'rg')
    await writeFile(
      ripgrepPath,
      [
        '#!/usr/bin/env node',
        "const args = process.argv.slice(2);",
        "if (args.includes('--version')) { console.log('fake rg'); process.exit(0); }",
        'const events = [',
        "  { type: 'match', data: { path: { text: './demo/root.md' }, lines: { text: 'needle in root mode\\n' }, line_number: 3 } },",
        "  { type: 'match', data: { path: { text: './quick/quick.md' }, lines: { text: 'needle in quick\\n' }, line_number: 3 } },",
        "  { type: 'match', data: { path: { text: './trash/trash.md' }, lines: { text: 'needle should stay hidden\\n' }, line_number: 3 } }",
        '];',
        "process.stdout.write(events.map((event) => JSON.stringify(event)).join('\\n') + '\\n');",
        ''
      ].join('\n'),
      'utf8'
    )
    await chmod(ripgrepPath, 0o755)

    const fzfPath = path.join(root, 'fzf')
    await writeFile(
      fzfPath,
      [
        '#!/usr/bin/env node',
        "const args = process.argv.slice(2);",
        "if (args.includes('--version')) { console.log('fake fzf'); process.exit(0); }",
        'process.stdin.pipe(process.stdout);',
        ''
      ].join('\n'),
      'utf8'
    )
    await chmod(fzfPath, 0o755)

    const matches = await searchVaultText(root, 'needle', 'auto', { ripgrepPath, fzfPath })

    expect(matches.map((match) => ({ path: match.path, folder: match.folder }))).toEqual(
      expect.arrayContaining([
        { path: 'demo/root.md', folder: 'inbox' },
        { path: 'quick/quick.md', folder: 'quick' }
      ])
    )
  })

  it('falls back to built-in ranking when fzf emits no rows', async () => {
    const root = await makeTempDir('zennotes-search-fzf-empty-')
    await ensureVaultLayout(root)
    const rel = 'inbox/fallback.md'
    await writeFile(path.join(root, rel), 'first line\nneedle still exists\n', 'utf8')

    const fzfPath = path.join(root, 'fzf')
    await writeFile(
      fzfPath,
      [
        '#!/usr/bin/env node',
        "const args = process.argv.slice(2);",
        "if (args.includes('--version')) { console.log('fake fzf'); process.exit(0); }",
        'process.stdin.resume();',
        ''
      ].join('\n'),
      'utf8'
    )
    await chmod(fzfPath, 0o755)

    const matches = await searchVaultText(root, 'needle', 'auto', {
      fzfPath,
      ripgrepPath: path.join(root, 'rg')
    })

    expect(matches[0]).toMatchObject({
      path: rel,
      lineNumber: 2,
      offset: 'first line\n'.length
    })
  })
})

describe('listNotes metadata parsing', () => {
  it('does not index #tags inside a fenced code block nested under a list item (#293)', async () => {
    const root = await makeTempDir('zennotes-meta-fence-')
    await ensureVaultLayout(root)
    const rel = 'inbox/code.md'
    await writeFile(
      path.join(root, rel),
      '# Notes\n\n- a list item with a code block:\n\n  ```c\n  #include <stdio.h>\n  ```\n\n#realtag\n',
      'utf8'
    )

    const notes = await listNotes(root)
    const note = notes.find((n) => n.path === rel)
    // `#include` lives inside the indented fence → not a tag; `#realtag` is.
    expect(note?.tags).toEqual(['realtag'])
  })

  it('does not index #tags or [[links]] inside a fence in a CRLF note', async () => {
    const root = await makeTempDir('zennotes-meta-fence-crlf-')
    await ensureVaultLayout(root)
    const rel = 'inbox/windows.md'
    await writeFile(
      path.join(root, rel),
      '# Notes\r\n\r\n```c\r\n#include <stdio.h>\r\n// [[Secret Note]]\r\n```\r\n\r\n#realtag [[Real Link]]\r\n',
      'utf8'
    )

    const notes = await listNotes(root)
    const note = notes.find((n) => n.path === rel)
    expect(note?.tags).toEqual(['realtag'])
    expect(note?.wikilinks).toEqual(['Real Link'])
  })

  it('indexes frontmatter tags as first-class note tags', async () => {
    const root = await makeTempDir('zennotes-meta-frontmatter-tags-')
    await ensureVaultLayout(root)
    const rel = 'inbox/frontmatter.md'
    await writeFile(
      path.join(root, rel),
      '---\ntags: [frontmatter, "#quoted", project/nested]\ntitle: #ignored\n---\n\n#inline\n',
      'utf8'
    )

    const notes = await listNotes(root)
    const note = notes.find((n) => n.path === rel)
    expect(note?.tags).toEqual(['frontmatter', 'quoted', 'project/nested', 'inline'])
  })

  it('indexes block-list frontmatter tags', async () => {
    const root = await makeTempDir('zennotes-meta-frontmatter-tag-list-')
    await ensureVaultLayout(root)
    const rel = 'inbox/frontmatter-list.md'
    await writeFile(path.join(root, rel), '---\ntags:\n  - daily\n  - "#log"\n---\n\nBody\n', 'utf8')

    const notes = await listNotes(root)
    const note = notes.find((n) => n.path === rel)
    expect(note?.tags).toEqual(['daily', 'log'])
  })

  it('indexes tags with combining marks as whole words', async () => {
    const root = await makeTempDir('zennotes-meta-mark-tags-')
    await ensureVaultLayout(root)
    const rel = 'inbox/marks.md'
    await writeFile(path.join(root, rel), '#বাংলা #काम\n', 'utf8')

    const note = (await listNotes(root)).find((n) => n.path === rel)
    expect(note?.tags).toEqual(['বাংলা', 'काम'])
  })

  it('detects only local asset references as attachments', async () => {
    const root = await makeTempDir('zennotes-meta-assets-')
    await ensureVaultLayout(root)
    const plainRel = 'inbox/plain.md'
    const imageRel = 'inbox/image.md'
    const embedRel = 'inbox/embed.md'
    await writeFile(path.join(root, plainRel), '# Plain\n\n[[Project Note]]\n', 'utf8')
    await writeFile(path.join(root, imageRel), '# Image\n\n![diagram](../attachements/diagram.png)\n', 'utf8')
    await writeFile(path.join(root, embedRel), '# Embed\n\n![[brief.pdf]]\n', 'utf8')

    const notes = await listNotes(root)
    const byPath = new Map(notes.map((note) => [note.path, note] as const))

    expect(byPath.get(plainRel)?.hasAttachments).toBe(false)
    expect(byPath.get(plainRel)?.wikilinks).toEqual(['Project Note'])
    expect(byPath.get(imageRel)?.hasAttachments).toBe(true)
    expect(byPath.get(embedRel)?.hasAttachments).toBe(true)
    expect(byPath.get(embedRel)?.wikilinks).toEqual([])
  })
})

describe('listAssets symlinks', () => {
  it('lists a file reached through a symlink, so an embed of it is not called missing', async () => {
    const root = await makeTempDir('zennotes-asset-symlink-')
    await ensureVaultLayout(root)
    await mkdir(path.join(root, 'assets'), { recursive: true })
    const srcDir = await makeTempDir('zennotes-asset-symlink-src-')
    const external = path.join(srcDir, 'clip.mp4')
    await writeFile(external, Buffer.from([1, 2, 3]))
    try {
      await symlink(external, path.join(root, 'assets', 'clip.mp4'))
      await symlink(path.join(srcDir, 'gone.mp4'), path.join(root, 'assets', 'gone.mp4'))
    } catch {
      // Creating symlinks can require privileges (e.g. Windows); skip there.
      return
    }

    const assets = await listAssets(root)

    expect(assets.map((asset) => asset.path)).toContain('assets/clip.mp4')
    expect(assets.find((asset) => asset.path === 'assets/clip.mp4')?.size).toBe(3)
    expect(assets.map((asset) => asset.path)).not.toContain('assets/gone.mp4')
  })
})

describe('listNotes symlinks', () => {
  it('lists a note reached through a symlink into the vault', async () => {
    const root = await makeTempDir('zennotes-symlink-')
    await ensureVaultLayout(root)
    const srcDir = await makeTempDir('zennotes-symlink-src-')
    const external = path.join(srcDir, 'External.md')
    await writeFile(external, '# External\n\nlinked body\n', 'utf8')

    const link = path.join(root, 'inbox', 'Linked.md')
    try {
      await symlink(external, link)
    } catch {
      // Creating symlinks can require privileges (e.g. Windows); skip there.
      return
    }

    const notes = await listNotes(root)
    expect(notes.some((note) => note.path === 'inbox/Linked.md')).toBe(true)
  })

  it('lists notes inside a directory symlinked into the vault', async () => {
    const root = await makeTempDir('zennotes-symlink-dir-')
    await ensureVaultLayout(root)
    const srcDir = await makeTempDir('zennotes-symlink-dir-src-')
    await writeFile(path.join(srcDir, 'Inside.md'), '# Inside\n\nlinked dir body\n', 'utf8')

    const link = path.join(root, 'inbox', 'LinkedDir')
    try {
      await symlink(srcDir, link)
    } catch {
      // Creating symlinks can require privileges (e.g. Windows); skip there.
      return
    }

    const notes = await listNotes(root)
    expect(notes.some((note) => note.path === 'inbox/LinkedDir/Inside.md')).toBe(true)
  })

  it('lists a directory symlinked into the vault as a folder', async () => {
    const root = await makeTempDir('zennotes-symlink-folder-')
    await ensureVaultLayout(root)
    const srcDir = await makeTempDir('zennotes-symlink-folder-src-')
    await writeFile(path.join(srcDir, 'Inside.md'), '# Inside\n', 'utf8')

    const link = path.join(root, 'inbox', 'LinkedDir')
    try {
      await symlink(srcDir, link)
    } catch {
      return
    }

    const folders = await listFolders(root)
    expect(folders.some((f) => f.folder === 'inbox' && f.subpath === 'LinkedDir')).toBe(true)
  })

  it('does not infinitely recurse on a symlink cycle inside a linked directory', async () => {
    const root = await makeTempDir('zennotes-symlink-cycle-')
    await ensureVaultLayout(root)
    const srcDir = await makeTempDir('zennotes-symlink-cycle-src-')
    await writeFile(path.join(srcDir, 'Inside.md'), '# Inside\n', 'utf8')

    const link = path.join(root, 'inbox', 'LinkedDir')
    try {
      await symlink(srcDir, link)
      // A self-referential link inside the linked tree loops forever
      // unless the walk tracks resolved ancestors.
      await symlink(srcDir, path.join(srcDir, 'loop'))
    } catch {
      return
    }

    const notes = await listNotes(root)
    expect(notes.some((note) => note.path === 'inbox/LinkedDir/Inside.md')).toBe(true)
  })
})

describe('listNotes metadata cache', () => {
  it('indexes aliases and Markdown links on first read and after an edit', async () => {
    const root = await makeTempDir('zennotes-alias-')
    await ensureVaultLayout(root)
    const rel = 'inbox/New York.md'
    const meta = await writeNote(root, rel,
      '---\naliases: [NYC, Big Apple]\n---\n[map](Map.md) \x60[code](No.md)\x60')
    expect(meta.aliases).toEqual(['NYC', 'Big Apple'])
    expect(meta.markdownHrefs).toEqual(['Map.md'])
    await writeNote(root, rel, '---\naliases:\n  - Manhattan\n---\n')
    const changed = (await listNotes(root)).find((note) => note.path === rel)
    expect(changed?.aliases).toEqual(['Manhattan'])
    expect(changed?.markdownHrefs).toEqual([])
  })

  it('uses matching persisted metadata without reparsing unchanged note bodies', async () => {
    const root = await makeTempDir('zennotes-meta-cache-hit-')
    await ensureVaultLayout(root)
    const rel = 'inbox/cached.md'
    const abs = path.join(root, rel)
    await writeFile(abs, '# Disk Title\n\n#disk\n', 'utf8')
    const info = await stat(abs)
    await mkdir(path.join(root, '.zennotes'), { recursive: true })
    await writeFile(
      path.join(root, '.zennotes', 'note-meta-cache-v1.json'),
      `${JSON.stringify({
        version: 8,
        // The folder the snapshot was built under (#562). A snapshot without
        // it predates the preamble exclusion, so its tags cannot be trusted.
        preambleFolder: 'typst',
        entries: [
          {
            path: rel,
            mtimeMs: info.mtimeMs,
            size: info.size,
            meta: {
              path: rel,
              title: 'Cached Title',
              folder: 'inbox',
              siblingOrder: 0,
              createdAt: info.birthtimeMs || info.ctimeMs,
              updatedAt: info.mtimeMs,
              size: info.size,
              tags: ['cached'],
              wikilinks: ['Cached Target'],
              assetEmbeds: [],
              hasAttachments: false,
              excerpt: 'cached excerpt'
            }
          }
        ]
      })}\n`,
      'utf8'
    )

    invalidateNoteMetaCache(root)

    const notes = await listNotes(root)
    const note = notes.find((item) => item.path === rel)

    expect(note?.title).toBe('Cached Title')
    expect(note?.tags).toEqual(['cached'])
    expect(note?.excerpt).toBe('cached excerpt')
  })

  // #562: a note's tags depend on which folder holds Typst preambles, so a
  // snapshot built under a different folder (or by a build that had no such
  // concept) describes tags this vault no longer believes in. Discarding it is
  // the upgrade path: without this, existing vaults would keep serving their
  // polluted `#let` tags out of disk cache until every file changed.
  it('discards persisted metadata built under a different preamble folder', async () => {
    const root = await makeTempDir('zennotes-meta-cache-preamble-')
    await ensureVaultLayout(root)
    const rel = 'inbox/typst/physics.md'
    const abs = path.join(root, rel)
    await mkdir(path.dirname(abs), { recursive: true })
    await writeFile(abs, '#let vec(x) = bold(x)\n', 'utf8')
    const info = await stat(abs)
    await mkdir(path.join(root, '.zennotes'), { recursive: true })
    await writeFile(
      path.join(root, '.zennotes', 'note-meta-cache-v1.json'),
      `${JSON.stringify({
        version: 8,
        preambleFolder: 'SomethingElse',
        entries: [
          {
            path: rel,
            mtimeMs: info.mtimeMs,
            size: info.size,
            meta: {
              path: rel,
              title: 'physics',
              folder: 'inbox',
              siblingOrder: 0,
              createdAt: info.birthtimeMs || info.ctimeMs,
              updatedAt: info.mtimeMs,
              size: info.size,
              tags: ['let'],
              wikilinks: [],
              assetEmbeds: [],
              hasAttachments: false,
              excerpt: 'stale'
            }
          }
        ]
      })}\n`,
      'utf8'
    )

    invalidateNoteMetaCache(root)

    const notes = await listNotes(root)
    const note = notes.find((item) => item.path === rel)
    // Re-derived against THIS vault's folder (`typst`), so the preamble
    // contributes nothing rather than the cached `let`.
    expect(note?.tags).toEqual([])
    expect(note?.excerpt).not.toBe('stale')
  })

  it('ignores stale persisted metadata when file stats no longer match', async () => {
    const root = await makeTempDir('zennotes-meta-cache-stale-')
    await ensureVaultLayout(root)
    const rel = 'inbox/stale.md'
    const abs = path.join(root, rel)
    await writeFile(abs, '# Fresh Title\n\n#fresh\n', 'utf8')
    await mkdir(path.join(root, '.zennotes'), { recursive: true })
    await writeFile(
      path.join(root, '.zennotes', 'note-meta-cache-v1.json'),
      `${JSON.stringify({
        version: 1,
        entries: [
          {
            path: rel,
            mtimeMs: 1,
            size: 1,
            meta: {
              path: rel,
              title: 'Stale Title',
              folder: 'inbox',
              siblingOrder: 0,
              createdAt: 1,
              updatedAt: 1,
              size: 1,
              tags: ['stale'],
              wikilinks: [],
              hasAttachments: false,
              excerpt: 'stale excerpt'
            }
          }
        ]
      })}\n`,
      'utf8'
    )

    invalidateNoteMetaCache(root)

    const notes = await listNotes(root)
    const note = notes.find((item) => item.path === rel)

    expect(note?.title).toBe('stale')
    expect(note?.tags).toEqual(['fresh'])
    expect(note?.excerpt).toContain('Fresh Title')
  })
})

describe('listNotes asset embeds (#185 usage)', () => {
  it('captures ![[asset]] and ![](asset) targets, not note wikilinks or URLs', async () => {
    const root = await makeTempDir('zennotes-asset-embeds-')
    await ensureVaultLayout(root)
    await writeFile(
      path.join(root, 'inbox', 'n.md'),
      // Includes the angle-bracket + alt-text form the editor writes: ![alt](<path>).
      '![[photo.png]]\n![](assets/doc.pdf)\n![GreenGrass](<GreenGrass.jpg>)\n[[Some Note]]\n![](https://x.com/a.png)\n',
      'utf8'
    )
    const notes = await listNotes(root)
    const note = notes.find((n) => n.path === 'inbox/n.md')
    expect(note?.assetEmbeds.sort()).toEqual(['GreenGrass.jpg', 'assets/doc.pdf', 'photo.png'])
    expect(note?.wikilinks).toEqual(['Some Note']) // note links stay separate
  })
})

describe('demo tour under its older note names', () => {
  // Built from its code point so this file never contains the character itself.
  const LONG_DASH = String.fromCharCode(0x2014)
  const olderStart = `inbox/demo/00 ${LONG_DASH} Start Here.md`
  const olderMath = `inbox/demo/05b ${LONG_DASH} Math Diagrams.md`
  const ownNote = 'inbox/demo/My own note.md'

  async function vaultWithOlderTour(): Promise<string> {
    const root = await makeTempDir('zennotes-demo-tour-')
    await ensureVaultLayout(root)
    await mkdir(path.join(root, 'inbox', 'demo'), { recursive: true })
    for (const rel of [olderStart, olderMath, ownNote]) {
      await writeFile(path.join(root, rel), 'older\n')
    }
    return root
  }

  it('regenerating replaces the older files instead of writing a second tour', async () => {
    const root = await vaultWithOlderTour()
    const result = await generateDemoTour(root)
    const names = await fsPromises.readdir(path.join(root, 'inbox', 'demo'))
    expect(names.filter((name) => name.includes(LONG_DASH))).toEqual([])
    expect(names).toContain('00 Start Here.md')
    expect(names).toContain('My own note.md')
    expect(result.notePaths).toContain('inbox/demo/00 Start Here.md')
  })

  it('removing deletes the older files too and reports them', async () => {
    const root = await vaultWithOlderTour()
    const result = await removeDemoTour(root)
    expect(result.notePaths).toEqual(expect.arrayContaining([olderStart, olderMath]))
    expect(await fsPromises.readdir(path.join(root, 'inbox', 'demo'))).toEqual(['My own note.md'])
  })
})

describe('archive / trash round-trips', () => {
  async function makeVaultWithNestedNote(): Promise<{ root: string }> {
    const root = await makeTempDir('zennotes-folder-moves-')
    await ensureVaultLayout(root)
    await mkdir(path.join(root, 'inbox', 'demo'), { recursive: true })
    await writeFile(path.join(root, 'inbox', 'demo', 'Tables.md'), '# Tables\n', 'utf8')
    return { root }
  }

  it('archives a nested note into the matching archive subfolder', async () => {
    const { root } = await makeVaultWithNestedNote()

    const archived = await archiveNote(root, 'inbox/demo/Tables.md')

    expect(archived.path).toBe('archive/demo/Tables.md')
    await expect(readFile(path.join(root, 'archive', 'demo', 'Tables.md'), 'utf8')).resolves.toBe(
      '# Tables\n'
    )
  })

  it('unarchive returns the note to the subfolder it came from', async () => {
    const { root } = await makeVaultWithNestedNote()

    const archived = await archiveNote(root, 'inbox/demo/Tables.md')
    const restored = await unarchiveNote(root, archived.path)

    expect(restored.path).toBe('inbox/demo/Tables.md')
    await expect(readFile(path.join(root, 'inbox', 'demo', 'Tables.md'), 'utf8')).resolves.toBe(
      '# Tables\n'
    )
  })

  it('trash and restore preserve the subfolder too', async () => {
    const { root } = await makeVaultWithNestedNote()

    const trashed = await moveToTrash(root, 'inbox/demo/Tables.md')
    expect(trashed.path).toBe('trash/demo/Tables.md')

    const restored = await restoreFromTrash(root, trashed.path)
    expect(restored.path).toBe('inbox/demo/Tables.md')
  })

  // Found on the Android candidate walk (2.96.0): a note trashed from the
  // Archive came back in the notes area. The record lives in .zennotes.
  const originsOf = async (root: string): Promise<unknown> =>
    JSON.parse(await readFile(path.join(root, '.zennotes', 'trash-origins.json'), 'utf8').catch(() => 'null'))

  it('puts a note trashed from the Archive back in the Archive, subfolder and all', async () => {
    const { root } = await makeVaultWithNestedNote()
    const archived = await archiveNote(root, 'inbox/demo/Tables.md')

    const trashed = await moveToTrash(root, archived.path)
    expect(trashed.path).toBe('trash/demo/Tables.md')
    expect(await originsOf(root)).toEqual({ version: 1, origins: { 'trash/demo/Tables.md': 'archive' } })

    const restored = await restoreFromTrash(root, trashed.path)
    expect(restored.path).toBe('archive/demo/Tables.md')
    await expect(readFile(path.join(root, 'archive', 'demo', 'Tables.md'), 'utf8')).resolves.toBe('# Tables\n')
    expect(await originsOf(root)).toEqual({ version: 1, origins: {} })
  })

  it('puts a Quick Note back in the Quick Notes, and writes nothing for the notes area', async () => {
    const root = await makeTempDir('zennotes-trash-origins-')
    await ensureVaultLayout(root)
    await mkdir(path.join(root, 'quick'), { recursive: true })
    await writeFile(path.join(root, 'quick', 'Idea.md'), '# Idea\n', 'utf8')
    await writeFile(path.join(root, 'inbox', 'Plan.md'), '# Plan\n', 'utf8')

    const plan = await moveToTrash(root, 'inbox/Plan.md')
    expect(await originsOf(root)).toBeNull()
    expect((await restoreFromTrash(root, plan.path)).path).toBe('inbox/Plan.md')

    const idea = await moveToTrash(root, 'quick/Idea.md')
    expect((await restoreFromTrash(root, idea.path)).path).toBe('quick/Idea.md')
  })

  it('drops the entries of notes deleted for good, of a trash folder deleted, and of an emptied trash', async () => {
    const root = await makeTempDir('zennotes-trash-origins-delete-')
    await ensureVaultLayout(root)
    for (const name of ['One', 'Two', 'Three']) {
      await mkdir(path.join(root, 'archive', 'Work'), { recursive: true })
      await writeFile(path.join(root, 'archive', 'Work', `${name}.md`), `# ${name}\n`, 'utf8')
    }
    await writeFile(path.join(root, 'archive', 'Loose.md'), '# Loose\n', 'utf8')
    const one = await moveToTrash(root, 'archive/Work/One.md')
    await moveToTrash(root, 'archive/Work/Two.md')
    await moveToTrash(root, 'archive/Work/Three.md')
    const loose = await moveToTrash(root, 'archive/Loose.md')

    await deleteNote(root, one.path)
    expect(Object.keys(((await originsOf(root)) as { origins: object }).origins).sort()).toEqual([
      'trash/Loose.md',
      'trash/Work/Three.md',
      'trash/Work/Two.md'
    ])
    await deleteFolder(root, 'trash', 'Work')
    expect(((await originsOf(root)) as { origins: object }).origins).toEqual({ [loose.path]: 'archive' })
    await emptyTrash(root)
    expect(await originsOf(root)).toEqual({ version: 1, origins: {} })
  })

  it('restores to the notes area when the record is unreadable', async () => {
    const { root } = await makeVaultWithNestedNote()
    const archived = await archiveNote(root, 'inbox/demo/Tables.md')
    const trashed = await moveToTrash(root, archived.path)
    await writeFile(path.join(root, '.zennotes', 'trash-origins.json'), '{ not json', 'utf8')
    expect((await restoreFromTrash(root, trashed.path)).path).toBe('inbox/demo/Tables.md')
  })

  // The shared table's `move` section, on disk.
  it('keeps the origin through a rename, a folder rename and a move inside the trash', async () => {
    const { root } = await makeVaultWithNestedNote()
    const archived = await archiveNote(root, 'inbox/demo/Tables.md')
    const trashed = await moveToTrash(root, archived.path)
    const renamed = await renameNote(root, trashed.path, 'Final')
    expect(await originsOf(root)).toEqual({ version: 1, origins: { [renamed.path]: 'archive' } })
    await renameFolder(root, 'trash', 'demo', 'Jobs')
    expect(await originsOf(root)).toEqual({ version: 1, origins: { 'trash/Jobs/Final.md': 'archive' } })
    const moved = await moveNote(root, 'trash/Jobs/Final.md', 'trash', '')
    expect((await restoreFromTrash(root, moved.path)).path).toBe('archive/Final.md')
    expect(await originsOf(root)).toEqual({ version: 1, origins: {} })
  })

  it('records a Move into the trash, and forgets a Move or Archive out of it', async () => {
    const { root } = await makeVaultWithNestedNote()
    const archived = await archiveNote(root, 'inbox/demo/Tables.md')
    const moved = await moveNote(root, archived.path, 'trash', 'Old')
    expect(await originsOf(root)).toEqual({ version: 1, origins: { [moved.path]: 'archive' } })
    await moveNote(root, moved.path, 'inbox', '')
    expect(await originsOf(root)).toEqual({ version: 1, origins: {} })
    const again = await moveToTrash(root, (await archiveNote(root, 'inbox/Tables.md')).path)
    expect(await originsOf(root)).toEqual({ version: 1, origins: { [again.path]: 'archive' } })
    await archiveNote(root, again.path)
    expect(await originsOf(root)).toEqual({ version: 1, origins: {} })
  })

  it('top-level notes keep round-tripping at the top level', async () => {
    const root = await makeTempDir('zennotes-folder-moves-top-')
    await ensureVaultLayout(root)
    await writeFile(path.join(root, 'inbox', 'Solo.md'), '# Solo\n', 'utf8')

    const archived = await archiveNote(root, 'inbox/Solo.md')
    expect(archived.path).toBe('archive/Solo.md')

    const restored = await unarchiveNote(root, archived.path)
    expect(restored.path).toBe('inbox/Solo.md')
  })

  it('de-duplicates titles within the destination subfolder', async () => {
    const { root } = await makeVaultWithNestedNote()
    await mkdir(path.join(root, 'archive', 'demo'), { recursive: true })
    await writeFile(path.join(root, 'archive', 'demo', 'Tables.md'), '# Other\n', 'utf8')

    const archived = await archiveNote(root, 'inbox/demo/Tables.md')

    expect(archived.path).toMatch(/^archive\/demo\/Tables .+\.md$/)
    await expect(readFile(path.join(root, 'archive', 'demo', 'Tables.md'), 'utf8')).resolves.toBe(
      '# Other\n'
    )
  })

  it('preserves subfolders in root-primary mode', async () => {
    const root = await makeTempDir('zennotes-folder-moves-rootmode-')
    await ensureVaultLayout(root)
    const settings = await getVaultSettings(root)
    await setVaultSettings(root, { ...settings, primaryNotesLocation: 'root' })
    await mkdir(path.join(root, 'projects'), { recursive: true })
    await writeFile(path.join(root, 'projects', 'Plan.md'), '# Plan\n', 'utf8')

    const archived = await archiveNote(root, 'projects/Plan.md')
    expect(archived.path).toBe('archive/projects/Plan.md')

    const restored = await unarchiveNote(root, archived.path)
    expect(restored.path).toBe('projects/Plan.md')
    await expect(readFile(path.join(root, 'projects', 'Plan.md'), 'utf8')).resolves.toBe('# Plan\n')
  })
})

describe('per-vault view settings round-trip (#292)', () => {
  it('persists the view block and drops unknown keys through set/get', async () => {
    const root = await makeTempDir('zennotes-vault-view-')
    await ensureVaultLayout(root)
    const base = await getVaultSettings(root)
    await setVaultSettings(root, {
      ...base,
      view: { noteSortOrder: 'name-asc', groupByKind: false, tasksViewMode: 'kanban', bogus: 'x' }
    } as Awaited<ReturnType<typeof getVaultSettings>>)
    const saved = await getVaultSettings(root)
    expect(saved.view?.noteSortOrder).toBe('name-asc')
    expect(saved.view?.groupByKind).toBe(false)
    expect(saved.view?.tasksViewMode).toBe('kanban')
    expect((saved.view as Record<string, unknown> | undefined)?.bogus).toBeUndefined()
  })

  // The renderer persists these three per vault too (#292, #730), but the
  // main normalizer used to drop them on every save, so the choice never
  // stuck. They also feed the Cloud settings comparison (#816), where a key
  // dropped on one side shows up as a difference that is not there.
  it('carries asset sort, kanban statuses and the kanban folder root', async () => {
    const root = await makeTempDir('zennotes-vault-view-kanban-')
    await ensureVaultLayout(root)
    const base = await getVaultSettings(root)
    await setVaultSettings(root, {
      ...base,
      view: {
        assetSortOrder: 'modified-desc',
        kanbanStatuses: ['todo', 42, 'done'],
        kanbanFolderRoot: 'Projects'
      }
    } as Awaited<ReturnType<typeof getVaultSettings>>)
    const saved = await getVaultSettings(root)
    expect(saved.view?.assetSortOrder).toBe('modified-desc')
    expect(saved.view?.kanbanStatuses).toEqual(['todo', 'done'])
    expect(saved.view?.kanbanFolderRoot).toBe('Projects')
  })

  it('omits the view block when there are no overrides', async () => {
    const root = await makeTempDir('zennotes-vault-noview-')
    await ensureVaultLayout(root)
    expect((await getVaultSettings(root)).view).toBeUndefined()
  })
})

// #585 made note saves atomic (temp file + rename) so no reader can ever see a
// half-written note. A rename replaces the directory entry, so these are the
// properties the plain fs.writeFile gave for free and that the atomic write has
// to put back deliberately.
describe('writeNote atomic-save fidelity (#585)', () => {
  it('writes THROUGH a symlinked note instead of replacing the link', async () => {
    const root = await makeTempDir('zennotes-atomic-symlink-')
    await ensureVaultLayout(root)
    const srcDir = await makeTempDir('zennotes-atomic-symlink-src-')
    const external = path.join(srcDir, 'External.md')
    await writeFile(external, '# External\n\noriginal\n', 'utf8')

    const link = path.join(root, 'inbox', 'Linked.md')
    try {
      await symlink(external, link)
    } catch {
      // Creating symlinks can require privileges (e.g. Windows); skip there.
      return
    }

    await writeNote(root, 'inbox/Linked.md', '# External\n\nedited through the link\n')

    expect((await fsPromises.lstat(link)).isSymbolicLink()).toBe(true)
    expect(await readFile(external, 'utf8')).toBe('# External\n\nedited through the link\n')
  })

  it('leaves an existing note its own permissions', async () => {
    if (process.platform === 'win32') return
    const root = await makeTempDir('zennotes-atomic-mode-')
    await ensureVaultLayout(root)
    const abs = path.join(root, 'inbox', 'Private.md')
    await writeFile(abs, '# Private\n', 'utf8')
    await chmod(abs, 0o600)

    await writeNote(root, 'inbox/Private.md', '# Private\n\nsecond draft\n')

    expect((await stat(abs)).mode & 0o777).toBe(0o600)
  })

  it('leaves no scratch file behind', async () => {
    const root = await makeTempDir('zennotes-atomic-scratch-')
    await ensureVaultLayout(root)
    await writeNote(root, 'inbox/Note.md', 'one')
    await writeNote(root, 'inbox/Note.md', 'two')

    const entries = await fsPromises.readdir(path.join(root, 'inbox'))
    expect(entries.filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('retries a replace while another process temporarily denies it', async () => {
    let calls = 0
    const delays: number[] = []
    await renameWithRetry(
      'Note.md.tmp',
      'Note.md',
      async () => {
        calls++
        if (calls < 3) {
          throw Object.assign(new Error('sharing violation'), { code: 'EACCES' })
        }
      },
      async (delay) => {
        delays.push(delay)
      }
    )

    expect(calls).toBe(3)
    expect(delays).toEqual([1, 2])
  })

  it('recognizes its own scratch files without swallowing user files', () => {
    expect(isAtomicWriteTempPath('inbox/Note.md.4123.1786714355519000.tmp')).toBe(true)
    expect(isAtomicWriteTempPath('inbox/Note.md')).toBe(false)
    expect(isAtomicWriteTempPath('inbox/report.2024.01.tmp')).toBe(false)
  })
})


describe('folder comment storage', () => {
  it.each(['inbox', 'root'] as const)('moves and deletes nested comments in %s mode', async (location) => {
    const root = await makeTempDir('zennotes-folder-comments-')
    await ensureVaultLayout(root)
    const settings = await getVaultSettings(root)
    await setVaultSettings(root, { ...settings, primaryNotesLocation: location, systemFolderPaths: { inbox: 'My Notes' } })
    const prefix = location === 'root' ? '' : 'My Notes/'
    const original = `${prefix}Work/Nested/Note.md`
    await writeNote(root, original, 'Body.\n')
    await writeNoteComments(root, original, [{ notePath: 'inbox/Work/Note.md', anchorStart: 0, anchorEnd: 0, anchorText: '', id: 'comment', body: 'Keep this comment', createdAt: 1, updatedAt: 1 }])
    await renameFolder(root, 'inbox', 'Work', 'Renamed')
    const renamed = `${prefix}Renamed/Nested/Note.md`
    expect(await readNoteComments(root, renamed)).toMatchObject([{ id: 'comment', body: 'Keep this comment', notePath: renamed }])
    expect(await readNoteComments(root, original)).toEqual([])
    await deleteFolder(root, 'inbox', 'Renamed')
    await writeNote(root, renamed, 'New note.\n')
    expect(await readNoteComments(root, renamed)).toEqual([])
  })
  it('rejects missing sources and comment collisions without moving notes', async () => {
    const root = await makeTempDir('zennotes-folder-comments-collision-')
    await ensureVaultLayout(root)
    await expect(renameFolder(root, 'inbox', 'Missing', 'New')).rejects.toThrow()
    await writeNote(root, 'inbox/Work/Note.md', 'Original')
    await writeNoteComments(root, 'inbox/Renamed/Note.md', [{ notePath: 'inbox/Work/Note.md', anchorStart: 0, anchorEnd: 0, anchorText: '', id: 'orphan', body: 'Retain orphan', createdAt: 1, updatedAt: 1 }])
    await expect(renameFolder(root, 'inbox', 'Work', 'Renamed')).rejects.toThrow('comments already exist')
    expect(await readFile(path.join(root, 'inbox/Work/Note.md'), 'utf8')).toBe('Original')
    expect(await readNoteComments(root, 'inbox/Renamed/Note.md')).toHaveLength(1)
  })

  it.each(['rename', 'delete'] as const)('rolls back content if the %s comment move fails', async (operation) => {
    const root = await makeTempDir('zennotes-folder-comments-rollback-')
    await ensureVaultLayout(root)
    await writeNote(root, 'inbox/Work/Note.md', 'Original')
    await writeNoteComments(root, 'inbox/Work/Note.md', [{ notePath: 'inbox/Work/Note.md', anchorStart: 0, anchorEnd: 0, anchorText: '', id: 'comment', body: 'Keep', createdAt: 1, updatedAt: 1 }])
    const originalRename = fsPromises.rename
    const spy = vi.spyOn(fsPromises, 'rename').mockImplementation(async (from, to) => {
      if (String(from) === path.join(root, '.zennotes/comments/inbox/Work')) throw new Error('Comment move failed')
      return originalRename(from, to)
    })
    try {
      await expect(operation === 'rename' ? renameFolder(root, 'inbox', 'Work', 'Renamed') : deleteFolder(root, 'inbox', 'Work')).rejects.toThrow('Comment move failed')
    } finally { spy.mockRestore() }
    expect(await readFile(path.join(root, 'inbox/Work/Note.md'), 'utf8')).toBe('Original')
    expect(await readNoteComments(root, 'inbox/Work/Note.md')).toHaveLength(1)
  })

  it('retains comments through a case-only folder rename', async () => {
    const root = await makeTempDir('zennotes-folder-comments-case-')
    await ensureVaultLayout(root)
    await writeNote(root, 'inbox/Work/Note.md', 'Original')
    await writeNoteComments(root, 'inbox/Work/Note.md', [{ notePath: 'inbox/Work/Note.md', anchorStart: 0, anchorEnd: 0, anchorText: '', id: 'comment', body: 'Keep', createdAt: 1, updatedAt: 1 }])
    await renameFolder(root, 'inbox', 'Work', 'work')
    expect(await readNoteComments(root, 'inbox/work/Note.md')).toMatchObject([{ notePath: 'inbox/work/Note.md' }])
  })

  it.each([false, true])('deletes temporary-session folders without creating state (existing comments: %s)', async (withComments) => {
    const root = await makeTempDir('zennotes-folder-ephemeral-')
    if (withComments) {
      await ensureVaultLayout(root)
      await writeNote(root, 'inbox/Work/Note.md', 'Original')
      await writeNoteComments(root, 'inbox/Work/Note.md', [{ notePath: 'inbox/Work/Note.md', anchorStart: 0, anchorEnd: 0, anchorText: '', id: 'comment', body: 'Remove', createdAt: 1, updatedAt: 1 }])
    } else {
      await mkdir(path.join(root, 'inbox/Work'), { recursive: true })
      await writeFile(path.join(root, 'inbox/Work/Note.md'), 'Original')
    }
    registerEphemeralRoot(root)
    try {
      await deleteFolder(root, 'inbox', 'Work')
      await expect(stat(path.join(root, 'inbox/Work'))).rejects.toMatchObject({ code: 'ENOENT' })
      if (withComments) expect(await readNoteComments(root, 'inbox/Work/Note.md')).toEqual([])
      else await expect(stat(path.join(root, '.zennotes'))).rejects.toMatchObject({ code: 'ENOENT' })
    } finally { unregisterEphemeralRoot(root) }
  })

  it('deletes a folder from a fresh vault without private metadata', async () => {
    const root = await makeTempDir('zennotes-folder-fresh-')
    await mkdir(path.join(root, 'inbox/Work'), { recursive: true })
    await writeFile(path.join(root, 'inbox/Work/Note.md'), 'Original')
    await deleteFolder(root, 'inbox', 'Work')
    await expect(stat(path.join(root, 'inbox/Work'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

})


describe('note move transaction', () => {
  it.each([false, true])('retains the source when destination comments already exist (source comments: %s)', async (withComments) => {
    const root = await makeTempDir('zennotes-note-move-')
    await ensureVaultLayout(root)
    await writeNote(root, 'inbox/One.md', 'Original café.  \n')
    if (withComments) await writeNoteComments(root, 'inbox/One.md', [{notePath:'inbox/One.md',anchorStart:0,anchorEnd:0,anchorText:'',id:'source', body:'Source discussion', createdAt:1, updatedAt:1}])
    await writeNoteComments(root, 'inbox/Work/One.md', [{notePath:'inbox/Work/One.md',anchorStart:0,anchorEnd:0,anchorText:'',id:'destination', body:'Keep destination', createdAt:1, updatedAt:1}])
    await expect(moveNote(root,'inbox/One.md','inbox','Work')).rejects.toThrow()
    expect(await readFile(path.join(root,'inbox/One.md'),'utf8')).toBe('Original café.  \n')
    await expect(stat(path.join(root,'inbox/Work/One.md'))).rejects.toMatchObject({code:'ENOENT'})
    expect((await readNoteComments(root,'inbox/Work/One.md'))[0].body).toBe('Keep destination')
    if (withComments) expect((await readNoteComments(root,'inbox/One.md'))[0].body).toBe('Source discussion')
  })
})

it('numbers a moved drawing without replacing the existing drawing', async () => {
  const root=await makeTempDir('zennotes-drawing-move-')
  await ensureVaultLayout(root)
  await mkdir(path.join(root,'inbox/Work'),{recursive:true})
  await writeFile(path.join(root,'inbox/Sketch.excalidraw'),'source drawing','utf8')
  await writeFile(path.join(root,'inbox/Work/Sketch.excalidraw'),'existing drawing','utf8')
  const moved=await moveNote(root,'inbox/Sketch.excalidraw','inbox','Work')
  expect(moved.path).toBe('inbox/Work/Sketch 2.excalidraw')
  expect(await readFile(path.join(root,moved.path),'utf8')).toBe('source drawing')
  expect(await readFile(path.join(root,'inbox/Work/Sketch.excalidraw'),'utf8')).toBe('existing drawing')
})

it('rolls a moved note back when moving its comment file fails', async () => {
  const root=await makeTempDir('zennotes-note-rollback-')
  await ensureVaultLayout(root)
  await writeNote(root,'inbox/One.md','Keep source.\n')
  await writeNoteComments(root,'inbox/One.md',[{notePath:'inbox/One.md',anchorStart:0,anchorEnd:0,anchorText:'',id:'comment',body:'Keep discussion',createdAt:1,updatedAt:1}])
  const rename=fsPromises.rename
  const spy=vi.spyOn(fsPromises,'rename').mockImplementation(async(from,to)=>{
    if (String(from).endsWith('One.md.comments.json')) throw new Error('Comment move failed')
    return rename(from,to)
  })
  try { await expect(moveNote(root,'inbox/One.md','inbox','Work')).rejects.toThrow('Comment move failed') }
  finally { spy.mockRestore() }
  expect(await readFile(path.join(root,'inbox/One.md'),'utf8')).toBe('Keep source.\n')
  expect((await readNoteComments(root,'inbox/One.md'))[0].body).toBe('Keep discussion')
  await expect(stat(path.join(root,'inbox/Work/One.md'))).rejects.toMatchObject({code:'ENOENT'})
})

describe('note rename transaction', () => {
  it.each([false, true])('retains the source when destination comments already exist (source comments: %s)', async (withComments) => {
    const root = await makeTempDir('zennotes-note-rename-')
    await ensureVaultLayout(root)
    await writeNote(root, 'inbox/One.md', 'Original café.  \n')
    if (withComments) await writeNoteComments(root, 'inbox/One.md', [{notePath:'inbox/One.md',anchorStart:0,anchorEnd:0,anchorText:'',id:'source', body:'Source discussion', createdAt:1, updatedAt:1}])
    await writeNoteComments(root, 'inbox/Renamed.md', [{notePath:'inbox/Renamed.md',anchorStart:0,anchorEnd:0,anchorText:'',id:'destination', body:'Keep destination', createdAt:1, updatedAt:1}])
    await expect(renameNote(root,'inbox/One.md','Renamed')).rejects.toThrow()
    expect(await readFile(path.join(root,'inbox/One.md'),'utf8')).toBe('Original café.  \n')
    await expect(stat(path.join(root,'inbox/Renamed.md'))).rejects.toMatchObject({code:'ENOENT'})
    expect((await readNoteComments(root,'inbox/Renamed.md'))[0].body).toBe('Keep destination')
    if (withComments) expect((await readNoteComments(root,'inbox/One.md'))[0].body).toBe('Source discussion')
  })

  // The app shows these reasons in a toast now, so they have to read plainly (#839).
  it('names the leftover comments file that blocks a rename', async () => {
    const root = await makeTempDir('zennotes-note-rename-reason-')
    await ensureVaultLayout(root)
    await writeNote(root, 'inbox/One.md', 'Original.\n')
    await writeNoteComments(root, 'inbox/Renamed.md', [{notePath:'inbox/Renamed.md',anchorStart:0,anchorEnd:0,anchorText:'',id:'destination', body:'Keep destination', createdAt:1, updatedAt:1}])
    await expect(renameNote(root, 'inbox/One.md', 'Renamed')).rejects.toThrow(
      'Comments from an earlier note named “Renamed” are still in .zennotes/comments/inbox/Renamed.md.comments.json'
    )
  })

  it('says when another note already has the name', async () => {
    const root = await makeTempDir('zennotes-note-rename-taken-')
    await ensureVaultLayout(root)
    await writeNote(root, 'inbox/One.md', 'Original.\n')
    await writeNote(root, 'inbox/Two.md', 'Other note.\n')
    await expect(renameNote(root, 'inbox/One.md', 'Two')).rejects.toThrow(
      'A note named “Two” already exists in this folder'
    )
    expect(await readFile(path.join(root, 'inbox/One.md'), 'utf8')).toBe('Original.\n')
    expect(await readFile(path.join(root, 'inbox/Two.md'), 'utf8')).toBe('Other note.\n')
  })
})


it('rolls a renamed note back when moving its comment file fails', async () => {
  const root=await makeTempDir('zennotes-note-rollback-')
  await ensureVaultLayout(root)
  await writeNote(root,'inbox/One.md','Keep source.\n')
  await writeNoteComments(root,'inbox/One.md',[{notePath:'inbox/One.md',anchorStart:0,anchorEnd:0,anchorText:'',id:'comment',body:'Keep discussion',createdAt:1,updatedAt:1}])
  const rename=fsPromises.rename
  const spy=vi.spyOn(fsPromises,'rename').mockImplementation(async(from,to)=>{
    if (String(from).endsWith('One.md.comments.json')) throw new Error('Comment move failed')
    return rename(from,to)
  })
  try { await expect(renameNote(root,'inbox/One.md','Renamed')).rejects.toThrow('Comment move failed') }
  finally { spy.mockRestore() }
  expect(await readFile(path.join(root,'inbox/One.md'),'utf8')).toBe('Keep source.\n')
  expect((await readNoteComments(root,'inbox/One.md'))[0].body).toBe('Keep discussion')
  await expect(stat(path.join(root,'inbox/Renamed.md'))).rejects.toMatchObject({code:'ENOENT'})
})
it('renames note comments and inbound links, including a case-only rename', async () => {
  const root = await makeTempDir('zennotes-note-rename-links-')
  await ensureVaultLayout(root)
  await writeNote(root, 'inbox/One.md', 'Original café.  \n')
  await writeNote(root, 'inbox/Links.md', 'See [[One#Heading|alias]] and `[[One]]`.\n')
  await writeNoteComments(root, 'inbox/One.md', [{ notePath: 'inbox/One.md', anchorStart: 0, anchorEnd: 0, anchorText: '', id: 'comment', body: 'Keep discussion', createdAt: 1, updatedAt: 1 }])
  const renamed = await renameNote(root, 'inbox/One.md', 'one')
  expect(renamed.path).toBe('inbox/one.md')
  expect(await readFile(path.join(root, renamed.path), 'utf8')).toBe('Original café.  \n')
  expect(await readFile(path.join(root, 'inbox/Links.md'), 'utf8')).toBe('See [[one#Heading|alias]] and `[[One]]`.\n')
  expect((await readNoteComments(root, renamed.path))[0]).toMatchObject({ notePath: renamed.path, body: 'Keep discussion' })
})


describe('note lifecycle transactions', () => {
  it.each([
    ['archive', archiveNote, 'inbox/One.md', 'archive/One.md'],
    ['trash', moveToTrash, 'inbox/One.md', 'trash/One.md'],
    ['unarchive', unarchiveNote, 'archive/One.md', 'inbox/One.md'],
    ['restore', restoreFromTrash, 'trash/One.md', 'inbox/One.md']
  ] as const)('rolls back %s when the comment move fails', async (_name, action, source, target) => {
    const root=await makeTempDir('zennotes-lifecycle-')
    await ensureVaultLayout(root)
    await writeNote(root,source,'Keep café.  \n')
    await writeNoteComments(root,source,[{notePath:source,anchorStart:0,anchorEnd:0,anchorText:'',id:'comment',body:'Keep discussion',createdAt:1,updatedAt:1}])
    const rename=fsPromises.rename
    const spy=vi.spyOn(fsPromises,'rename').mockImplementation(async(from,to)=>{
      if(String(from).endsWith('One.md.comments.json')) throw new Error('Comment move failed')
      return rename(from,to)
    })
    try {await expect(action(root,source)).rejects.toThrow('Comment move failed')}
    finally {spy.mockRestore()}
    expect(await readFile(path.join(root,source),'utf8')).toBe('Keep café.  \n')
    expect(await readNoteComments(root,source)).toHaveLength(1)
    await expect(stat(path.join(root,target))).rejects.toMatchObject({code:'ENOENT'})
  })

  it('retains a permanently deleted note if detaching its comments fails', async () => {
    const root=await makeTempDir('zennotes-lifecycle-delete-')
    await ensureVaultLayout(root)
    await writeNote(root,'trash/One.md','Keep source.\n')
    await writeNoteComments(root,'trash/One.md',[{notePath:'trash/One.md',anchorStart:0,anchorEnd:0,anchorText:'',id:'comment',body:'Keep discussion',createdAt:1,updatedAt:1}])
    const rename=fsPromises.rename
    const spy=vi.spyOn(fsPromises,'rename').mockImplementation(async(from,to)=>{
      if(String(from).endsWith('One.md.comments.json')) throw new Error('Comment move failed')
      return rename(from,to)
    })
    try {await expect(deleteNote(root,'trash/One.md')).rejects.toThrow('Comment move failed')}
    finally {spy.mockRestore()}
    expect(await readFile(path.join(root,'trash/One.md'),'utf8')).toBe('Keep source.\n')
    expect(await readNoteComments(root,'trash/One.md')).toHaveLength(1)
    await deleteNote(root,'trash/One.md')
    await writeNote(root,'trash/One.md','New note.\n')
    expect(await readNoteComments(root,'trash/One.md')).toEqual([])
  })
})


it.each([['archive', archiveNote], ['trash', moveToTrash]] as const)('preserves drawings with colliding %s filenames',async(folder,action)=>{
  const root=await makeTempDir('zennotes-lifecycle-drawing-')
  await ensureVaultLayout(root)
  await writeFile(path.join(root,'inbox/Sketch.excalidraw'),'source drawing')
  await mkdir(path.join(root,folder))
  await writeFile(path.join(root,folder,'Sketch.excalidraw'),'existing drawing')
  const meta=await action(root,'inbox/Sketch.excalidraw')
  expect(meta.path).toBe(`${folder}/Sketch 2.excalidraw`)
  expect(await readFile(path.join(root,meta.path),'utf8')).toBe('source drawing')
  expect(await readFile(path.join(root,folder,'Sketch.excalidraw'),'utf8')).toBe('existing drawing')
})


describe('Empty Trash transaction',()=>{
  it.each(['root','inbox'] as const)('clears the remapped Trash and nested comments in %s mode',async location=>{
    const root=await makeTempDir('zennotes-empty-trash-')
    await ensureVaultLayout(root)
    const settings=await getVaultSettings(root)
    await setVaultSettings(root,{...settings,primaryNotesLocation:location,systemFolderPaths:{trash:'Deleted files'}})
    await writeNote(root,'Deleted files/Nested/One.md','Delete me')
    await writeNoteComments(root,'Deleted files/Nested/One.md',[{notePath:'Deleted files/Nested/One.md',anchorStart:0,anchorEnd:0,anchorText:'',id:'comment',body:'Remove discussion',createdAt:1,updatedAt:1}])
    await writeNote(root,'trash/Unrelated.md','Keep literal trash folder')
    await emptyTrash(root)
    await expect(stat(path.join(root,'Deleted files/Nested/One.md'))).rejects.toMatchObject({code:'ENOENT'})
    expect(await readNoteComments(root,'Deleted files/Nested/One.md')).toEqual([])
    expect(await readFile(path.join(root,'trash/Unrelated.md'),'utf8')).toBe('Keep literal trash folder')
    await emptyTrash(root)
  })
  it('rolls back every trashed file if moving the comment tree fails',async()=>{
    const root=await makeTempDir('zennotes-empty-trash-rollback-')
    await ensureVaultLayout(root)
    await writeNote(root,'trash/One.md','Keep me')
    await writeNoteComments(root,'trash/One.md',[{notePath:'trash/One.md',anchorStart:0,anchorEnd:0,anchorText:'',id:'comment',body:'Keep discussion',createdAt:1,updatedAt:1}])
    const rename=fsPromises.rename
    const spy=vi.spyOn(fsPromises,'rename').mockImplementation(async(from,to)=>{
      // Windows joins with backslashes, so compare the normalized path.
      if(String(from).replace(/\\/g,'/').endsWith('.zennotes/comments/trash'))throw new Error('Comment move refused')
      return rename(from,to)
    })
    try {await expect(emptyTrash(root)).rejects.toThrow('Comment move refused')}
    finally{spy.mockRestore()}
    expect(await readFile(path.join(root,'trash/One.md'),'utf8')).toBe('Keep me')
    expect(await readNoteComments(root,'trash/One.md')).toHaveLength(1)
  })
})

// A table cell escapes a wikilink's separator as `\|`, because GFM would end the
// cell at a bare pipe. The app never creates a name with a backslash, so one right
// before the pipe is read as the escape and never as part of the target.
describe('a table link with an escaped pipe', () => {
  const TABLE = '| Link | Shot |\n| --- | --- |\n| [[C\\|d]] | ![[pic.png\\|300]] |\n'

  async function vaultWithTable(): Promise<string> {
    const root = await makeTempDir('zennotes-escaped-pipe-')
    await ensureVaultLayout(root)
    await writeFile(path.join(root, 'inbox', 'C.md'), '# C\n', 'utf8')
    await writeFile(path.join(root, 'inbox', 'Table.md'), TABLE, 'utf8')
    await mkdir(path.join(root, 'assets'), { recursive: true })
    await writeFile(path.join(root, 'assets', 'pic.png'), 'png', 'utf8')
    return root
  }

  it('indexes nothing for a link with no target', async () => {
    const root = await vaultWithTable()
    await writeFile(path.join(root, 'inbox', 'Empty.md'), '[[\\|d]] [[ \\|d]] [[\\]]\n', 'utf8')
    const note = (await listNotes(root)).find((n) => n.path === 'inbox/Empty.md')
    expect(note?.wikilinks).toEqual([])
  })

  it('indexes the link and the embed without the backslash', async () => {
    const root = await vaultWithTable()
    const note = (await listNotes(root)).find((n) => n.path === 'inbox/Table.md')
    expect(note?.wikilinks).toEqual(['C'])
    expect(note?.assetEmbeds).toEqual(['pic.png'])
    expect(note?.hasAttachments).toBe(true)
  })

  it('follows a renamed note and keeps the cell escaped', async () => {
    const root = await vaultWithTable()
    await renameNote(root, 'inbox/C.md', 'Renamed')
    expect(await readFile(path.join(root, 'inbox', 'Table.md'), 'utf8')).toBe(
      TABLE.replace('[[C\\|d]]', '[[Renamed\\|d]]')
    )
  })

  it('follows a renamed asset and keeps the cell escaped', async () => {
    const root = await vaultWithTable()
    await renameAsset(root, 'assets/pic.png', 'new.png')
    expect(await readFile(path.join(root, 'inbox', 'Table.md'), 'utf8')).toBe(
      TABLE.replace('![[pic.png\\|300]]', '![[new.png\\|300]]')
    )
  })

  // A vault indexed before the fix holds `C\` in its persisted cache, under the
  // file's old mtime and size, so only a new cache version reads the note again.
  it('rebuilds metadata cached with the backslash in the target', async () => {
    const root = await vaultWithTable()
    const rel = 'inbox/Table.md'
    const info = await stat(path.join(root, rel))
    await mkdir(path.join(root, '.zennotes'), { recursive: true })
    await writeFile(
      path.join(root, '.zennotes', 'note-meta-cache-v1.json'),
      `${JSON.stringify({
        version: 3,
        preambleFolder: 'typst',
        entries: [
          {
            path: rel,
            mtimeMs: info.mtimeMs,
            size: info.size,
            meta: {
              path: rel,
              title: 'Table',
              folder: 'inbox',
              siblingOrder: 0,
              createdAt: info.birthtimeMs || info.ctimeMs,
              updatedAt: info.mtimeMs,
              size: info.size,
              tags: [],
              wikilinks: ['C\\', 'pic.png\\'],
              assetEmbeds: [],
              hasAttachments: false,
              excerpt: ''
            }
          }
        ]
      })}\n`,
      'utf8'
    )
    invalidateNoteMetaCache(root)
    const note = (await listNotes(root)).find((n) => n.path === rel)
    expect(note?.wikilinks).toEqual(['C'])
  })
})

describe('moveFolder: a whole folder to the Archive and back (#1188)', () => {
  const put = async (root: string, rel: string, body: string): Promise<void> => {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true })
    await writeFile(path.join(root, rel), body, 'utf8')
  }
  const read = (root: string, rel: string): Promise<string | null> =>
    readFile(path.join(root, rel), 'utf8').catch(() => null)

  it.each([
    ['inbox', 'inbox/'],
    ['root', '']
  ] as const)('carries the files, comments and settings (%s)', async (primaryNotesLocation, prefix) => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'zennotes-move-folder-'))
    await setVaultSettings(root, {
      ...(await getVaultSettings(root)),
      primaryNotesLocation,
      systemFolderPaths: { archive: 'Old' },
      folderIcons: { 'inbox:Work': 'star' } as never,
      tasks: { excludedFolders: [`${prefix}Work/Sub`] } as never
    })
    await put(root, `${prefix}Work/Plan.md`, 'plan')
    await put(root, `${prefix}Work/Sub/pic.png`, 'png')
    await put(root, `.zennotes/comments/${prefix}Work/Plan.md.comments.json`, 'c')

    expect(await moveFolder(root, 'inbox', 'Work', 'archive')).toEqual([
      { from: `${prefix}Work`, to: 'Old/Work', directory: true }
    ])
    expect(await read(root, 'Old/Work/Plan.md')).toBe('plan')
    expect(await read(root, 'Old/Work/Sub/pic.png')).toBe('png')
    expect(await read(root, '.zennotes/comments/Old/Work/Plan.md.comments.json')).toBe('c')
    expect(await read(root, `${prefix}Work/Plan.md`)).toBeNull()
    const archived = await getVaultSettings(root)
    expect(archived.folderIcons).toEqual({ 'archive:Work': 'star' })
    expect(archived.tasks?.excludedFolders).toEqual(['Old/Work/Sub'])

    await moveFolder(root, 'archive', 'Work', 'inbox')
    expect(await read(root, `${prefix}Work/Plan.md`)).toBe('plan')
    expect((await getVaultSettings(root)).folderIcons).toEqual({ 'inbox:Work': 'star' })
  })

  it('merges with notes archived earlier, replacing none', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'zennotes-move-folder-merge-'))
    await put(root, 'inbox/Work/Plan.md', 'live')
    await put(root, 'inbox/Work/New.md', 'new')
    await put(root, 'archive/Work/Plan.md', 'old')
    await moveFolder(root, 'inbox', 'Work', 'archive')
    expect(await read(root, 'archive/Work/Plan.md')).toBe('old')
    expect(await read(root, 'archive/Work/Plan 2.md')).toBe('live')
    expect(await read(root, 'archive/Work/New.md')).toBe('new')
    await expect(readdir(path.join(root, 'inbox/Work'))).rejects.toThrow()
  })

  it('refuses the top folder, other areas, an escape and a reserved name', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'zennotes-move-folder-refuse-'))
    await setVaultSettings(root, { ...(await getVaultSettings(root)), primaryNotesLocation: 'root' })
    await put(root, 'archive/quick/A.md', 'a')
    await put(root, 'Work/A.md', 'a')
    await expect(moveFolder(root, 'inbox', '', 'archive')).rejects.toThrow('top-level')
    await expect(moveFolder(root, 'inbox', 'Work', 'trash')).rejects.toThrow('only move between')
    await expect(moveFolder(root, 'inbox', '../out', 'archive')).rejects.toThrow()
    await expect(moveFolder(root, 'archive', 'quick', 'inbox')).rejects.toThrow('reserved name')
    await expect(moveFolder(root, 'inbox', 'archive/quick', 'archive')).rejects.toThrow('reserved name')
    expect(await read(root, 'archive/quick/A.md')).toBe('a')
  })
})
