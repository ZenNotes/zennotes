// @vitest-environment jsdom

import { autocompletion, CompletionContext, currentCompletions, startCompletion } from '@codemirror/autocomplete'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { describe, expect, it, vi } from 'vitest'
import {
  wikilinkSource,
  wikilinkHeadingSource,
  wikilinkBlockSource,
  atNoteSource
} from './cm-wikilinks'
import { completionKeymapExtension, completionNavKeymap } from './cm-completion-nav'

const storeState = vi.hoisted(() => ({
  activeNote: {
    path: 'inbox/Welcome.md',
    title: 'Welcome',
    folder: 'inbox' as const,
    siblingOrder: 0,
    createdAt: 0,
    updatedAt: 0,
    size: 0,
    tags: [],
    wikilinks: [],
    hasAttachments: false,
    excerpt: '',
    body: '# Home\n\n## Tasks\n\n- Daily standup ^standup\n'
  },
  noteContents: {
    'inbox/Zen Garden.md': {
      body:
        '# Intro\n\n## Setup\n\n- Install the thing ^install\n\n## Usage Notes\n\n- Run it ^run-it\n\nStandalone explanation.\n\n^standalone\n'
    }
  },
  notes: [
    {
      path: 'inbox/Zen Garden.md',
      title: 'Zen Garden',
      aliases: ['Courtyard'],
      folder: 'inbox' as const,
      siblingOrder: 0,
      createdAt: 0,
      updatedAt: 0,
      size: 0,
      tags: [],
      wikilinks: [],
      hasAttachments: false,
      excerpt: ''
    }
  ],
  assetFiles: [
    {
      path: 'zennotes logo.png',
      name: 'zennotes logo.png',
      kind: 'image' as const,
      siblingOrder: 0,
      size: 100,
      updatedAt: 1
    },
    {
      path: 'media/zennotes-demo-card.svg',
      name: 'zennotes-demo-card.svg',
      kind: 'image' as const,
      siblingOrder: 1,
      size: 100,
      updatedAt: 1
    }
  ],
  folders: [
    { folder: 'inbox' as const, subpath: 'Projects.base', siblingOrder: 0 },
    { folder: 'inbox' as const, subpath: 'demo', siblingOrder: 1 }
  ],
  vaultSettings: {
    primaryNotesLocation: 'root' as const,
    dailyNotes: { enabled: false, directory: 'Daily Notes' },
    folderIcons: {}
  }
}))

vi.mock('../store', () => {
  const useStore = Object.assign(() => null, {
    getState: () => storeState
  })
  return { useStore }
})

function completionResult(doc: string) {
  const state = EditorState.create({ doc })
  return wikilinkSource(new CompletionContext(state, doc.length, true))
}

describe('wikilinkSource', () => {
  it('offers asset files as wikilink completions', () => {
    const result = completionResult('[[zen')

    expect(result?.options.map((option) => option.label)).toEqual(
      expect.arrayContaining(['Zen Garden', 'zennotes logo.png'])
    )
  })

  it('offers CSV databases as wikilink completions (#238)', () => {
    const result = completionResult('[[Proj')
    const db = result?.options.find((option) => option.label === 'Projects')
    expect(db).toBeTruthy()
    expect(db?.detail).toBe('DATABASE')
  })

  it('inserts a database link as a plain wikilink, not an embed (#238)', () => {
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({ parent, state: EditorState.create({ doc: '[[Proj' }) })
    const result = wikilinkSource(new CompletionContext(view.state, view.state.doc.length, true))
    const option = result?.options.find((candidate) => candidate.label === 'Projects')
    const apply = option?.apply
    if (typeof apply !== 'function') throw new Error('Expected a function completion apply handler')
    apply(view, option!, result!.from, view.state.doc.length)

    expect(view.state.doc.toString()).toBe('[[Projects]]')
    view.destroy()
    parent.remove()
  })

  it('inserts selected image assets as embeds', () => {
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc: '[[zen' })
    })
    const result = wikilinkSource(new CompletionContext(view.state, view.state.doc.length, true))
    const option = result?.options.find((candidate) => candidate.label === 'zennotes logo.png')

    expect(option).toBeTruthy()
    const apply = option!.apply
    expect(typeof apply).toBe('function')
    if (typeof apply !== 'function') throw new Error('Expected a function completion apply handler')
    apply(view, option!, result!.from, view.state.doc.length)

    expect(view.state.doc.toString()).toBe('![[zennotes logo.png]]')
    view.destroy()
    parent.remove()
  })
})

function headingResult(doc: string) {
  const state = EditorState.create({ doc })
  return wikilinkHeadingSource(new CompletionContext(state, doc.length, true))
}

describe('wikilinkHeadingSource (#196 — heading autocomplete)', () => {
  it('suggests the target note headings after #', async () => {
    const result = await headingResult('[[Zen Garden#')
    expect(result?.options.map((o) => o.label)).toEqual(['Intro', 'Setup', 'Usage Notes'])
  })

  it('anchors the completion just after the # so the heading lands inside the link', async () => {
    const doc = '[[Zen Garden#Us'
    const result = await headingResult(doc)
    expect(result?.from).toBe('[[Zen Garden#'.length)
  })

  it('inserts the chosen heading and closes the link', async () => {
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({ parent, state: EditorState.create({ doc: '[[Zen Garden#Us' }) })
    const result = await wikilinkHeadingSource(
      new CompletionContext(view.state, view.state.doc.length, true)
    )
    const option = result?.options.find((o) => o.label === 'Usage Notes')
    const apply = option?.apply
    if (typeof apply !== 'function') throw new Error('expected a function apply handler')
    apply(view, option!, result!.from, view.state.doc.length)
    expect(view.state.doc.toString()).toBe('[[Zen Garden#Usage Notes]]')
    view.destroy()
    parent.remove()
  })

  it('falls back to the current note for [[#', async () => {
    const result = await headingResult('[[#')
    expect(result?.options.map((o) => o.label)).toEqual(['Home', 'Tasks'])
  })

  it('returns null without a # (note mode owns that)', async () => {
    expect(await headingResult('[[Zen Garden')).toBeNull()
  })
})

function blockResult(doc: string) {
  const state = EditorState.create({ doc })
  return wikilinkBlockSource(new CompletionContext(state, doc.length, true))
}

describe('wikilinkBlockSource (#601, block id autocomplete)', () => {
  it('suggests the target note block ids after ^', async () => {
    const result = await blockResult('[[Zen Garden^')
    expect(result?.options.map((o) => o.label)).toEqual(['install', 'run-it', 'standalone'])
  })

  it('shows the block text so ids can be told apart', async () => {
    const result = await blockResult('[[Zen Garden^')
    expect(result?.options.map((o) => o.detail)).toEqual([
      '- Install the thing',
      '- Run it',
      'Standalone explanation.'
    ])
  })

  it('anchors the completion just after the ^ so the id lands inside the link', async () => {
    expect((await blockResult('[[Zen Garden^ru'))?.from).toBe('[[Zen Garden^'.length)
  })

  it('inserts the chosen id and closes the link', async () => {
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({ parent, state: EditorState.create({ doc: '[[Zen Garden^ru' }) })
    const result = await wikilinkBlockSource(
      new CompletionContext(view.state, view.state.doc.length, true)
    )
    const option = result?.options.find((o) => o.label === 'run-it')
    const apply = option?.apply
    if (typeof apply !== 'function') throw new Error('expected a function apply handler')
    apply(view, option!, result!.from, view.state.doc.length)
    expect(view.state.doc.toString()).toBe('[[Zen Garden^run-it]]')
    view.destroy()
    parent.remove()
  })

  it('falls back to the current note for [[^', async () => {
    expect((await blockResult('[[^'))?.options.map((o) => o.label)).toEqual(['standup'])
  })

  it('returns null without a ^, and yields to the heading source when # comes first', async () => {
    expect(await blockResult('[[Zen Garden')).toBeNull()
    expect(await blockResult('[[Zen Garden#Setup^')).toBeNull()
  })
})

function atResult(doc: string) {
  const state = EditorState.create({ doc })
  return atNoteSource(new CompletionContext(state, doc.length, true))
}

describe('atNoteSource (#332 — @ note linking)', () => {
  it('suggests notes when typing @<query>', () => {
    const result = atResult('@Zen')
    expect(result?.options.map((o) => o.label)).toEqual(expect.arrayContaining(['Zen Garden']))
  })

  it('replaces the whole @query with a [[wikilink]]', () => {
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({ parent, state: EditorState.create({ doc: '@Zen' }) })
    const result = atNoteSource(new CompletionContext(view.state, view.state.doc.length, true))
    const option = result?.options.find((o) => o.label === 'Zen Garden')
    const apply = option?.apply
    if (typeof apply !== 'function') throw new Error('expected a function apply handler')
    apply(view, option!, result!.from, view.state.doc.length)
    expect(view.state.doc.toString()).toBe('[[Zen Garden]]')
    view.destroy()
    parent.remove()
  })

  it('returns null for a bare @ so the date shortcuts lead', () => {
    expect(atResult('@')).toBeNull()
  })

  it('does not trigger mid-word (e.g. inside an email)', () => {
    expect(atResult('foo@Zen')).toBeNull()
  })
})

describe('editing an existing link keeps its section and alias (#686)', () => {
  function editor(doc: string): { view: EditorView; done: () => void } {
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({ parent, state: EditorState.create({ doc }) })
    return {
      view,
      done: () => {
        view.destroy()
        parent.remove()
      }
    }
  }

  async function pickNote(view: EditorView, caret: number, label: string): Promise<void> {
    const result = wikilinkSource(new CompletionContext(view.state, caret, true))
    const option = result?.options.find((o) => o.label === label)
    if (!option || typeof option.apply !== 'function') throw new Error(`no option ${label}`)
    option.apply(view, option, result!.from, caret)
  }

  it('inserts the canonical note target and visible YAML alias', async () => {
    const { view, done } = editor('[[Courty]]')
    await pickNote(view, '[[Courty'.length, 'Courtyard')
    expect(view.state.doc.toString()).toBe('[[Zen Garden|Courtyard]]')
    done()
  })

  it('leaves the caret after a finished link, so writing continues (#1219)', async () => {
    const { view, done } = editor('[[Courty]] is')
    await pickNote(view, '[[Courty'.length, 'Courtyard')
    expect(view.state.sliceDoc(view.state.selection.main.head)).toBe(' is')
    done()
  })

  it('escapes the separator of an alias in a table row written as text', async () => {
    const doc = '| a | b |\n| --- | --- |\n| [[Courty | x |'
    const parent = document.createElement('div')
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage })] })
    })
    await pickNote(view, doc.indexOf('Courty') + 'Courty'.length, 'Courtyard')
    expect(view.state.doc.line(3).text).toBe('| [[Zen Garden\\|Courtyard]] | x |')
    view.destroy()
  })

  it('escapes it for an @ that is the first character of a table, too', () => {
    const doc = '@Courty | b\n--- | ---\n1 | 2'
    const view = new EditorView({
      state: EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage })] })
    })
    const result = atNoteSource(new CompletionContext(view.state, 7, true))
    const option = result!.options.find((o) => o.label === 'Courtyard')!
    ;(option.apply as (v: EditorView, c: unknown, f: number, t: number) => void)(view, option, result!.from, 7)
    expect(view.state.doc.line(1).text).toBe('[[Zen Garden\\|Courtyard]] | b')
    view.destroy()
  })

  it.each([
    ['a heading', '[[Zen Garden#Us]] is', 'Tab', '[[Zen Garden#Usage Notes‸]] is'],
    ['a heading', '[[Zen Garden#Us]] is', 'Enter', '[[Zen Garden#Usage Notes]]‸ is'],
    ['a block', '[[Zen Garden^ru]] is', 'Tab', '[[Zen Garden^run-it‸]] is'],
    ['an alias', '[[Courty]] is', 'Tab', '[[Zen Garden‸|Courtyard]] is']
  ])('picking %s in %s with %s leaves the caret at ‸ (#1219)', async (_what, doc, key, want) => {
    const caret = doc.indexOf(']]')
    const view = new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc,
        selection: { anchor: caret },
        extensions: [
          autocompletion({
            defaultKeymap: false,
            override: [wikilinkSource, wikilinkHeadingSource, wikilinkBlockSource]
          }),
          completionNavKeymap,
          completionKeymapExtension
        ]
      })
    })
    startCompletion(view)
    await vi.waitFor(() => expect(currentCompletions(view.state).length).toBeGreaterThan(0), { timeout: 5_000 })
    await new Promise((resolve) => setTimeout(resolve, 200))
    view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    const text = view.state.doc.toString()
    const at = view.state.selection.main.head
    expect(`${text.slice(0, at)}‸${text.slice(at)}`).toBe(want)
    view.destroy()
  })

  it('@ writes the alias it was picked by', () => {
    const { view, done } = editor('met @Courty')
    const result = atNoteSource(new CompletionContext(view.state, 11, true))
    const option = result!.options.find((o) => o.label === 'Courtyard')!
    ;(option.apply as (v: EditorView, c: unknown, f: number, t: number) => void)(view, option, result!.from, 11)
    expect(view.state.doc.toString()).toBe('met [[Zen Garden|Courtyard]]')
    done()
  })

  it('changing the note keeps #section|alias and replaces the whole old name', async () => {
    // The user has typed the new name over the old one; the caret sits at the
    // end of what they typed, with the section and alias still ahead.
    const { view, done } = editor('see [[Zen G#notes|yesterday]] later')
    await pickNote(view, 'see [[Zen G'.length, 'Zen Garden')
    expect(view.state.doc.toString()).toBe('see [[Zen Garden#notes|yesterday]] later')
    expect(view.state.selection.main.head).toBe('see [[Zen Garden'.length)
    done()
  })

  it('replaces the rest of the old name when the caret sits inside it', async () => {
    // Typed `Zen G` at the start of the old name; `ily note` is what is left
    // of it after the caret and must go with the rest.
    const { view, done } = editor('[[Zen Gily note#notes|yesterday]]')
    await pickNote(view, '[[Zen G'.length, 'Zen Garden')
    expect(view.state.doc.toString()).toBe('[[Zen Garden#notes|yesterday]]')
    done()
  })

  it('keeps a bare alias, and a block anchor, in the same way', async () => {
    const alias = editor('[[Zen G|yesterday]]')
    await pickNote(alias.view, '[[Zen G'.length, 'Zen Garden')
    expect(alias.view.state.doc.toString()).toBe('[[Zen Garden|yesterday]]')
    alias.done()
    const block = editor('[[Zen G^abc]]')
    await pickNote(block.view, '[[Zen G'.length, 'Zen Garden')
    expect(block.view.state.doc.toString()).toBe('[[Zen Garden^abc]]')
    block.done()
  })

  it('keeps the escaped separator of a table link, so the cell stays whole', async () => {
    const note = editor('| [[Zen G\\|see]] | x |')
    await pickNote(note.view, '| [[Zen G'.length, 'Zen Garden')
    expect(note.view.state.doc.toString()).toBe('| [[Zen Garden\\|see]] | x |')
    note.done()

    const section = editor('| [[Zen Garden#Us\\|see]] | x |')
    const caret = '| [[Zen Garden#Us'.length
    const result = await wikilinkHeadingSource(new CompletionContext(section.view.state, caret, true))
    const option = result?.options.find((o) => o.label === 'Usage Notes')
    if (!option || typeof option.apply !== 'function') throw new Error('no heading option')
    option.apply(section.view, option, result!.from, caret)
    expect(section.view.state.doc.toString()).toBe('| [[Zen Garden#Usage Notes\\|see]] | x |')
    section.done()
  })

  it('keeps it when the caret sits between the backslash and the pipe', async () => {
    const { view, done } = editor('| [[Zen G\\|see]] | x |')
    await pickNote(view, '| [[Zen G\\'.length, 'Zen Garden')
    expect(view.state.doc.toString()).toBe('| [[Zen Garden\\|see]] | x |')
    done()
  })

  it('changing the section keeps the alias', async () => {
    const { view, done } = editor('[[Zen Garden#Us|yesterday]]')
    const caret = '[[Zen Garden#Us'.length
    const result = await wikilinkHeadingSource(new CompletionContext(view.state, caret, true))
    const option = result?.options.find((o) => o.label === 'Usage Notes')
    if (!option || typeof option.apply !== 'function') throw new Error('no heading option')
    option.apply(view, option, result!.from, caret)
    expect(view.state.doc.toString()).toBe('[[Zen Garden#Usage Notes|yesterday]]')
    done()
  })

  it('changing a block id keeps the alias', async () => {
    const { view, done } = editor('[[Zen Garden^ru|yesterday]]')
    const caret = '[[Zen Garden^ru'.length
    const result = await wikilinkBlockSource(new CompletionContext(view.state, caret, true))
    const option = result?.options.find((o) => o.label === 'run-it')
    if (!option || typeof option.apply !== 'function') throw new Error('no block option')
    option.apply(view, option, result!.from, caret)
    expect(view.state.doc.toString()).toBe('[[Zen Garden^run-it|yesterday]]')
    done()
  })

  it('still closes a link being typed, and never eats text after the caret', async () => {
    const fresh = editor('see [[Zen G and more text')
    await pickNote(fresh.view, 'see [[Zen G'.length, 'Zen Garden')
    expect(fresh.view.state.doc.toString()).toBe('see [[Zen Garden]] and more text')
    fresh.done()
    // A later, unrelated link must not count as this link's closing brackets.
    const later = editor('[[Zen G and then [[Other]]')
    await pickNote(later.view, '[[Zen G'.length, 'Zen Garden')
    expect(later.view.state.doc.toString()).toBe('[[Zen Garden]] and then [[Other]]')
    later.done()
  })

  it('lands past an auto-paired ]], the same as when the pick closes the link (#1219)', async () => {
    const { view, done } = editor('[[Zen G]]')
    await pickNote(view, '[[Zen G'.length, 'Zen Garden')
    expect(view.state.doc.toString()).toBe('[[Zen Garden]]')
    expect(view.state.selection.main.head).toBe('[[Zen Garden]]'.length)
    done()
  })
})

describe('wikilink pickers stay closed for `[[` inside code (#783)', () => {
  // The markdown grammar is what tells a code span apart from prose; the other
  // suites run without it, so their `[[` always counts as prose.
  function markdownContext(doc: string, pos = doc.length): CompletionContext {
    const state = EditorState.create({
      doc,
      extensions: [markdown({ base: markdownLanguage, addKeymap: false })]
    })
    return new CompletionContext(state, pos, true)
  }

  it('still completes a wikilink typed in prose', () => {
    const result = wikilinkSource(markdownContext('[[zen'))
    expect(result?.options.map((option) => option.label)).toEqual(
      expect.arrayContaining(['Zen Garden'])
    )
  })

  it('does not open while typing `[[` inside an inline code span', () => {
    expect(wikilinkSource(markdownContext('`[[zen`', 6))).toBeNull()
  })

  it('stays closed after the caret leaves a code span holding an unclosed `[[`', () => {
    // Auto-close left `[[` open inside the backticks; typing after the closing
    // backtick used to re-open the picker on every keystroke.
    expect(wikilinkSource(markdownContext('`[[` and then prose'))).toBeNull()
    expect(wikilinkSource(markdownContext('Use `[[` to link, then type zen'))).toBeNull()
  })

  it('does not open for `[[` inside a fenced code block', () => {
    expect(wikilinkSource(markdownContext('```\n[[zen\n```\n', 9))).toBeNull()
  })

  it('keeps the heading and block pickers out of code spans too', async () => {
    expect(await wikilinkHeadingSource(markdownContext('`[[Zen Garden#` more'))).toBeNull()
    expect(await wikilinkBlockSource(markdownContext('`[[Zen Garden^` more'))).toBeNull()
  })

  it('keeps the @ note picker out of code too', () => {
    expect(atNoteSource(markdownContext('```\n@Zen\n```\n', 8))).toBeNull()
    expect(atNoteSource(markdownContext('`a @Zen` b', 7))).toBeNull()
    expect(atNoteSource(markdownContext('prose @Zen'))?.options.map((o) => o.label)).toEqual(
      expect.arrayContaining(['Zen Garden'])
    )
  })

  it('opens again for a fresh `[[` typed after the code span', () => {
    const result = wikilinkSource(markdownContext('`[[` then [[zen'))
    expect(result?.options.map((option) => option.label)).toEqual(
      expect.arrayContaining(['Zen Garden'])
    )
  })
})
