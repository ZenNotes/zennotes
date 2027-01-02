import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileIdentity, isSameFile } from './same-file'

/** Whether an existing file belongs to the vault: by the path that was chosen,
 *  which may lead through a symlink out of the vault to a note the app lists,
 *  or by where its symlinks end. A path that names nothing yet does not. */
async function isExistingVaultFile(target: string, vaultRoot: string): Promise<boolean> {
  let real: string
  try {
    real = await fs.realpath(target)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw err
  }
  // By identity, not by name: the vault may be spelled another way here.
  const root = await fileIdentity(vaultRoot)
  for (let at of [path.resolve(target), real]) {
    while (at !== path.dirname(at)) {
      at = path.dirname(at)
      if (isSameFile(await fileIdentity(at), root)) return true
    }
  }
  return false
}

/**
 * Write a note's Markdown to the path the save dialog returned, and say where
 * it landed (#1216).
 *
 * Two files are never replaced, whatever the dialog was told:
 *
 * - One that already exists in the vault, the exported note included. An
 *   export goes around the editor, so a replaced note would be gone with no
 *   trash and no undo. A new name inside the vault is fine.
 * - One the dialog did not ask about. The `.md` is added here when the typed
 *   name lacks it, and only the bare name was checked for a file in the way.
 *
 * `vaultRoot` is null for a server vault, which has no files on this machine.
 */
export async function writeMarkdownExport(
  chosenPath: string,
  data: string | Buffer,
  vaultRoot: string | null
): Promise<string> {
  const named = /\.md$/i.test(chosenPath)
  const targetPath = named ? chosenPath : `${chosenPath}.md`
  if (vaultRoot && (await isExistingVaultFile(targetPath, vaultRoot))) {
    throw new Error(
      'Exporting does not replace a file in your vault. Choose another name or folder.'
    )
  }
  await fs.mkdir(path.dirname(targetPath), { recursive: true })
  try {
    await fs.writeFile(targetPath, data, { flag: named ? 'w' : 'wx' })
  } catch (err) {
    if (!named && (err as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(`${path.basename(targetPath)} already exists there. Choose another name.`)
    }
    throw err
  }
  return targetPath
}
