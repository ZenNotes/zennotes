import { describe, expect, it } from 'vitest'
import {
  normalizeLinkSettings,
  normalizeWikilinkOrder,
  orderWikilinkParts,
  resolveWikilinkOrder,
  sayLinks
} from './wikilink-order'

describe('wikilink order settings (#1189)', () => {
  it('reads anything but alias-target as the default order', () => {
    expect(normalizeWikilinkOrder('alias-target')).toBe('alias-target')
    for (const value of ['target-alias', 'gitlab', '', null, undefined, 1]) {
      expect(normalizeWikilinkOrder(value)).toBe('target-alias')
    }
  })

  it('keeps links only when the order is not the default', () => {
    expect(normalizeLinkSettings({ wikilinkOrder: 'alias-target', other: 1 })).toEqual({
      wikilinkOrder: 'alias-target'
    })
    expect(normalizeLinkSettings({ wikilinkOrder: 'target-alias' })).toBeUndefined()
    expect(normalizeLinkSettings({ wikilinkOrder: 'nonsense' })).toBeUndefined()
    expect(normalizeLinkSettings(['alias-target'])).toBeUndefined()
    expect(normalizeLinkSettings(undefined)).toBeUndefined()
  })

  it('resolves the order off a vault.json, normalized or not', () => {
    expect(resolveWikilinkOrder({ links: { wikilinkOrder: 'alias-target' } })).toBe('alias-target')
    expect(resolveWikilinkOrder({ links: 'alias-target' })).toBe('target-alias')
    expect(resolveWikilinkOrder({})).toBe('target-alias')
    expect(resolveWikilinkOrder(null)).toBe('target-alias')
  })
})

describe('sayLinks', () => {
  it('always sends links to a server, {} at the default', () => {
    const settings: { favorites: string[]; links?: { wikilinkOrder?: 'alias-target' } } = {
      favorites: []
    }
    expect(sayLinks(settings)).toEqual({ favorites: [], links: {} })
    expect(sayLinks({ links: { wikilinkOrder: 'alias-target' as const } })).toEqual({
      links: { wikilinkOrder: 'alias-target' }
    })
  })
})

describe('orderWikilinkParts', () => {
  it('reads the note first by default and the label first in the GitLab order', () => {
    expect(orderWikilinkParts('a', 'b', 'target-alias')).toEqual({ target: 'a', label: 'b' })
    expect(orderWikilinkParts('a', 'b', 'alias-target')).toEqual({ target: 'b', label: 'a' })
  })

  it('keeps an embed\'s file first in both orders', () => {
    expect(orderWikilinkParts('pic.png', '300', 'alias-target', true)).toEqual({
      target: 'pic.png',
      label: '300'
    })
  })

  it('names the only part as both note and label', () => {
    expect(orderWikilinkParts('a', undefined, 'alias-target')).toEqual({ target: 'a', label: 'a' })
  })
})
