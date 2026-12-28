/**
 * Make room for list numbers in an exported page.
 *
 * A number hangs to the left of its item, right-aligned to it, as `N. `. On
 * screen it may reach past the list's own indent into the note's padding. An
 * exported page has no padding: its margins belong to the paper, and whatever
 * hangs into them is cut off, so `1.` printed as `.`. The indent grows to fit
 * the list's widest number instead. Call before the page breaks are measured,
 * since a deeper indent can wrap a line.
 */
export function fitExportListNumbers(root: ParentNode): void {
  for (const list of Array.from(root.querySelectorAll<HTMLOListElement>('ol'))) {
    const items = Array.from(list.children).filter((child) => child.tagName === 'LI').length
    if (!items) continue
    const last = list.start + items - 1
    const digits = Math.max(String(list.start).length, String(last).length)
    // `. ` after the digits. The export rule in index.css turns this into `ch`.
    list.style.setProperty('--z-export-number-chars', String(digits + 2))
  }
}
