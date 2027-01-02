/**
 * Open a database with the cursor on one record. The tab may not be drawn yet
 * when the jump is asked for, so the request waits here until the grid (or the
 * board) that shows the database takes it.
 */
import { useEffect, useRef } from 'react'
import { databaseTabPath } from '@shared/databases'
import { useStore } from '../store'

const JUMP_EVENT = 'zen:database-record-jump'
let pending: { csvPath: string; rowId: string } | null = null

export async function openDatabaseAtRecord(csvPath: string, rowId: string): Promise<void> {
  pending = { csvPath, rowId }
  const { databases, openDatabase, openNoteInPane, activePaneId } = useStore.getState()
  const loaded = databases[csvPath]
  // Opening reads the file again, and an edit made a moment ago is not in it yet.
  if (loaded && !loaded.linkedOnly) await openNoteInPane(activePaneId, databaseTabPath(csvPath))
  else await openDatabase(csvPath)
  if (!useStore.getState().databases[csvPath]) pending = null
  // Already on screen: nothing is drawn anew, so say it.
  window.dispatchEvent(new Event(JUMP_EVENT))
}

/** Take jumps to `csvPath` while `isActive`. */
export function useRecordJump(csvPath: string, isActive: boolean, go: (rowId: string) => void): void {
  const latest = useRef(go)
  latest.current = go
  useEffect(() => {
    if (!isActive) return
    const take = (): void => {
      if (pending?.csvPath !== csvPath) return
      const { rowId } = pending
      pending = null
      latest.current(rowId)
    }
    take()
    window.addEventListener(JUMP_EVENT, take)
    return () => window.removeEventListener(JUMP_EVENT, take)
  }, [csvPath, isActive])
}
