import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomInt } from 'node:crypto'
import { renameWithRetry } from '@zennotes/cloud-node/atomic-write'
import { isEphemeralRoot } from './ephemeral-vaults'

const metadataDirectory = '.zennotes/note-metadata'
const metadataSuffix = '.metadata.json'

export function noteMetadataRoot(root: string): string {
  return path.resolve(root, metadataDirectory)
}

export async function noteMetadataPath(
  root: string,
  rel: string,
  directory = false,
): Promise<string> {
  const base = noteMetadataRoot(root)
  const target = path.resolve(base, rel + (directory ? '' : metadataSuffix))
  if (target === base || !target.startsWith(base + path.sep))
    throw new Error('Path escapes note metadata')
  // Metadata is app-owned. A sidecar link must never redirect a save outside
  // the vault, even when the Markdown itself is intentionally symlinked.
  let current = path.resolve(root)
  for (const part of path.relative(current, target).split(path.sep)) {
    current = path.join(current, part)
    try {
      if ((await fs.lstat(current)).isSymbolicLink())
        throw new Error('Symlinked note metadata is not supported')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') break
      throw error
    }
  }
  return target
}

async function readCreationMetadata(abs: string): Promise<number | null> {
  let raw: string
  try {
    raw = await fs.readFile(abs, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  let value: { version?: unknown; createdAt?: unknown }
  try {
    value = JSON.parse(raw)
  } catch {
    throw new Error(`Invalid note creation metadata: ${abs}`)
  }
  if (
    raw.length > 4096 ||
    value?.version !== 1 ||
    typeof value.createdAt !== 'number' ||
    !Number.isSafeInteger(value.createdAt) ||
    value.createdAt <= 0 ||
    value.createdAt > 8640000000000000
  )
    throw new Error(`Invalid note creation metadata: ${abs}`)
  return value.createdAt
}

export async function readNoteCreatedAt(
  root: string,
  rel: string,
  fallback: number,
): Promise<number> {
  try {
    return (
      (await readCreationMetadata(await noteMetadataPath(root, rel))) ??
      fallback
    )
  } catch {
    // Corrupt optional metadata must not hide the user's Markdown. Saves are
    // stricter, so they cannot silently discard a date that needs repair.
    return fallback
  }
}

/** Record a created date a note brought with it, from an import. */
export async function writeNoteCreatedAt(
  root: string,
  rel: string,
  createdAt: number,
): Promise<void> {
  if (!/\.(md|excalidraw)$/i.test(rel)) return
  const metadata = await noteMetadataPath(root, rel)
  await fs.mkdir(path.dirname(metadata), { recursive: true })
  await fs.writeFile(
    metadata,
    JSON.stringify({ version: 1, createdAt: Math.trunc(createdAt) }) + '\n',
  )
}

export async function prepareNoteCreation(
  root: string,
  rel: string,
): Promise<void> {
  if (
    rel.replaceAll('\\', '/').startsWith('.zennotes/') ||
    !/\.(md|excalidraw)$/i.test(rel)
  )
    return
  const abs = path.resolve(root, rel)
  if (!abs.startsWith(path.resolve(root) + path.sep))
    throw new Error('Path escapes vault')
  const metadata = await noteMetadataPath(root, rel)
  // Stat before reading metadata: a concurrent writer publishes the original
  // date before replacing the inode, so observing the new inode is safe.
  const previous = await fs.stat(abs).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!previous) {
    await startNoteCreation(root, rel)
    return
  }
  if ((await readCreationMetadata(metadata)) !== null) return
  const createdAt = Math.trunc(previous.birthtimeMs || previous.ctimeMs)
  await publishCreationMetadata(metadata, createdAt, previous.mode & 0o777)
}

/**
 * Record now as the creation date of a note this app is about to create,
 * replacing any record an earlier note of the same name left behind.
 *
 * A new note cannot leave its date to the file's birthtime. On NTFS, a file
 * created or renamed into a name that was deleted within the last 15 seconds
 * gets the deleted file's birthtime back (file system tunneling), so a note
 * deleted and made again under the same name showed the old note's date, and
 * its first save wrote that date into this record for good. A note created
 * outside the app still falls back to birthtime; there is nothing to record
 * for it.
 */
export async function startNoteCreation(root: string, rel: string): Promise<void> {
  if (isEphemeralRoot(root)) return
  if (
    rel.replaceAll('\\', '/').startsWith('.zennotes/') ||
    !/\.(md|excalidraw)$/i.test(rel)
  )
    return
  await publishCreationMetadata(await noteMetadataPath(root, rel), Date.now())
}

async function publishCreationMetadata(
  metadata: string,
  createdAt: number,
  mode?: number,
): Promise<void> {
  await fs.mkdir(path.dirname(metadata), { recursive: true })
  const temporary = `${metadata}.${process.pid}.${Date.now()}${String(randomInt(1000000)).padStart(6, '0')}.tmp`
  try {
    const file = await fs.open(temporary, 'wx', mode)
    try {
      await file.writeFile(
        JSON.stringify({ version: 1, createdAt: Math.trunc(createdAt) }) + '\n',
      )
      await file.sync()
    } finally {
      await file.close()
    }
    await renameWithRetry(temporary, metadata)
  } finally {
    await fs.rm(temporary, { force: true })
  }
}

export async function removeNoteCreation(
  root: string,
  rel: string,
  directory = false,
): Promise<void> {
  await fs.rm(await noteMetadataPath(root, rel, directory), {
    force: true,
    recursive: directory,
  })
}
