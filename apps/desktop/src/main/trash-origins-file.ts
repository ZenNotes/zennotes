import { promises as fs } from 'node:fs'
import path from 'node:path'
import { writeFileAtomic } from '@zennotes/cloud-node/atomic-write'
import {
  TRASH_ORIGINS_PATH,
  parseTrashOrigins,
  serializeTrashOrigins,
  type TrashOrigins
} from '@shared/trash-origins'

/**
 * The trash origins record on disk, for the desktop app and for its command
 * line and MCP server, which share this file. What the record means is in
 * shared-domain's trash-origins.ts.
 *
 * It is a convenience over the move it describes: reading a record that is
 * missing or damaged gives an empty one, and failing to write it is logged
 * and never fails the trash, restore or delete it came with.
 */
function recordPath(root: string): string {
  return path.join(root, ...TRASH_ORIGINS_PATH.split('/'))
}

export async function readTrashOrigins(root: string): Promise<TrashOrigins> {
  try {
    return parseTrashOrigins(await fs.readFile(recordPath(root), 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('[zen] trash origins unreadable', error)
    }
    return {}
  }
}

export async function updateTrashOrigins(
  root: string,
  change: (origins: TrashOrigins) => TrashOrigins
): Promise<void> {
  try {
    const origins = await readTrashOrigins(root)
    const next = change(origins)
    if (next === origins) return
    const file = recordPath(root)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await writeFileAtomic(file, serializeTrashOrigins(next))
  } catch (error) {
    console.warn('[zen] trash origins not written', error)
  }
}
