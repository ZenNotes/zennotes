import { describe, expect, it } from 'vitest'
import {
  parseRegQuery,
  pathListHas,
  splitPathList,
  withoutPathEntry,
  withPathEntry,
} from './windows-user-path'

const env = { USERPROFILE: 'C:\\Users\\Ada', APPDATA: 'C:\\Users\\Ada\\AppData\\Roaming' }
const bin = 'C:\\Users\\Ada\\AppData\\Roaming\\ZenNotes\\cli\\bin'

describe('the Windows user PATH (#1141)', () => {
  it('reads reg.exe output and keeps the value type', () => {
    const out =
      '\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    %USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps;C:\\tools\r\n\r\n'
    expect(parseRegQuery(out)).toEqual({
      value: '%USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps;C:\\tools',
      type: 'REG_EXPAND_SZ',
      exists: true,
    })
    expect(parseRegQuery('\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_SZ    \r\n')).toEqual({
      value: '',
      type: 'REG_SZ',
      exists: true,
    })
    expect(parseRegQuery('ERROR: The system was unable to find the specified registry key or value.')).toBeNull()
  })

  it('finds an entry however it is written: case, trailing slash, quotes, %VARIABLES%', () => {
    expect(pathListHas(`C:\\tools;${bin.toUpperCase()}\\`, bin, env)).toBe(true)
    expect(pathListHas(`"${bin}"`, bin, env)).toBe(true)
    expect(pathListHas('%APPDATA%\\ZenNotes\\cli\\bin', bin, env)).toBe(true)
    expect(pathListHas('C:\\tools;C:\\Users\\Ada\\bin', bin, env)).toBe(false)
  })

  it('appends once, and never to an empty or trailing-semicolon value twice', () => {
    expect(withPathEntry('', bin, env)).toBe(bin)
    expect(withPathEntry('C:\\tools;', bin, env)).toBe(`C:\\tools;${bin}`)
    expect(withPathEntry(`C:\\tools;${bin}`, bin, env)).toBeNull()
  })

  it('removes only the entries that name the folder and keeps every other spelling', () => {
    const value = `%USERPROFILE%\\x;;${bin};C:\\tools;%APPDATA%\\ZenNotes\\cli\\bin\\`
    expect(withoutPathEntry(value, bin, env)).toBe('%USERPROFILE%\\x;;C:\\tools')
    expect(withoutPathEntry('C:\\tools', bin, env)).toBeNull()
    expect(splitPathList(' a ; ;b;')).toEqual(['a', 'b'])
  })
})
