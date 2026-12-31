import { useMemo } from 'react'
import type { NoteContent, NoteMeta } from '@shared/ipc'
import { useStore } from '../store'
import { backlinksForNote } from './wikilinks'
import { countWords } from './word-count'

export interface NoteStats {
  words: number
  characters: number
  minutes: number
  backlinks: number
}

/** What the status bar and the minimal note header say about a note. */
export function useNoteStats(note: NoteContent | null): NoteStats {
  const notes = useStore((s) => s.notes)

  const { words, characters, minutes } = useMemo(() => {
    const body = note?.body ?? ''
    const w = countWords(body)
    return { words: w, characters: body.length, minutes: Math.max(1, Math.round(w / 200)) }
  }, [note?.body])

  // Backlinks depend only on the active note's *path* and the vault's
  // wikilink metadata, never on the note body. backlinksForNote resolves the
  // vault's links once per notes array, so a note switch is a map lookup
  // (#880). Keying the memo on `note.path` (instead of the whole `note`
  // object, which changes on every keystroke) keeps even that lookup off the
  // typing hot path while producing an identical count.
  const backlinks = useMemo(() => {
    if (!note) return 0
    return backlinksForNote(notes as NoteMeta[], note).length
  }, [note?.path, notes])

  return { words, characters, minutes, backlinks }
}

export function wordCountLabel(words: number): string {
  return `${words.toLocaleString()} ${words === 1 ? 'word' : 'words'}`
}

/** The word count while part of the note is selected: the selection's share of the total. */
export function selectedWordCountLabel(selected: number, words: number): string {
  return `${selected.toLocaleString()} of ${wordCountLabel(words)}`
}

export function backlinkCountLabel(backlinks: number): string {
  return `${backlinks} ${backlinks === 1 ? 'backlink' : 'backlinks'}`
}
