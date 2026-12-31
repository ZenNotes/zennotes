import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const stylesSource = readFileSync(new URL('../styles/index.css', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  ''
)

const CAN_HOVER = '@media (hover: hover) and (pointer: fine) {'
// Wherever nothing can hover: a phone, a tablet, a touch-only laptop.
const CANNOT_HOVER = '@media not all and (hover: hover) and (pointer: fine) {'

// The bodies of every block opened by this media query, and the stylesheet
// without them.
function splitMedia(opener: string): { inside: string; outside: string } {
  let inside = ''
  let outside = stylesSource
  for (let start = outside.indexOf(opener); start >= 0; start = outside.indexOf(opener)) {
    let depth = 1
    let end = start + opener.length
    while (depth > 0 && end < outside.length) {
      if (outside[end] === '{') depth += 1
      if (outside[end] === '}') depth -= 1
      end += 1
    }
    inside += outside.slice(start + opener.length, end - 1)
    outside = outside.slice(0, start) + outside.slice(end)
  }
  expect(inside).not.toBe('')
  return { inside, outside }
}

// The nested rules keyed by selector.
function noHoverRules(): Map<string, string> {
  const block = splitMedia(CANNOT_HOVER).inside
  return new Map([...block.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((match) => [match[1].trim(), match[2]]))
}

describe('controls that appear on hover, where nothing can hover', () => {
  it('shows the ones people need', () => {
    expect(noHoverRules().get('.zn-hover-reveal')).toMatch(/opacity:\s*1\s*!important/)
  })

  it('takes away a hover shortcut for something already on screen', () => {
    // The Table row's Open sat over the end of a long name on every phone row,
    // while the row's page glyph already opens the page.
    expect(noHoverRules().get('.zn-hover-only')).toMatch(/display:\s*none\s*!important/)
  })
})

describe('the table in the editor, where nothing can hover', () => {
  it('opens a cell on the first tap: nothing comes into view on hover', () => {
    // iOS spends the first tap on whatever :hover reveals, here the add
    // buttons and the row grip, and the cell only opened on the second.
    const reveals = /[^{}]*\.cm-table-[^{}]*:hover[^{}]*\{[^}]*opacity:\s*1[^}]*\}/g
    const { inside, outside } = splitMedia(CAN_HOVER)
    expect(inside.match(reveals)).toHaveLength(2)
    expect(outside.match(reveals)).toBeNull()
  })

  it('shows the add buttons with the cell being edited, and takes no tap for them before', () => {
    expect(noHoverRules().get('.cm-table-widget:focus-within .cm-table-add')).toMatch(/opacity:\s*1/)
    expect(noHoverRules().get('.cm-table-widget:not(:focus-within) .cm-table-add')).toMatch(
      /pointer-events:\s*none/
    )
  })
})

describe('the fold arrow beside a list, where nothing can hover', () => {
  it('folds on the first tap, in the editor and the reading view', () => {
    // Same trap as the table: the first tap only brought the arrow into view.
    const reveals = /[^{}]*-list-fold[^{}]*:hover[^{}]*\{[^}]*opacity:\s*1[^}]*\}/g
    const { inside, outside } = splitMedia(CAN_HOVER)
    expect(inside.match(reveals)).toHaveLength(2)
    expect(outside.match(reveals)).toBeNull()
  })
})
