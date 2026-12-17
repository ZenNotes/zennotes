import path from 'node:path'

/**
 * MCP clients start the ZenNotes server as `<ZenNotes binary> <...>/out/main/mcp.js`
 * with ELECTRON_RUN_AS_NODE=1 in the env (see mcp-integrations.ts). When a
 * client drops that variable (Codex's `exec-server`, as launched by the ChatGPT
 * desktop app, is one), Electron ignores the script argument and boots the full
 * desktop app instead: a ZenNotes window opens every time the client starts its
 * MCP servers and closes again when the client hangs up, and the client never
 * gets an MCP server. When ZenNotes is already running, the launch loses the
 * single-instance lock and exits instead, so the MCP server fails silently.
 *
 * This spots that launch so the main process can run the MCP entry in
 * plain-Node mode itself, without ever opening a window. It only matches the
 * mcp.js that ships next to the main bundle, so an arbitrary script path on
 * the command line is still treated as a file to open.
 */
export function findMcpEntryLaunch(input: {
  argv: readonly string[]
  env: Readonly<Record<string, string | undefined>>
  /** Directory holding the compiled main bundle (out/main). */
  mainDir: string
  /** `process.defaultApp`: true in `electron .` dev runs, where argv[1] is the app path. */
  defaultApp: boolean
  platform: NodeJS.Platform
}): { entry: string; args: string[] } | null {
  // Already plain Node: the main bundle would not be running at all.
  if (input.env.ELECTRON_RUN_AS_NODE) return null
  const entryIndex = input.defaultApp ? 2 : 1
  const candidate = input.argv[entryIndex]
  if (!candidate) return null
  const pathApi = input.platform === 'win32' ? path.win32 : path.posix
  const expected = pathApi.join(input.mainDir, 'mcp.js')
  const given = pathApi.resolve(candidate)
  // macOS and Windows file systems are case-insensitive by default.
  const same =
    input.platform === 'linux'
      ? given === expected
      : given.toLowerCase() === expected.toLowerCase()
  if (!same) return null
  return { entry: expected, args: input.argv.slice(entryIndex + 1) }
}
