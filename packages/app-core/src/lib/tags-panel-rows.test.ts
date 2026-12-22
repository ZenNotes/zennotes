import { describe, expect, it } from 'vitest'
import { buildTagsPanelRows } from './tags-panel-rows'

const tags: [string, number][] = [
  ['design', 2],
  ['design/color', 1],
  ['focus', 3],
  ['project/redesign', 1]
]
const rows = (input: Partial<Parameters<typeof buildTagsPanelRows>[0]> = {}) =>
  buildTagsPanelRows({ tags, nested: true, collapsed: new Set(), raised: [], query: '', ...input })

describe('buildTagsPanelRows', () => {
  it('shows nested tags as a tree, with grouping nodes that cannot be picked', () => {
    expect(rows().map((r) => [r.tag, r.depth, r.isTag])).toEqual([
      ['design', 0, true],
      ['design/color', 1, true],
      ['focus', 0, true],
      ['project', 0, false],
      ['project/redesign', 1, true]
    ])
  })

  it('folds a collapsed tag', () => {
    const folded = rows({ collapsed: new Set(['design']) })
    expect(folded.map((r) => r.tag)).not.toContain('design/color')
    expect(folded[0]).toMatchObject({ tag: 'design', expandable: true, collapsed: true })
  })

  it('lists the picked tags first, whole path, and once', () => {
    const out = rows({ raised: ['focus', 'design/color'] })
    expect(out.slice(0, 2).map((r) => [r.tag, r.prefix, r.name, r.raised])).toEqual([
      ['focus', '', 'focus', true],
      ['design/color', 'design/', 'color', true]
    ])
    expect(out.filter((r) => r.tag === 'focus')).toHaveLength(1)
  })

  it('keeps a picked tag with children in the tree too, with its own key', () => {
    const out = rows({ raised: ['design'] })
    expect(out.filter((r) => r.tag === 'design').map((r) => r.raised)).toEqual([true, false])
    expect(new Set(out.map((r) => r.key)).size).toBe(out.length)
  })

  it('drops a picked tag the vault no longer has', () => {
    expect(rows({ raised: ['gone'] }).some((r) => r.tag === 'gone')).toBe(false)
  })

  it('finds by whole tag, then by the start of a part, then inside', () => {
    expect(rows({ query: '#design' }).map((r) => r.tag)).toEqual([
      'design',
      'design/color',
      'project/redesign'
    ])
    expect(rows({ query: 'COL' }).map((r) => [r.prefix, r.name])).toEqual([['design/', 'color']])
    expect(rows({ query: 'zzz' })).toEqual([])
  })

  it('lists whole names when nested tags are off', () => {
    const out = rows({ nested: false })
    expect(out.map((r) => r.name)).toEqual(tags.map(([tag]) => tag))
    expect(out.every((r) => r.depth === 0 && !r.expandable)).toBe(true)
  })
})
