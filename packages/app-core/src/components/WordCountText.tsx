import { selectedWordCountLabel, wordCountLabel } from '../lib/note-stats'

/**
 * "340 words", or "12 of 340 words" while part of the note is selected.
 *
 * It always keeps the room its longest text needs. Without that, every start
 * and end of a selection moved what stands to the left of it, and in a narrow
 * pane of the minimal interface the note tools wrapped onto one more row,
 * which pushed the note down under the pointer that was selecting it.
 */
export function WordCountText({
  words,
  selected
}: {
  words: number
  selected: number | null
}): JSX.Element {
  return (
    <span
      data-word-count
      data-widest={selectedWordCountLabel(words, words)}
      className="inline-grid justify-items-end whitespace-nowrap tabular-nums before:invisible before:col-start-1 before:row-start-1 before:content-[attr(data-widest)]"
    >
      <span className="col-start-1 row-start-1">
        {selected === null ? wordCountLabel(words) : selectedWordCountLabel(selected, words)}
      </span>
    </span>
  )
}
