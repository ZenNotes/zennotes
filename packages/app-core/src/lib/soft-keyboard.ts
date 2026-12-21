/** The tallest the page has been at its current width: its height with no keyboard. */
export interface FullPage {
  width: number
  height: number
}

/** A keyboard covers more than this; a browser's own bars cover less. */
const KEYBOARD_MIN = 150

/**
 * Say when a phone's keyboard is put away. Android can do that and leave the
 * field focused: no blur says so, only the page getting its full height back.
 * It is the full height that counts, since a keyboard sliding in reports
 * shorter pages than it settles on.
 *
 * Leaving the app takes the keyboard down too, and coming back shows the page
 * at its full height before the keyboard returns. That is nobody putting it
 * away, so it is forgotten until it is seen up again.
 *
 * `full` outlives one watch: a new one may start with the keyboard already up.
 */
export function watchSoftKeyboard(win: Window, full: FullPage, onPutAway: () => void): () => void {
  const viewport = win.visualViewport
  if (!viewport) return () => {}
  let up = false
  const measure = (): void => {
    const { width, height } = viewport
    // A turned phone is another page.
    if (width !== full.width) Object.assign(full, { width, height })
    else if (height > full.height) full.height = height
    const covered = height < full.height - KEYBOARD_MIN
    const putAway = up && !covered
    up = covered
    if (putAway && win.document.hasFocus()) onPutAway()
  }
  const forget = (): void => {
    up = false
  }
  measure()
  viewport.addEventListener('resize', measure)
  win.document.addEventListener('visibilitychange', forget)
  win.addEventListener('blur', forget)
  return () => {
    viewport.removeEventListener('resize', measure)
    win.document.removeEventListener('visibilitychange', forget)
    win.removeEventListener('blur', forget)
  }
}
