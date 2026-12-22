import { describe, expect, it } from 'vitest'
import { normalizeSidePanelId, panelsToClose, sideColumns, sideTabs } from './side-panel-tabs'

describe('the side panel of the minimal interface', () => {
  it('draws one panel however many are open', () => {
    expect(sideColumns(['outline', 'comments', 'timeline'], null)).toEqual({
      pinned: null,
      tab: 'outline'
    })
    expect(sideColumns([], null)).toEqual({ pinned: null, tab: null })
  })

  it('gives the pinned panel its own column, only while it is open', () => {
    expect(sideColumns(['outline', 'comments'], 'outline')).toEqual({
      pinned: 'outline',
      tab: 'comments'
    })
    expect(sideColumns(['outline'], 'outline')).toEqual({ pinned: 'outline', tab: null })
    expect(sideColumns(['comments'], 'outline')).toEqual({ pinned: null, tab: 'comments' })
  })

  it('closes the tab it replaces and never the pinned panel', () => {
    expect(panelsToClose(['outline', 'comments'], 'timeline', 'outline')).toEqual(['comments'])
    expect(panelsToClose(['outline', 'comments'], 'outline', 'outline')).toEqual([])
    expect(panelsToClose(['comments'], 'comments', null)).toEqual([])
  })

  it('lists what the note can show, less what is hidden or pinned elsewhere', () => {
    const available = (id: string): boolean => id !== 'calendar'
    expect(
      sideTabs({ available, hidden: ['timeline'], current: 'connections', elsewhere: 'outline' })
    ).toEqual(['connections', 'comments'])
  })

  it('always has a tab for the panel that is showing', () => {
    expect(
      sideTabs({
        available: () => true,
        hidden: ['timeline', 'comments'],
        current: 'timeline',
        elsewhere: null
      })
    ).toEqual(['connections', 'outline', 'calendar', 'timeline'])
  })

  it('drops a saved panel it does not know', () => {
    expect(normalizeSidePanelId('outline')).toBe('outline')
    expect(normalizeSidePanelId('backlinks')).toBeNull()
    expect(normalizeSidePanelId(undefined)).toBeNull()
  })
})
