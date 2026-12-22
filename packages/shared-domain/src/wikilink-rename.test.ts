import { describe, expect, it } from 'vitest'
import {
  rewriteWikilinksForRename,
  wikilinkTargetSpan,
  type RenameNoteRef
} from './wikilink-rename'

const notes: RenameNoteRef[] = [
  { path: 'inbox/demo/Old Title.md', title: 'Old Title', folder: 'inbox' },
  { path: 'inbox/Other.md', title: 'Other', folder: 'inbox' }
]

function rewrite(body: string): { body: string; changed: number } {
  return rewriteWikilinksForRename(body, notes, 'inbox/demo/Old Title.md', 'New Title')
}

describe('rewriteWikilinksForRename', () => {
  it('rewrites the bare title form', () => {
    expect(rewrite('See [[Old Title]] here.')).toEqual({
      body: 'See [[New Title]] here.',
      changed: 1
    })
  })

  it('preserves the alias, heading, block, and embed marker', () => {
    expect(rewrite('[[Old Title|the old one]]').body).toBe('[[New Title|the old one]]')
    expect(rewrite('[[Old Title#Intro]]').body).toBe('[[New Title#Intro]]')
    expect(rewrite('[[Old Title^a1b2]]').body).toBe('[[New Title^a1b2]]')
    expect(rewrite('[[Old Title#Intro|see intro]]').body).toBe('[[New Title#Intro|see intro]]')
    expect(rewrite('![[Old Title]]').body).toBe('![[New Title]]')
  })

  it('rewrites path-form targets by swapping the final segment', () => {
    expect(rewrite('[[inbox/demo/Old Title]]').body).toBe('[[inbox/demo/New Title]]')
    expect(rewrite('[[demo/Old Title]]').body).toBe('[[demo/New Title]]')
    expect(rewrite('[[/demo/Old Title]]').body).toBe('[[/demo/New Title]]')
    expect(rewrite('[[inbox/demo/Old Title.md]]').body).toBe('[[inbox/demo/New Title.md]]')
  })

  it('counts and rewrites multiple links', () => {
    expect(rewrite('[[Old Title]] and also [[Old Title|x]]')).toEqual({
      body: '[[New Title]] and also [[New Title|x]]',
      changed: 2
    })
  })

  it('leaves links to other notes alone', () => {
    expect(rewrite('[[Other]] stays')).toEqual({ body: '[[Other]] stays', changed: 0 })
    expect(rewrite('nothing here')).toEqual({ body: 'nothing here', changed: 0 })
  })

  it('does not touch links inside inline or fenced code', () => {
    expect(rewrite('use `[[Old Title]]` literally').changed).toBe(0)
    expect(rewrite('```\n[[Old Title]]\n```').changed).toBe(0)
    // ...but a real link next to a code span still updates.
    expect(rewrite('`[[Old Title]]` then [[Old Title]]')).toEqual({
      body: '`[[Old Title]]` then [[New Title]]',
      changed: 1
    })
  })

  it('only rewrites links that resolved to THIS note when titles collide', () => {
    const dup: RenameNoteRef[] = [
      { path: 'inbox/A.md', title: 'Dup', folder: 'inbox' },
      { path: 'inbox/B.md', title: 'Dup', folder: 'inbox' }
    ]
    // `[[Dup]]` resolves to the first match (inbox/A.md). Renaming B must not
    // touch it; renaming A must.
    expect(rewriteWikilinksForRename('[[Dup]]', dup, 'inbox/B.md', 'New').changed).toBe(0)
    expect(rewriteWikilinksForRename('[[Dup]]', dup, 'inbox/A.md', 'New').body).toBe('[[New]]')
  })
})

describe('rewriteWikilinksForRename with an escaped pipe', () => {
  it.each([
    ['a table cell', '| [[Old Title\\|d]] | x |', '| [[New Title\\|d]] | x |', 1],
    ['a heading anchor', '| [[Old Title#Intro\\|d]] |', '| [[New Title#Intro\\|d]] |', 1],
    ['a path', '| [[demo/Old Title.md\\|d]] |', '| [[demo/New Title.md\\|d]] |', 1],
    ['an embed', '| ![[Old Title\\|d]] |', '| ![[New Title\\|d]] |', 1],
    ['an unescaped alias', '[[Old Title|d]]', '[[New Title|d]]', 1],
    ['code', '`[[Old Title\\|d]]`', '`[[Old Title\\|d]]`', 0],
    ['another note', '| [[Other\\|d]] |', '| [[Other\\|d]] |', 0]
  ])('handles %s', (_name, body, want, changed) => {
    expect(rewrite(body)).toEqual({ body: want, changed })
  })
})

describe('rewriteWikilinksForRename with a backslash in the path', () => {
  it('keeps the folder, with either separator form', () => {
    expect(rewrite('| [[demo\\Old Title.md\\|see]] |').body).toBe('| [[demo\\New Title.md\\|see]] |')
    expect(rewrite('[[demo\\Old Title.md|see]]').body).toBe('[[demo\\New Title.md|see]]')
  })

  it('leaves a target it does not read as a path', () => {
    // Only a `/` or a `.md` makes a target a path, as the resolver reads them.
    expect(rewrite('[[demo\\Old Title]]')).toEqual({ body: '[[demo\\Old Title]]', changed: 0 })
  })
})

// #1189: in the GitLab wiki order `[[label|note]]` names the note after the
// pipe, so a rename resolves and rewrites only that side.
describe('rewriteWikilinksForRename in the GitLab wiki order', () => {
  const vault: RenameNoteRef[] = [
    { path: 'inbox/Plan.md', title: 'Plan', folder: 'inbox' },
    { path: 'inbox/x.md', title: 'x', folder: 'inbox' }
  ]
  const rename = (body: string, oldPath: string, newTitle: string) =>
    rewriteWikilinksForRename(body, vault, oldPath, newTitle, 'alias-target')

  it('leaves the label alone when a note named like it is renamed', () => {
    expect(rename('See [[Plan|x]].', 'inbox/Plan.md', 'Roadmap')).toEqual({
      body: 'See [[Plan|x]].',
      changed: 0
    })
  })

  it('rewrites the note side when the linked note is renamed', () => {
    expect(rename('See [[Plan|x]].', 'inbox/x.md', 'y')).toEqual({
      body: 'See [[Plan|y]].',
      changed: 1
    })
  })

  it('keeps anchors, table escapes, and links without a pipe', () => {
    expect(rename('[[Intro|x#Heading]]', 'inbox/x.md', 'y').body).toBe('[[Intro|y#Heading]]')
    expect(rename('| [[Label\\|x]] |', 'inbox/x.md', 'y').body).toBe('| [[Label\\|y]] |')
    expect(rename('[[Plan]] and [[x]]', 'inbox/Plan.md', 'Roadmap').body).toBe('[[Roadmap]] and [[x]]')
  })

  it('keeps an embed file first, as the renderer does', () => {
    expect(rename('![[x|300]]', 'inbox/x.md', 'y').body).toBe('![[y|300]]')
    expect(rename('![[Plan|x]]', 'inbox/x.md', 'y').body).toBe('![[Plan|x]]')
  })

  it('rewrites the first side in the default order, as before', () => {
    const body = 'See [[Plan|x]].'
    expect(rewriteWikilinksForRename(body, vault, 'inbox/Plan.md', 'Roadmap').body).toBe(
      'See [[Roadmap|x]].'
    )
    expect(rewriteWikilinksForRename(body, vault, 'inbox/x.md', 'y').body).toBe(body)
  })
})

describe('wikilinkTargetSpan', () => {
  it('spans the note side of the link in each order', () => {
    expect(wikilinkTargetSpan('a|b')).toEqual({ start: 0, end: 1 })
    expect(wikilinkTargetSpan('a|b', 'alias-target')).toEqual({ start: 2, end: 3 })
    expect(wikilinkTargetSpan('a\\|b', 'alias-target')).toEqual({ start: 3, end: 4 })
    expect(wikilinkTargetSpan('a|b', 'alias-target', true)).toEqual({ start: 0, end: 1 })
    expect(wikilinkTargetSpan('ab', 'alias-target')).toEqual({ start: 0, end: 2 })
  })
})
