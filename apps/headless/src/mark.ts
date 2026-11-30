import { promises as fs } from 'node:fs'
import path from 'node:path'
import { COMMAND_LINE_MARK } from '@zennotes/cloud-node/cloud-sync-hosts'
import { CliError, EXIT } from './errors'

/**
 * The mark this client leaves in a folder when it links it.
 *
 * To the sync engine a folder is whatever is at a path. On a machine nobody
 * is looking at, what is at the path can stop being the folder that was
 * linked: a disk that is not mounted leaves an empty folder where the notes
 * were, and a restore can put a different folder there. To the engine either
 * one is every note deleted, and it would delete them from Cloud and then
 * from every other device.
 *
 * So the client writes one small file into the folder at `link`, and before
 * the engine reads or writes anything in the folder, the file has to be
 * there and name the vault the folder is linked to. An empty mount point
 * does not have it. A folder swapped for another does not have it. Deleting
 * notes, all of them even, leaves it where it is, and that syncs as the
 * deletion it is.
 *
 * It lives under `.zennotes`, where the engine syncs only the files it knows
 * by name, so it never leaves the machine it was written on.
 */
export const MARK_PATH = COMMAND_LINE_MARK

const ABOUT =
  'zn-cloud left this file here when it linked this folder to a ZenNotes Cloud vault. ' +
  'It never syncs. zn-cloud will not sync a folder without it: that is how it tells ' +
  'this folder from an empty one left by a disk that is not mounted.'

export interface FolderMark {
  vault_id: string
  linked_at: string
}

function markFile(root: string): string {
  return path.join(root, ...MARK_PATH.split('/'))
}

export async function writeMark(root: string, mark: FolderMark): Promise<void> {
  const file = markFile(root)
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  try {
    await fs.writeFile(temporary, `${JSON.stringify({ about: ABOUT, ...mark }, null, 2)}\n`, 'utf8')
    await fs.rename(temporary, file)
  } catch (error) {
    await fs.rm(temporary, { force: true })
    throw error
  }
}

export async function removeMark(root: string): Promise<void> {
  await fs.rm(markFile(root), { force: true }).catch(() => undefined)
}

/** The mark in a folder: what it says, `null` when there is none, `'unreadable'` when it is damaged. */
export async function readMark(root: string): Promise<FolderMark | null | 'unreadable'> {
  let raw: string
  try {
    raw = await fs.readFile(markFile(root), 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    return 'unreadable'
  }
  try {
    const parsed = JSON.parse(raw) as Partial<FolderMark> | null
    if (parsed && typeof parsed.vault_id === 'string' && parsed.vault_id) {
      return {
        vault_id: parsed.vault_id,
        linked_at: typeof parsed.linked_at === 'string' ? parsed.linked_at : ''
      }
    }
    return 'unreadable'
  } catch {
    return 'unreadable'
  }
}

/**
 * Refuse a folder that is not the one that was linked. Cheap enough to ask
 * before every single thing the engine does in the folder, which is how it
 * is used: a disk can go away in the middle of a run.
 */
export async function requireMark(root: string, vaultId: string): Promise<void> {
  const mark = await readMark(root)
  if (mark !== null && mark !== 'unreadable' && mark.vault_id === vaultId) return

  const exists = await fs.stat(root).then(
    (found) => found.isDirectory(),
    () => false
  )
  if (!exists) {
    throw new CliError(
      'NO_FOLDER',
      `${root} is not there. If it is on a disk that is not mounted, mount it and run this ` +
        'again. Nothing was changed in Cloud.',
      EXIT.refused
    )
  }
  const startOver =
    'If the folder was replaced or the mark removed, start the folder over: run zn-cloud ' +
    'unlink, then zn-cloud link. That deletes nothing; files that differ wait for a decision.'
  if (mark !== null && mark !== 'unreadable') {
    throw new CliError(
      'FOLDER_NOT_MARKED',
      `${root} carries the mark of a different Cloud vault than the one it is linked to, so ` +
        `it is not the folder that was linked. Nothing was changed. ${startOver}`,
      EXIT.refused
    )
  }
  throw new CliError(
    'FOLDER_NOT_MARKED',
    `${root} does not have the mark zn-cloud left in it when it was linked (${MARK_PATH}). ` +
      'An empty folder left by a disk that is not mounted looks like this, and syncing it ' +
      'would delete the vault everywhere, so nothing was changed. If the folder is on a disk ' +
      `that is not mounted, mount it and run this again. ${startOver}`,
    EXIT.refused
  )
}

/**
 * The same folder, with the mark asked for before each thing done in it.
 * Every way the engine reaches the folder goes through its repository, so
 * every way is covered: the scan a run plans from, and each write a pull
 * makes.
 */
export function behindTheMark<Repository extends object>(
  repository: Repository,
  check: () => Promise<void>
): Repository {
  return new Proxy(repository, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown
      if (typeof value !== 'function') return value
      return async (...args: unknown[]) => {
        await check()
        return (value as (...rest: unknown[]) => unknown).apply(target, args)
      }
    }
  })
}
