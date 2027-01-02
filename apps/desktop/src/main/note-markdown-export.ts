import { promises as fs } from 'node:fs'
import path from 'node:path'

/** Whether an existing file, with its symlinks followed, lives in the vault.
 *  A path that names nothing yet is not one. */
async function isExistingVaultFile(target: string, vaultRoot: string): Promise<boolean> {
  let real: string
  try {
    real = await fs.realpath(target)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw err
  }
  const rel = path.relative(await fs.realpath(vaultRoot), real)
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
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
