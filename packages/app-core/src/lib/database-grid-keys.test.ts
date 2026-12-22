import { describe, expect, it } from 'vitest'
import {
  DATABASE_FORMAT_KEYS,
  databaseFormatTool,
  databaseGridChord,
  databaseGridKeyAction
} from './database-grid-keys'

// Every letter (and Vim symbol) the grid answers with Vim mode on.
const VIM_KEYS: Array<[string, string]> = [
  ['j', 'down'],
  ['k', 'up'],
  ['h', 'left'],
  ['l', 'right'],
  ['H', 'move-column-left'],
  ['L', 'move-column-right'],
  ['0', 'first-column'],
  ['^', 'first-column'],
  ['$', 'last-column'],
  ['G', 'last-row'],
  ['g', 'g'],
  ['d', 'd'],
  ['i', 'edit'],
  ['x', 'select'],
  ['o', 'open-page'],
  ['O', 'create-pages'],
  ['c', 'columns'],
  ['m', 'menu'],
  ['a', 'add-row'],
  ['v', 'block'],
  ['V', 'row-block'],
  ['f', 'f'],
  ['=', 'formula']
]

// What stays with Vim mode off: the arrows, Enter, Space, Escape, the menu
// keys, and Delete / Backspace (whose deletion always asks first).
const UNIVERSAL_KEYS: Array<[{ key: string; shiftKey?: boolean }, string]> = [
  [{ key: 'ArrowDown' }, 'down'],
  [{ key: 'ArrowUp' }, 'up'],
  [{ key: 'ArrowLeft' }, 'left'],
  [{ key: 'ArrowRight' }, 'right'],
  [{ key: 'Enter' }, 'edit'],
  [{ key: ' ' }, 'space'],
  [{ key: 'Escape' }, 'escape'],
  [{ key: 'ContextMenu' }, 'menu'],
  [{ key: 'F10', shiftKey: true }, 'menu'],
  [{ key: 'Delete' }, 'delete'],
  [{ key: 'Backspace' }, 'delete']
]

describe('databaseGridKeyAction: the grid keys and Vim mode', () => {
  it('answers every grid letter with Vim mode on', () => {
    for (const [key, action] of VIM_KEYS) {
      expect(databaseGridKeyAction({ key, shiftKey: key !== key.toLowerCase() }, true), key).toBe(action)
    }
  })

  it('answers no letter, digit or Vim symbol with Vim mode off', () => {
    for (const [key] of VIM_KEYS) {
      expect(databaseGridKeyAction({ key, shiftKey: key !== key.toLowerCase() }, false), key).toBeNull()
    }
    // Nor any other letter: typing never acts on the grid with Vim off.
    for (const key of 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      expect(databaseGridKeyAction({ key }, false), key).toBeNull()
    }
  })

  it('keeps the arrows, Enter, Space, Escape, the menu keys and Delete in both modes', () => {
    for (const vim of [true, false]) {
      for (const [event, action] of UNIVERSAL_KEYS) {
        expect(databaseGridKeyAction(event, vim), `${event.key} vim=${vim}`).toBe(action)
      }
    }
  })

  it('leaves F10 without Shift, and every chord, to the app', () => {
    expect(databaseGridKeyAction({ key: 'F10' }, true)).toBeNull()
    for (const vim of [true, false]) {
      expect(databaseGridKeyAction({ key: 'j', ctrlKey: true }, vim)).toBeNull()
      expect(databaseGridKeyAction({ key: 'ArrowDown', metaKey: true }, vim)).toBeNull()
      expect(databaseGridKeyAction({ key: 'Enter', altKey: true }, vim)).toBeNull()
    }
  })

  it('stretches a block with Shift and an arrow in both modes', () => {
    for (const vim of [true, false]) {
      expect(databaseGridKeyAction({ key: 'ArrowDown', shiftKey: true }, vim)).toBe('extend-down')
      expect(databaseGridKeyAction({ key: 'ArrowLeft', shiftKey: true }, vim)).toBe('extend-left')
    }
  })

  it('has a letter of its own for every tool of the formatting bar', () => {
    const keys = Object.values(DATABASE_FORMAT_KEYS)
    expect(new Set(keys).size).toBe(keys.length)
    for (const [tool, key] of Object.entries(DATABASE_FORMAT_KEYS)) expect(databaseFormatTool({ key })).toBe(tool)
    expect(databaseFormatTool({ key: 'z' })).toBeNull()
    expect(databaseFormatTool({ key: 'b', metaKey: true })).toBeNull()
  })

  it('takes Mod+B and Mod+I, with the platform’s own Mod', () => {
    expect(databaseGridChord({ key: 'b', metaKey: true }, true)).toBe('bold')
    expect(databaseGridChord({ key: 'i', ctrlKey: true }, false)).toBe('italic')
    expect(databaseGridChord({ key: 'b', ctrlKey: true }, true)).toBeNull()
    expect(databaseGridChord({ key: 'b', metaKey: true, shiftKey: true }, true)).toBeNull()
    expect(databaseGridChord({ key: 'b' }, true)).toBeNull()
  })

  it('never resolves a key named like an object property', () => {
    expect(databaseGridKeyAction({ key: 'constructor' }, true)).toBeNull()
    expect(databaseGridKeyAction({ key: 'toString' }, false)).toBeNull()
  })
})
