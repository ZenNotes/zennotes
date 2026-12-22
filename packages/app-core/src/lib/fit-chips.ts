/**
 * How many chips of the given widths fit in one line of `available` pixels.
 * When not all do, `more` is what the "+N" chip that stands for the rest takes,
 * and one chip always shows: a line of only "+4" names nothing.
 */
export function fitChips(
  widths: readonly number[],
  available: number,
  gap: number,
  more: number
): number {
  const total = widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, widths.length - 1)
  if (total <= available) return widths.length
  let used = more
  let count = 0
  for (const width of widths) {
    used += width + gap
    if (used > available) break
    count += 1
  }
  return Math.max(Math.min(1, widths.length), count)
}
