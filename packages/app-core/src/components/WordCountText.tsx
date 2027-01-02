import { selectedWordCountLabel, wordCountLabel } from '../lib/note-stats'

/**
 * "340 words", or "12 of 340 words" while part of the note is selected.
 *
 * It keeps the room its longest text needs. Without that, every start and end
 * of a selection moved what stands to the left of it, and in a narrow pane of
 * the minimal interface the note tools wrapped onto one more row, which pushed
 * the note down under the pointer that was selecting it.
 *
 * The status bar has no such room to spare in a window under the xl width:
 * there the reserve pushed the cursor position out of the window. `overlap`
 * keeps only the total's room at those widths, and the longer text runs to the
 * left, over the figure before it, which the bar hides meanwhile.
 */
export function WordCountText({
  words,
  selected,
  overlap = false
}: {
  words: number
  selected: number | null
  overlap?: boolean
}): JSX.Element {
  return (
    <span
      data-word-count
      data-total={wordCountLabel(words)}
      data-widest={selectedWordCountLabel(words, words)}
      className={`inline-grid justify-items-end whitespace-nowrap tabular-nums before:invisible before:col-start-1 before:row-start-1 ${
        overlap
          ? 'before:content-[attr(data-total)] xl:before:content-[attr(data-widest)]'
          : 'before:content-[attr(data-widest)]'
      }`}
    >
      <span className="col-start-1 row-start-1 flex w-0 justify-end">
        {selected === null ? wordCountLabel(words) : selectedWordCountLabel(selected, words)}
      </span>
    </span>
  )
}
