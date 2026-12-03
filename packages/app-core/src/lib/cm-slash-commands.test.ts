// @vitest-environment jsdom

import {
  acceptCompletion,
  autocompletion,
  completionStatus,
  CompletionContext,
  currentCompletions,
  selectedCompletion,
  startCompletion
} from '@codemirror/autocomplete'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { forceParsing } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { describe, expect, it, vi } from 'vitest'

// The "Page" command reaches into the store on apply; nothing else does, and the
// tests below never apply Page, so a bare stub keeps the module store-free.
vi.mock('../store', () => ({
  // The table widget subscribes to the store for its settings.
  useStore: { getState: () => ({ vimMode: false }), subscribe: () => () => {} }
}))

const promptMocks = vi.hoisted(() => ({
  promptDate: vi.fn<(options?: unknown) => Promise<string | null>>()
}))
vi.mock('./date-prompt-requests', () => ({
  promptDate: promptMocks.promptDate,
  getDatePromptRequest: () => null
}))

import {
  slashCommandSource,
  templateSlashCommandSource,
  blockInsertPadding,
  tableCaretTrail
} from './cm-slash-commands'
import { tablePlugin } from './cm-table'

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

type Source = typeof templateSlashCommandSource

function complete(doc: string, source: Source = templateSlashCommandSource) {
  const state = EditorState.create({ doc })
  return source(new CompletionContext(state, doc.length, true))
}

function labels(doc: string, source: Source = templateSlashCommandSource): string[] {
  return (complete(doc, source)?.options ?? []).map((o) => o.displayLabel ?? o.label)
}

describe('slash command sources', () => {
  it('offers the full block menu for a slash at line start', () => {
    expect(labels('/')).toEqual(
      expect.arrayContaining([
        'Heading 1',
        'Task',
        'Bulleted list',
        'Numbered list',
        'Quote',
        'Code block',
        'Table',
        'Math block',
        'Callout',
        'Link',
        'Image'
      ])
    )
  })

  it('templateSlashCommandSource (Quick Capture) excludes the store-only "Page"', () => {
    expect(labels('/')).not.toContain('Page')
  })

  it('slashCommandSource (main editor) includes "Page"', () => {
    expect(labels('/', slashCommandSource)).toContain('Page')
  })

  it('does not trigger mid-word', () => {
    expect(complete('foo/bar')).toBeNull()
  })

  it('triggers after whitespace', () => {
    expect(complete('hello /')).not.toBeNull()
  })

  it('inserts the Task block on apply, replacing the slash', () => {
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({ parent, state: EditorState.create({ doc: '/' }) })
    const result = templateSlashCommandSource(new CompletionContext(view.state, 1, true))
    const task = result?.options.find((o) => (o.displayLabel ?? o.label) === 'Task')
    const apply = task?.apply
    if (typeof apply !== 'function') throw new Error('expected a function apply handler')
    apply(view, task!, result!.from, view.state.doc.length)
    expect(view.state.doc.toString()).toBe('- [ ] ')
    view.destroy()
    parent.remove()
  })
})

describe('blockInsertPadding (#294 — tables become their own block)', () => {
  it('adds no padding at document start', () => {
    expect(blockInsertPadding('', '')).toEqual({ lead: '', trail: '' })
  })

  it('adds a blank line before text with no trailing newline', () => {
    expect(blockInsertPadding('Some text', '')).toEqual({ lead: '\n\n', trail: '' })
  })

  it('completes a single trailing newline into a blank line', () => {
    expect(blockInsertPadding('Some text\n', '')).toEqual({ lead: '\n', trail: '' })
  })

  it('leaves an existing blank line alone', () => {
    expect(blockInsertPadding('Some text\n\n', '')).toEqual({ lead: '', trail: '' })
  })

  it('pads before following content (and respects existing newlines)', () => {
    expect(blockInsertPadding('', 'More text')).toEqual({ lead: '', trail: '\n\n' })
    expect(blockInsertPadding('', '\nMore')).toEqual({ lead: '', trail: '\n' })
    expect(blockInsertPadding('', '\n\nMore')).toEqual({ lead: '', trail: '' })
  })

  it('pads both sides when inserted between two paragraphs', () => {
    expect(blockInsertPadding('para', 'para')).toEqual({ lead: '\n\n', trail: '\n\n' })
  })

  it('leaves a safe continuation line after a table', () => {
    expect(tableCaretTrail('')).toBe('\n\n')
    expect(tableCaretTrail('Following')).toBe('\n\n\n')
    expect(tableCaretTrail('\nFollowing')).toBe('\n\n')
    expect(tableCaretTrail('\n\nFollowing')).toBe('\n')
    expect(tableCaretTrail('\n\n\nFollowing')).toBe('')
  })
})

describe('/divider never underlines the line above into a heading', () => {
  function applyDivider(doc: string): { text: string; caret: number } {
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({ parent, state: EditorState.create({ doc }) })
    const result = slashCommandSource(new CompletionContext(view.state, doc.length, true))
    const divider = result?.options.find((o) => (o.displayLabel ?? o.label) === 'Divider')
    const apply = divider?.apply
    if (typeof apply !== 'function') throw new Error('expected a Divider apply handler')
    apply(view, divider!, result!.from, view.state.doc.length)
    const out = { text: view.state.doc.toString(), caret: view.state.selection.main.head }
    view.destroy()
    parent.remove()
    return out
  }

  it('puts a blank line between a line of text and the ---', () => {
    expect(applyDivider('line\n/d')).toEqual({ text: 'line\n\n---\n', caret: 10 })
  })

  it('adds nothing at the start of a note or after a blank line', () => {
    expect(applyDivider('/d').text).toBe('---\n')
    expect(applyDivider('line\n\n/d').text).toBe('line\n\n---\n')
  })

  it('moves a divider typed after text on the same line onto its own block', () => {
    expect(applyDivider('text /d').text).toBe('text \n\n---\n')
  })
})

describe('slash inserts keep the caret on screen', () => {
  // On a phone the editor ends at the keyboard toolbar: a block insert near
  // the bottom (a divider, a table) put the caret under it unless the edit
  // asks the view to scroll it into sight.
  function scrollFlags(doc: string, label: string): boolean[] {
    const parent = document.createElement('div')
    document.body.append(parent)
    const flags: boolean[] = []
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc,
        extensions: EditorView.updateListener.of((update) => {
          for (const tr of update.transactions) if (tr.docChanged) flags.push(tr.scrollIntoView)
        })
      })
    })
    const result = slashCommandSource(new CompletionContext(view.state, doc.length, true))
    const option = result?.options.find((o) => (o.displayLabel ?? o.label) === label)
    const apply = option?.apply
    if (typeof apply !== 'function') throw new Error(`expected an apply handler for ${label}`)
    apply(view, option!, result!.from, view.state.doc.length)
    view.destroy()
    parent.remove()
    return flags
  }

  it.each([
    ['Divider', 'line\n/d'],
    ['Table', 'line\n/table'],
    ['Task', 'line\n/task'],
    ['Code block', 'line\n/code'],
    ['Today', 'line\n/today']
  ])('%s scrolls the caret into view', (label, doc) => {
    expect(scrollFlags(doc, label)).toEqual([true])
  })
})

describe('/table insertion separates the table into its own block (#294)', () => {
  function applyTable(doc: string): string {
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({ parent, state: EditorState.create({ doc }) })
    const result = templateSlashCommandSource(
      new CompletionContext(view.state, doc.length, true)
    )
    const table = result?.options.find((o) => (o.displayLabel ?? o.label) === 'Table')
    const apply = table?.apply
    if (typeof apply !== 'function') throw new Error('expected a Table apply handler')
    apply(view, table!, result!.from, view.state.doc.length)
    const out = view.state.doc.toString()
    view.destroy()
    parent.remove()
    return out
  }

  const TABLE = '| Column 1 | Column 2 |\n| --- | --- |\n| | |'

  // Two trailing newlines leave a blank separator before the caret line. A
  // single newline looks correct until the next text is parsed as a table row.
  it('inserts the bare table at document start', () => {
    expect(applyTable('/')).toBe(`${TABLE}\n\n`)
  })

  it('inserts a blank line before a table typed directly under a paragraph', () => {
    expect(applyTable('Some text\n/')).toBe(`Some text\n\n${TABLE}\n\n`)
  })

  it('does not double a blank line that already separates it', () => {
    expect(applyTable('Some text\n\n/')).toBe(`Some text\n\n${TABLE}\n\n`)
  })

  function applyTableCaretLine(doc: string): string {
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({ parent, state: EditorState.create({ doc }) })
    const result = templateSlashCommandSource(new CompletionContext(view.state, doc.length, true))
    const table = result?.options.find((o) => (o.displayLabel ?? o.label) === 'Table')
    const apply = table?.apply
    if (typeof apply !== 'function') throw new Error('expected a Table apply handler')
    apply(view, table!, result!.from, view.state.doc.length)
    const line = view.state.doc.lineAt(view.state.selection.main.head)
    view.destroy()
    parent.remove()
    return line.text
  }

  it('lands the caret on the empty line after the table, not inside it (#340)', () => {
    // Every table source line contains a pipe; the landing line must not.
    const caretLine = applyTableCaretLine('/')
    expect(caretLine).toBe('')
    expect(caretLine.includes('|')).toBe(false)
  })

  it('keeps editor focus after the table widget instead of entering its first cell (#663)', async () => {
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: '/table',
        selection: { anchor: 6 },
        extensions: [
          markdown({ base: markdownLanguage }),
          tablePlugin,
          autocompletion({
            override: [templateSlashCommandSource],
            interactionDelay: 0
          })
        ]
      })
    })
    view.focus()
    startCompletion(view)
    await vi.waitFor(() => {
      expect(completionStatus(view.state)).toBe('active')
      expect(selectedCompletion(view.state)?.displayLabel).toBe('Table')
    })
    expect(acceptCompletion(view)).toBe(true)
    forceParsing(view, view.state.doc.length, 5000)

    expect(view.state.doc.lineAt(view.state.selection.main.head).text).toBe('')
    expect(document.activeElement).toBe(view.contentDOM)

    for (const character of 'Continues below.') {
      view.dispatch(view.state.replaceSelection(character))
      forceParsing(view, view.state.doc.length, 5000)
    }
    expect(view.state.doc.toString()).toBe(
      '| Column 1 | Column 2 |\n| --- | --- |\n| | |\n\nContinues below.'
    )
    expect(view.dom.querySelectorAll('.cm-table-cell')).toHaveLength(4)
    expect(document.activeElement).toBe(view.contentDOM)

    view.destroy()
    parent.remove()
  })
})

describe('/Today and /Date… (#1140)', () => {
  function iso(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
      date.getDate()
    ).padStart(2, '0')}`
  }

  function mountView(doc: string): EditorView {
    const parent = document.createElement('div')
    document.body.append(parent)
    return new EditorView({
      parent,
      state: EditorState.create({ doc, selection: { anchor: doc.length } })
    })
  }

  function applyItem(view: EditorView, name: string): void {
    const doc = view.state.doc.toString()
    const result = slashCommandSource(new CompletionContext(view.state, doc.length, true))
    const item = result?.options.find((o) => (o.displayLabel ?? o.label) === name)
    const apply = item?.apply
    if (typeof apply !== 'function') throw new Error(`expected an apply handler for ${name}`)
    apply(view, item!, result!.from, doc.length)
  }

  function destroy(view: EditorView): void {
    const parent = view.dom.parentElement
    view.destroy()
    parent?.remove()
  }

  it('lists both in the main editor, with today previewed in the detail', () => {
    const options = complete('/', slashCommandSource)?.options ?? []
    const today = options.find((o) => o.displayLabel === 'Today')
    const pick = options.find((o) => o.displayLabel === 'Date…')
    expect(today?.detail).toBe(iso(new Date()))
    expect(pick?.detail).toBe('Pick any date')
  })

  async function highlighted(typed: string): Promise<string | undefined> {
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: typed,
        selection: { anchor: typed.length },
        extensions: [autocompletion({ override: [slashCommandSource], interactionDelay: 0 })]
      })
    })
    view.focus()
    startCompletion(view)
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'))
    const label = selectedCompletion(view.state)?.displayLabel
    view.destroy()
    parent.remove()
    return label
  }

  it('/date and /calendar land on Date…, /today and /tod on Today', async () => {
    expect(await highlighted('/date')).toBe('Date…')
    expect(await highlighted('/calendar')).toBe('Date…')
    expect(await highlighted('/pick')).toBe('Date…')
    expect(await highlighted('/today')).toBe('Today')
    expect(await highlighted('/tod')).toBe('Today')
  })

  it('keeps the shortcuts people already type: /d is still Divider, /t and /todo still Task', async () => {
    expect(await highlighted('/d')).toBe('Divider')
    expect(await highlighted('/t')).toBe('Task')
    expect(await highlighted('/todo')).toBe('Task')
    expect(await highlighted('/dat')).toBe('Date…')
  })

  it('leaves both out of templates and Quick Capture', () => {
    expect(labels('/')).not.toContain('Today')
    expect(labels('/')).not.toContain('Date…')
  })

  it('/Today swaps the trigger for today as a plain ISO date', () => {
    const view = mountView('Meeting /tod')
    applyItem(view, 'Today')
    const expected = `Meeting ${iso(new Date())}`
    expect(view.state.doc.toString()).toBe(expected)
    expect(view.state.selection.main.head).toBe(expected.length)
    destroy(view)
  })

  it('/Date… drops the trigger, opens the calendar on today, and inserts the pick there', async () => {
    promptMocks.promptDate.mockReset()
    promptMocks.promptDate.mockResolvedValue('2027-02-14')
    const view = mountView('Ship by /dat')
    applyItem(view, 'Date…')
    expect(view.state.doc.toString()).toBe('Ship by ')
    expect(promptMocks.promptDate).toHaveBeenCalledWith({ initialDate: iso(new Date()) })
    await vi.waitFor(() => expect(view.state.doc.toString()).toBe('Ship by 2027-02-14'))
    expect(view.state.selection.main.head).toBe('Ship by 2027-02-14'.length)
    destroy(view)
  })

  it('/Date… dismissed leaves the text as if nothing was typed', async () => {
    promptMocks.promptDate.mockReset()
    promptMocks.promptDate.mockResolvedValue(null)
    const view = mountView('Ship by /date')
    applyItem(view, 'Date…')
    await new Promise((r) => setTimeout(r, 0))
    expect(view.state.doc.toString()).toBe('Ship by ')
    destroy(view)
  })
})

describe('the slash menu stays closed in code', () => {
  // Drives the real autocompletion extension over the markdown grammar, the way
  // the editor does: type each character as input, let the menu settle, read it.
  async function menuAfterTyping(before: string, typed: string, after = ''): Promise<string[] | null> {
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: before + after,
        selection: { anchor: before.length },
        extensions: [
          markdown({ base: markdownLanguage, addKeymap: false }),
          autocompletion({ override: [slashCommandSource], interactionDelay: 0 })
        ]
      })
    })
    view.focus()
    for (const character of typed) {
      view.dispatch(view.state.replaceSelection(character), { userEvent: 'input.type' })
    }
    forceParsing(view, view.state.doc.length, 5000)
    startCompletion(view)
    await vi.waitFor(() => expect(completionStatus(view.state)).not.toBe('pending'))
    const open = completionStatus(view.state) === 'active'
    const labels = open
      ? currentCompletions(view.state).map((option) => option.displayLabel ?? option.label)
      : null
    // Enter's accept command must have nothing to take, so Enter breaks the line.
    if (!open) expect(acceptCompletion(view)).toBe(false)
    view.destroy()
    parent.remove()
    return labels
  }

  it('offers Task for `/t` in prose', async () => {
    expect(await menuAfterTyping('Some text\n', '/t')).toContain('Task')
  })

  it('does not open for `/t` after code in a fenced block', async () => {
    expect(await menuAfterTyping('```js\nconst d = 1 ', '/t', '\n```\n')).toBeNull()
  })

  it('does not open for a slash at the start of a line inside a fence', async () => {
    expect(await menuAfterTyping('```\n', '/', '\n```\n')).toBeNull()
  })

  it('does not open inside an unclosed fence either', async () => {
    expect(await menuAfterTyping('```sh\ncd ', '/t')).toBeNull()
  })

  it('does not open inside an inline code span', async () => {
    expect(await menuAfterTyping('Run `cd ', '/t', '` first')).toBeNull()
  })

  it('does not open inside an indented code block', async () => {
    expect(await menuAfterTyping('Para\n\n    ', '/t')).toBeNull()
  })

  it('opens again on the line after the fence closes', async () => {
    expect(await menuAfterTyping('```js\nlet x\n```\n', '/t')).toContain('Task')
  })

  it('keeps Today and Date… (#1140) out of a fence too', async () => {
    const prose = await menuAfterTyping('Due ', '/tod')
    expect(prose).toContain('Today')
    expect(await menuAfterTyping('```sh\ndate ', '/tod', '\n```\n')).toBeNull()
    expect(await menuAfterTyping('```sh\ndate ', '/dat', '\n```\n')).toBeNull()
    expect(await menuAfterTyping('```\n', '/date', '\n```\n')).toBeNull()
  })

  it('opens after an inline code span on the same line', async () => {
    expect(await menuAfterTyping('Run `cd /tmp` then ', '/t')).toContain('Task')
  })

  it('does not open in the frontmatter, where a slash is a YAML value', async () => {
    expect(await menuAfterTyping('---\nurl: ', '/t', '\n---\nBody\n')).toBeNull()
    expect(await menuAfterTyping('---\ntitle: T\n---\n', '/t')).toContain('Task')
  })

  it('does not open in a $$ math block, where a slash divides', async () => {
    expect(await menuAfterTyping('$$\na ', '/t', '\n$$\n')).toBeNull()
    expect(await menuAfterTyping('$$\na/b\n$$\n', '/t')).toContain('Task')
    // A price is not math: one `$` on the line leaves the menu alone.
    expect(await menuAfterTyping('Costs $5 ', '/t')).toContain('Task')
    // `$$` in code is not a fence.
    expect(await menuAfterTyping('`echo $$` ', '/t')).toContain('Task')
    // Nor is a `$$` in the middle of a line, or one never closed: the
    // renderer shows both as text, and the menu stays on below them.
    expect(await menuAfterTyping('Dinner ($$)\n\n', '/t')).toContain('Task')
    expect(await menuAfterTyping('Costs $$ ', '/t')).toContain('Task')
    expect(await menuAfterTyping('---\nrating: $$$\n---\n', '/t')).toContain('Task')
    // A fenced block inside a callout counts.
    expect(await menuAfterTyping('> $$\n> a ', '/t', '\n> $$\n')).toBeNull()
  })

  it('keeps the template editor source out of code too', () => {
    const doc = '```\n/\n```\n'
    const state = EditorState.create({
      doc,
      extensions: [markdown({ base: markdownLanguage, addKeymap: false })]
    })
    expect(templateSlashCommandSource(new CompletionContext(state, 5, true))).toBeNull()
  })
})
