import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEFAULT_WIKILINK_ORDER, normalizeLinkSettings, type WikilinkOrder } from './wikilink-order'
import { rewriteWikilinksForRename, wikilinkTargetSpan, type RenameNoteRef } from './wikilink-rename'

// The self-hosted server (ZenNotes/znserver) keeps vault.json's `links` and
// rewrites links on a rename from its own Go copy of these rules, and answers
// to this same file.
const contract: {
  defaultOrder: WikilinkOrder
  settings: { setting: unknown; expected: unknown }[]
  spans: { content: string; order: WikilinkOrder; embed: boolean; expected: [number, number] }[]
  rename: {
    id: string
    order: WikilinkOrder
    oldPath: string
    newTitle: string
    body: string
    expected: string
    changed: number
  }[]
  renameNotes: RenameNoteRef[]
} = JSON.parse(
  readFileSync(new URL('../../bridge-contract/fixtures/wikilink-order.json', import.meta.url), 'utf8')
)

describe('the wikilink order contract (#1189)', () => {
  it('names the same default', () => expect(DEFAULT_WIKILINK_ORDER).toBe(contract.defaultOrder))

  it.each(contract.settings)('keeps links $setting as $expected', ({ setting, expected }) => {
    expect(normalizeLinkSettings(setting) ?? null).toEqual(expected)
  })

  it.each(contract.spans)('spans $content ($order, embed $embed)', ({ content, order, embed, expected }) => {
    const span = wikilinkTargetSpan(content, order, embed)
    expect([span.start, span.end]).toEqual(expected)
  })

  it.each(contract.rename)('renames: $id', ({ order, oldPath, newTitle, body, expected, changed }) => {
    expect(rewriteWikilinksForRename(body, contract.renameNotes, oldPath, newTitle, order)).toEqual({
      body: expected,
      changed
    })
  })
})
