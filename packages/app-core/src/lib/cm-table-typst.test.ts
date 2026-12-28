// @vitest-environment jsdom

import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { forceParsing } from '@codemirror/language'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MathRenderer } from '@shared/app-config'
import { mathRenderExtension } from './cm-math-render'
import { tablePlugin } from './cm-table'
import { setMarkdownMathRenderer } from './markdown-settings'
import { useStore } from '../store'

/** Stands in for the WASM compiler. The SVG it answers with names the source it
 *  was given, so a test can tell which formula, and which preamble, it shows. */
const compile = vi.hoisted(() => vi.fn<(options: { mainContent: string }) => Promise<string>>())
vi.mock('@myriaddreamin/typst.ts', () => ({
  $typst: {
    setCompilerInitOptions: () => {},
    setRendererInitOptions: () => {},
    svg: compile
  },
  initOptions: { disableDefaultFontAssets: () => null, loadFonts: () => null }
}))

const svgFor = (mainContent: string): string => {
  const [, , ...lines] = mainContent.split('\n')
  return `<svg viewBox="0 0 22 11"><desc>${lines.join(' ; ')}</desc></svg>`
}

const tableWith = (cell: string): string => `| Formula |\n| --- |\n| ${cell} |\n\nAfter.`

let view: EditorView | null = null
const math = new Compartment()

function mount(cell: string, renderer: MathRenderer = 'typst', preamble = ''): HTMLElement {
  setMarkdownMathRenderer(renderer)
  const doc = tableWith(cell)
  const parent = document.createElement('div')
  document.body.append(parent)
  view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        markdown({ base: markdownLanguage }),
        tablePlugin,
        math.of(mathRenderExtension(renderer, preamble))
      ]
    })
  })
  forceParsing(view, doc.length, 5000)
  return view.dom.querySelector<HTMLElement>('[data-row="0"][data-col="0"]')!
}

const reconfigure = (renderer: MathRenderer, preamble = ''): void =>
  view!.dispatch({ effects: math.reconfigure(mathRenderExtension(renderer, preamble)) })

const shown = (cell: HTMLElement): string[] =>
  Array.from(cell.querySelectorAll('.zen-typst-math > svg desc')).map((d) => d.textContent ?? '')

describe('Typst math in table cells', () => {
  beforeEach(() => {
    compile.mockReset()
    compile.mockImplementation(async ({ mainContent }) => svgFor(mainContent))
  })

  afterEach(() => {
    view?.dom.parentElement?.remove()
    view?.destroy()
    view = null
    setMarkdownMathRenderer('katex')
  })

  it('typesets inline and display formulas', async () => {
    const inline = mount('$P(A \\| B)$ and $a_1$')
    await vi.waitFor(() => expect(shown(inline)).toEqual(['$P(A | B)$', '$a_1$']))
    view!.destroy()

    const display = mount('$$sum_i x_i$$')
    await vi.waitFor(() => expect(shown(display)).toEqual(['$ sum_i x_i $']))
  })

  it('has CodeMirror measure again once a formula is drawn', async () => {
    let finish: (svg: string) => void = () => {}
    compile.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    const cell = mount('$measured$')
    await vi.waitFor(() => expect(compile).toHaveBeenCalled())
    const measure = vi.spyOn(view!, 'requestMeasure')
    finish(svgFor('\n\n$measured$'))
    await vi.waitFor(() => expect(shown(cell)).toEqual(['$measured$']))
    await vi.waitFor(() => expect(measure).toHaveBeenCalled())
  })

  it('leaves a cell that went into editing alone when its formula arrives late', async () => {
    let finish: (svg: string) => void = () => {}
    compile.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    const cell = mount('$late_0$')
    await vi.waitFor(() => expect(compile).toHaveBeenCalled())
    cell.focus()
    finish(svgFor('\n\n$late_0$'))
    await new Promise((resolve) => setTimeout(resolve))
    expect(cell.querySelector('svg')).toBeNull()
    expect(cell.textContent).toBe('$late_0$')
  })

  it('shows what the cell says after an edit, not the formula it replaced', async () => {
    const wasVim = useStore.getState().vimMode
    useStore.setState({ vimMode: false })
    try {
      const finish: Array<() => void> = []
      compile.mockImplementation(
        ({ mainContent }) =>
          new Promise((resolve) => finish.push(() => resolve(svgFor(mainContent))))
      )
      const cell = mount('$old_0$')
      await vi.waitFor(() => expect(finish).toHaveLength(1))
      cell.focus()
      cell.textContent = '$new_0$'
      cell.dispatchEvent(new Event('input', { bubbles: true }))
      cell.dispatchEvent(new FocusEvent('blur'))
      finish[0]()
      await vi.waitFor(() => expect(finish).toHaveLength(2))
      expect(shown(cell)).toEqual([])
      finish[1]()
      await vi.waitFor(() => expect(shown(cell)).toEqual(['$new_0$']))
    } finally {
      useStore.setState({ vimMode: wasVim })
    }
  })

  it('compiles against the preamble of the note, and again when it changes', async () => {
    const cell = mount('$v$', 'typst', '#let v = $bold(v)$')
    await vi.waitFor(() => expect(shown(cell)).toEqual(['#let v = $bold(v)$ ; $v$']))
    reconfigure('typst', '#let v = $arrow(v)$')
    await vi.waitFor(() => expect(shown(cell)).toEqual(['#let v = $arrow(v)$ ; $v$']))
  })

  it('drops the error of a formula that a new preamble makes valid', async () => {
    compile.mockImplementation(async ({ mainContent }) => {
      if (!mainContent.includes('#let')) throw new Error('unknown variable: vv')
      return svgFor(mainContent)
    })
    const cell = mount('$vv$')
    const formula = cell.querySelector('.zen-typst-math')!
    await vi.waitFor(() => expect(formula.classList.contains('zen-typst-error')).toBe(true))
    expect(formula.getAttribute('title')).toContain('unknown variable')
    reconfigure('typst', '#let vv = $v$')
    await vi.waitFor(() => expect(shown(cell)).toHaveLength(1))
    expect(formula.classList.contains('zen-typst-error')).toBe(false)
    expect(formula.hasAttribute('title')).toBe(false)
  })

  it('redraws the cells of an open note when the engine is switched', async () => {
    const cell = mount('$q$', 'katex')
    const katexHtml = cell.innerHTML
    expect(cell.querySelector('.katex')).not.toBeNull()
    reconfigure('typst')
    await vi.waitFor(() => expect(shown(cell)).toEqual(['$q$']))
    expect(cell.querySelector('.katex')).toBeNull()
    reconfigure('katex')
    expect(cell.innerHTML).toBe(katexHtml)
  })

  it('leaves a drawn formula in place when the note list changes', async () => {
    const cell = mount('$kept$ ![[picture.png]]')
    await vi.waitFor(() => expect(shown(cell)).toEqual(['$kept$']))
    const drawn = cell.querySelector('svg')
    useStore.setState({ notes: [...useStore.getState().notes] })
    expect(cell.querySelector('svg')).toBe(drawn)
  })

  it('never compiles for KaTeX', async () => {
    const cell = mount('$x^2$', 'katex')
    await new Promise((resolve) => setTimeout(resolve))
    expect(cell.querySelector('.katex')).not.toBeNull()
    expect(compile).not.toHaveBeenCalled()
  })
})
