import { useState } from 'react'
import type { NoteContent } from '@shared/ipc'
import { useStore } from '../store'
import {
  backlinkCountLabel,
  selectedWordCountLabel,
  useNoteStats,
  wordCountLabel
} from '../lib/note-stats'
import { WordCountText } from './WordCountText'

/**
 * The word count at the end of the note header in the minimal interface,
 * where the status bar's other figures wait behind a hover or keyboard focus.
 */
export function NoteStatsLabel({
  note,
  active
}: {
  note: NoteContent
  /** The cursor position and the selection belong to the active pane only. */
  active: boolean
}): JSX.Element {
  const { words, characters, minutes, backlinks } = useNoteStats(note)
  const selectedWords = useStore((s) => (active ? s.editorSelectionWords : null))
  const [open, setOpen] = useState(false)
  const wordsLabel =
    selectedWords === null ? wordCountLabel(words) : selectedWordCountLabel(selectedWords, words)
  return (
    <div
      data-note-stats
      tabIndex={0}
      aria-label={`${wordsLabel}, ${backlinkCountLabel(backlinks)}, ${characters.toLocaleString()} characters, ${minutes} min read`}
      className="no-drag relative shrink-0 cursor-default whitespace-nowrap rounded text-xs text-ink-500 outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      <WordCountText words={words} selected={selectedWords} />
      {open && (
        <div
          className="pointer-events-none absolute right-0 top-full z-30 mt-1.5 flex flex-col gap-1 rounded-md border border-paper-300 bg-paper-50 px-2.5 py-2 text-ink-700 shadow-panel"
        >
          <span>{backlinkCountLabel(backlinks)}</span>
          <span>{characters.toLocaleString()} characters</span>
          <span>{minutes} min read</span>
          {active && <CursorPosition />}
        </div>
      )}
    </div>
  )
}

function CursorPosition(): JSX.Element | null {
  const position = useStore((s) => s.editorCursorPosition)
  if (!position) return null
  return (
    <span className="tabular-nums">
      Ln {position.line}, Col {position.column}
    </span>
  )
}
