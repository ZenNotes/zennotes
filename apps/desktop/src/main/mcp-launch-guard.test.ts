import { describe, expect, it } from 'vitest'
import { findMcpEntryLaunch } from './mcp-launch-guard'

describe('an MCP launch without ELECTRON_RUN_AS_NODE does not open the app', () => {
  const mainDir = '/Applications/ZenNotes.app/Contents/Resources/app.asar/out/main'
  const exe = '/Applications/ZenNotes.app/Contents/MacOS/ZenNotes'
  const base = {
    argv: [exe, `${mainDir}/mcp.js`],
    env: {},
    mainDir,
    defaultApp: false,
    platform: 'darwin' as NodeJS.Platform
  }

  it('runs the bundled MCP entry when a client drops the env variable', () => {
    expect(findMcpEntryLaunch(base)).toEqual({ entry: `${mainDir}/mcp.js`, args: [] })
  })

  it('passes the scope arguments through to the MCP entry', () => {
    expect(
      findMcpEntryLaunch({ ...base, argv: [...base.argv, '--vault', '/tmp/v'] })
    ).toEqual({ entry: `${mainDir}/mcp.js`, args: ['--vault', '/tmp/v'] })
  })

  it('leaves a plain-Node launch alone', () => {
    expect(findMcpEntryLaunch({ ...base, env: { ELECTRON_RUN_AS_NODE: '1' } })).toBeNull()
  })

  it('starts the app normally with no arguments', () => {
    expect(findMcpEntryLaunch({ ...base, argv: [exe] })).toBeNull()
  })

  it('opens any other file passed on the command line', () => {
    expect(findMcpEntryLaunch({ ...base, argv: [exe, '/Users/me/notes/mcp.js'] })).toBeNull()
    expect(findMcpEntryLaunch({ ...base, argv: [exe, '/Users/me/notes/todo.md'] })).toBeNull()
  })

  it('matches the path case-insensitively on macOS', () => {
    expect(
      findMcpEntryLaunch({ ...base, argv: [exe, `${mainDir.toLowerCase()}/MCP.js`] })
    ).not.toBeNull()
  })

  it('matches the path exactly on Linux', () => {
    const linux = { ...base, platform: 'linux' as NodeJS.Platform }
    expect(findMcpEntryLaunch(linux)).not.toBeNull()
    expect(findMcpEntryLaunch({ ...linux, argv: [exe, `${mainDir}/MCP.js`] })).toBeNull()
  })

  it('handles Windows paths', () => {
    const winDir = 'C:\\Program Files\\ZenNotes\\resources\\app.asar\\out\\main'
    expect(
      findMcpEntryLaunch({
        ...base,
        platform: 'win32',
        mainDir: winDir,
        argv: ['C:\\Program Files\\ZenNotes\\ZenNotes.exe', `${winDir}\\mcp.js`]
      })
    ).toEqual({ entry: `${winDir}\\mcp.js`, args: [] })
  })

  it('looks one argument further in dev runs, where argv[1] is the app path', () => {
    expect(
      findMcpEntryLaunch({
        ...base,
        defaultApp: true,
        argv: ['/dev/electron', '/dev/zennotes', `${mainDir}/mcp.js`]
      })
    ).toEqual({ entry: `${mainDir}/mcp.js`, args: [] })
  })
})
