import { describe, expect, it } from 'vitest'
import type { VaultSettings } from '@shared/ipc'
import { oneLineNotePath, oneLineNotes } from './one-line'

const at = (patch: Partial<VaultSettings>): VaultSettings => patch as VaultSettings

describe('where the year notes live', () => {
  it('follows the notes area, wherever it is mapped', () => {
    expect(oneLineNotePath(2026, at({ primaryNotesLocation: 'inbox' }))).toBe(
      'inbox/One line a day/2026.md'
    )
    expect(oneLineNotePath(2026, at({ primaryNotesLocation: 'root' }))).toBe(
      'One line a day/2026.md'
    )
    expect(
      oneLineNotePath(
        2026,
        at({ primaryNotesLocation: 'inbox', systemFolderPaths: { inbox: 'Notes' } })
      )
    ).toBe('Notes/One line a day/2026.md')
  })

  it('finds only the year notes', () => {
    const notes = [
      { path: 'inbox/One Line a Day/2025.md' },
      { path: 'inbox/One line a day/2026.md' },
      { path: 'inbox/One line a day/ideas.md' },
      { path: 'inbox/One line a day/old/2024.md' },
      { path: 'inbox/2023.md' }
    ]
    expect(oneLineNotes(notes, at({ primaryNotesLocation: 'inbox' })).map((n) => n.year)).toEqual([
      2025, 2026
    ])
  })
})
