/**
 * Edits that live outside the note's text until their field is left, such as a
 * table cell being typed in. Leaving the field writes them into the note, but
 * a closing window, or a phone putting the app away, does not leave the field
 * first: the save that runs then found nothing changed, and the typing was
 * lost. Whoever saves on the way out asks for them here first.
 */
type Commit = (staying: boolean) => void
const holders = new Set<Commit>()

/** Registers a holder of unwritten edits; returns the way to take it back. */
export function holdPendingEdits(commit: Commit): () => void {
  holders.add(commit)
  return () => {
    holders.delete(commit)
  }
}

/** Writes every held edit into its note now. One that fails keeps none of the
 *  others, or the save that follows, from running. */
export function commitPendingEdits(): void {
  commitAll(false)
}

/** The same for a save the user types on after: the field keeps its focus,
 *  caret and Vim mode where it can. */
export function commitPendingEditsInPlace(): void {
  commitAll(true)
}

function commitAll(staying: boolean): void {
  for (const commit of [...holders]) {
    try {
      commit(staying)
    } catch (error) {
      console.error('[zen] an edit could not be written to its note', error)
    }
  }
}
