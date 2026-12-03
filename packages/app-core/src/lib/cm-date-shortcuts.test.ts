// @vitest-environment jsdom

import { CompletionContext, type Completion } from '@codemirror/autocomplete'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { Vim, getCM, vim } from '@replit/codemirror-vim'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  dateCommandRange,
  dateShortcutSource,
  formatClockTime,
  insertPickedDateAtCursor,
  insertTodayAtCursor
} from './cm-date-shortcuts'

const promptMocks = vi.hoisted(() => ({
  promptDate: vi.fn<(options?: unknown) => Promise<string | null>>()
}))

vi.mock('./date-prompt-requests', () => ({
  promptDate: promptMocks.promptDate,
  getDatePromptRequest: () => null
}))

// jsdom has no layout; inserts scroll the caret into view, so CodeMirror
// measures text ranges on the next frame.
Object.defineProperty(Range.prototype, 'getClientRects', {
  configurable: true,
  value: () => []
})
Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
  configurable: true,
  value: () => new DOMRect()
})

const at = (h: number, m: number) => new Date(2026, 0, 1, h, m)

describe('formatClockTime', () => {
  it('formats 24-hour with zero-padding', () => {
    expect(formatClockTime(at(14, 30), '24h')).toBe('14:30')
    expect(formatClockTime(at(9, 5), '24h')).toBe('09:05')
    expect(formatClockTime(at(0, 0), '24h')).toBe('00:00')
    expect(formatClockTime(at(23, 59), '24h')).toBe('23:59')
  })

  it('formats 12-hour with AM/PM and no leading-zero hour', () => {
    expect(formatClockTime(at(14, 30), '12h')).toBe('2:30 PM')
    expect(formatClockTime(at(9, 5), '12h')).toBe('9:05 AM')
    expect(formatClockTime(at(0, 0), '12h')).toBe('12:00 AM')
    expect(formatClockTime(at(12, 0), '12h')).toBe('12:00 PM')
    expect(formatClockTime(at(23, 59), '12h')).toBe('11:59 PM')
  })
})

function optionsFor(doc: string): readonly Completion[] {
  const state = EditorState.create({ doc, selection: { anchor: doc.length } })
  const result = dateShortcutSource(new CompletionContext(state, doc.length, false))
  return result?.options ?? []
}

function labels(doc: string): string[] {
  return optionsFor(doc).map((o) => o.label)
}

function todayIso(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`
}

describe('the @ menu', () => {
  it('keeps the quick options and adds Date… at the end', () => {
    expect(labels('meet @')).toEqual(['Today', 'Yesterday', 'Tomorrow', 'Now', 'Date…'])
  })

  it('finds the calendar by date, pick or calendar, and quick options by their names', () => {
    expect(labels('meet @date')).toEqual(['Date…'])
    expect(labels('meet @cal')).toEqual(['Date…'])
    expect(labels('meet @pick')).toEqual(['Date…'])
    expect(labels('meet @tom')).toEqual(['Tomorrow'])
    expect(labels('meet @now')).toEqual(['Now'])
  })
})

describe('picking a date from the @ menu', () => {
  let view: EditorView

  beforeEach(() => {
    promptMocks.promptDate.mockReset()
  })

  afterEach(() => {
    view.destroy()
  })

  function applyDatePick(doc: string): void {
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc, selection: { anchor: doc.length } })
    })
    const context = new CompletionContext(view.state, doc.length, false)
    const result = dateShortcutSource(context)!
    const pick = result.options.find((o) => o.label === 'Date…')!
    const apply = pick.apply as (view: EditorView, c: Completion, from: number, to: number) => void
    apply(view, pick, result.from, doc.length)
  }

  it('drops the trigger, opens the calendar on today, and inserts the picked day where @ stood', async () => {
    promptMocks.promptDate.mockResolvedValue('2027-03-14')
    applyDatePick('meet @date')
    // The trigger is gone before the calendar shows, so the note never
    // carries a half-typed `@date` under the modal.
    expect(view.state.doc.toString()).toBe('meet ')
    expect(promptMocks.promptDate).toHaveBeenCalledWith({ initialDate: todayIso() })
    await vi.waitFor(() => expect(view.state.doc.toString()).toBe('meet 2027-03-14'))
    expect(view.state.selection.main.head).toBe('meet 2027-03-14'.length)
  })

  it('leaves clean text when the calendar is dismissed', async () => {
    promptMocks.promptDate.mockResolvedValue(null)
    applyDatePick('meet @da')
    expect(view.state.doc.toString()).toBe('meet ')
    await new Promise((r) => setTimeout(r, 0))
    expect(view.state.doc.toString()).toBe('meet ')
  })
})

describe('dateCommandRange (#1140)', () => {
  const state = (doc: string, anchor: number, head = anchor) =>
    EditorState.create({ doc, selection: { anchor, head } })

  it('inserts at the caret outside Vim normal mode', () => {
    expect(dateCommandRange(state('Due ', 4), false)).toEqual({ from: 4, to: 4 })
    expect(dateCommandRange(state('Due x', 4), false)).toEqual({ from: 4, to: 4 })
  })

  it('inserts after the block cursor in Vim normal mode, like p', () => {
    expect(dateCommandRange(state('Due:', 3), true)).toEqual({ from: 4, to: 4 })
  })

  it('stays put on an empty line in Vim normal mode', () => {
    expect(dateCommandRange(state('a\n\nb', 2), true)).toEqual({ from: 2, to: 2 })
  })

  it('replaces a selection', () => {
    expect(dateCommandRange(state('Due soon', 4, 8), false)).toEqual({ from: 4, to: 8 })
    expect(dateCommandRange(state('Due soon', 4, 8), true)).toEqual({ from: 4, to: 8 })
  })
})

describe(':today and :date outside Vim (#1140)', () => {
  let view: EditorView

  beforeEach(() => {
    promptMocks.promptDate.mockReset()
  })

  afterEach(() => {
    view.destroy()
  })

  function mount(doc: string, anchor = doc.length, head = anchor): void {
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc, selection: { anchor, head } })
    })
  }

  it('insertTodayAtCursor writes the given day at the caret', () => {
    mount('Due ')
    insertTodayAtCursor(view, new Date(2026, 11, 3, 23, 59))
    expect(view.state.doc.toString()).toBe('Due 2026-12-03')
    expect(view.state.selection.main.head).toBe('Due 2026-12-03'.length)
  })

  it('insertTodayAtCursor replaces a selection', () => {
    mount('Due soon', 4, 8)
    insertTodayAtCursor(view, new Date(2026, 0, 9))
    expect(view.state.doc.toString()).toBe('Due 2026-01-09')
  })

  it('insertPickedDateAtCursor changes nothing until a day is chosen', async () => {
    let resolve: (value: string | null) => void = () => {}
    promptMocks.promptDate.mockReturnValue(new Promise((r) => (resolve = r)))
    mount('Due  ok', 4)
    const done = insertPickedDateAtCursor(view)
    expect(view.state.doc.toString()).toBe('Due  ok')
    resolve('2027-05-01')
    await done
    expect(view.state.doc.toString()).toBe('Due 2027-05-01 ok')
    expect(view.state.selection.main.head).toBe('Due 2027-05-01'.length)
  })

  it('both commands and the @ calendar scroll the caret into view', async () => {
    const flags: boolean[] = []
    const listener = EditorView.updateListener.of((update) => {
      for (const tr of update.transactions) if (tr.docChanged) flags.push(tr.scrollIntoView)
    })
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: 'Due ', selection: { anchor: 4 }, extensions: listener })
    })
    insertTodayAtCursor(view, new Date(2026, 11, 3))
    promptMocks.promptDate.mockResolvedValue('2027-05-01')
    await insertPickedDateAtCursor(view)
    expect(flags).toEqual([true, true])

    // The @ menu's Date… (and /date) drops the trigger, then inserts the pick.
    view.destroy()
    flags.length = 0
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc: 'meet @date',
        selection: { anchor: 10 },
        extensions: listener
      })
    })
    const result = dateShortcutSource(new CompletionContext(view.state, 10, false))!
    const pick = result.options.find((o) => o.label === 'Date…')!
    const apply = pick.apply as (view: EditorView, c: Completion, from: number, to: number) => void
    apply(view, pick, result.from, 10)
    await vi.waitFor(() => expect(view.state.doc.toString()).toBe('meet 2027-05-01'))
    expect(flags.at(-1)).toBe(true)
  })

  it('insertPickedDateAtCursor leaves the note alone when dismissed', async () => {
    promptMocks.promptDate.mockResolvedValue(null)
    mount('Due ')
    await insertPickedDateAtCursor(view)
    expect(view.state.doc.toString()).toBe('Due ')
  })
})

describe(':today in Vim normal mode (#1140)', () => {
  const views: EditorView[] = []
  afterEach(() => views.splice(0).forEach((v) => v.destroy()))

  function mountVim(doc: string, anchor: number): EditorView {
    const view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc, selection: { anchor }, extensions: [vim()] })
    })
    views.push(view)
    view.focus()
    return view
  }

  it('goes after the block cursor, like p, and leaves the block on its last digit', () => {
    const view = mountVim('end', 2)
    insertTodayAtCursor(view, new Date(2026, 11, 3))
    expect(view.state.doc.toString()).toBe('end2026-12-03')
    expect(view.state.selection.main.head).toBe('end2026-12-03'.length - 1)
  })

  it('goes after the character under the cursor mid-word', () => {
    const view = mountVim('end', 0)
    insertTodayAtCursor(view, new Date(2026, 11, 3))
    expect(view.state.doc.toString()).toBe('e2026-12-03nd')
  })

  it('goes on an empty line where the cursor rests', () => {
    const view = mountVim('a\n\nb', 2)
    insertTodayAtCursor(view, new Date(2026, 11, 3))
    expect(view.state.doc.toString()).toBe('a\n2026-12-03\nb')
    expect(view.state.selection.main.head).toBe(2 + 9)
  })

  it('goes at the caret in insert mode, caret after it', () => {
    const view = mountVim('Due ', 4)
    const cm = getCM(view)!
    Vim.handleKey(cm as Parameters<typeof Vim.handleKey>[0], 'A', 'test')
    expect(cm.state.vim?.insertMode).toBe(true)
    insertTodayAtCursor(view, new Date(2026, 11, 3))
    expect(view.state.doc.toString()).toBe('Due 2026-12-03')
    expect(view.state.selection.main.head).toBe('Due 2026-12-03'.length)
  })
})

describe('the @ menu stays closed in code', () => {
  function markdownLabels(doc: string, pos = doc.length): string[] | null {
    const state = EditorState.create({
      doc,
      selection: { anchor: pos },
      extensions: [markdown({ base: markdownLanguage, addKeymap: false })]
    })
    const result = dateShortcutSource(new CompletionContext(state, pos, false))
    return result ? result.options.map((o) => o.label) : null
  }

  it('still offers dates in prose', () => {
    expect(markdownLabels('meet @tom')).toEqual(['Tomorrow'])
  })

  it('does not open for a decorator in a fenced block', () => {
    const doc = '```py\n@t\ndef f(): pass\n```\n'
    expect(markdownLabels(doc, '```py\n@t'.length)).toBeNull()
  })

  it('does not open inside an inline code span', () => {
    const doc = 'Use `x @t` here'
    expect(markdownLabels(doc, 'Use `x @t'.length)).toBeNull()
  })

  it('opens again after the fence closes', () => {
    expect(markdownLabels('```\ncode\n```\nmeet @tom')).toEqual(['Tomorrow'])
  })

  it('does not open in a $$ math block, and opens after it', () => {
    const block = '$$\nx @tom\n$$\n'
    expect(markdownLabels(block, '$$\nx @tom'.length)).toBeNull()
    // A `$$` that is not a fence on its own line is text.
    expect(markdownLabels('Dinner ($$) with @tom')).toEqual(['Tomorrow'])
    expect(markdownLabels('$$\nx\n$$\nmeet @tom')).toEqual(['Tomorrow'])
  })

  it('still writes a date in the frontmatter', () => {
    const doc = '---\ndue: @tom\n---\nBody'
    expect(markdownLabels(doc, '---\ndue: @tom'.length)).toEqual(['Tomorrow'])
  })
})
