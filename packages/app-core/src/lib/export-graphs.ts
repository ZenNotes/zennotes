/** The height of a picture on one exported page, as for tall diagrams (index.css). */
export const EXPORT_GRAPH_MAX_HEIGHT_PX = 8.2 * 96

/**
 * Scale a graph taller than a page down to fit one.
 *
 * JSXGraph and function-plot draw at the size their block asks for, and
 * JSXGraph lays its labels over the drawing as separate elements. Zooming the
 * element around it all shrinks lines and labels together, where a smaller
 * height alone would crop the graph. Call before the page breaks are measured.
 */
export function fitExportGraphs(root: ParentNode): void {
  for (const host of Array.from(
    root.querySelectorAll<HTMLElement>('.zen-jxg-host, .zen-function-plot-host')
  )) {
    const height = parseFloat(host.style.height)
    if (height > EXPORT_GRAPH_MAX_HEIGHT_PX) {
      host.style.setProperty('zoom', String(EXPORT_GRAPH_MAX_HEIGHT_PX / height))
    }
  }
}
