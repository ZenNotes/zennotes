/**
 * Open every folded callout in a rendered note before the export prints: paper
 * cannot be clicked, so a folded one would lose its text. Call before waiting
 * for images, since the ones inside load only once they show (#853).
 */
export function openExportCallouts(root: ParentNode): void {
  for (const callout of Array.from(root.querySelectorAll<HTMLDetailsElement>('details.callout'))) {
    callout.open = true
  }
}
