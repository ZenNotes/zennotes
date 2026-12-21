import { Decoration, WidgetType } from '@codemirror/view'

/** One folded source character: invisible, as wide as the font draws it. */
class TaskSourceWidget extends WidgetType {
  constructor(private readonly char: string) {
    super()
  }

  eq(other: TaskSourceWidget): boolean {
    return this.char === other.char
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.dataset.taskSource = this.char
    span.setAttribute('aria-hidden', 'true')
    return span
  }
}

/**
 * Folds a task's source one character at a time.
 *
 * Moving up or down hit-tests the destination row while it is still folded, and
 * CodeMirror only ever resolves a widget to its start or its end. One widget
 * over `[ ]` therefore pushed the caret off its middle columns, left or right,
 * whichever edge was nearer (#1177). A widget per character leaves an edge at
 * every column.
 */
export function foldTaskSource(
  from: number,
  text: string
): Array<{ from: number; to: number; deco: Decoration }> {
  return [...text].map((char, i) => ({
    from: from + i,
    to: from + i + 1,
    deco: Decoration.replace({ widget: new TaskSourceWidget(char) })
  }))
}

/** The same for a three-character state marker, with `widget` drawn over its
 *  state character. The widget reserves only that character's width. */
export function foldTaskMarker(
  from: number,
  marker: string,
  widget: WidgetType
): Array<{ from: number; to: number; deco: Decoration }> {
  const [open, , close] = foldTaskSource(from, marker)
  return [open, { from: from + 1, to: from + 2, deco: Decoration.replace({ widget }) }, close]
}
