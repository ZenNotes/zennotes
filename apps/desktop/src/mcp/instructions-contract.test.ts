// What an MCP client is told when it connects is the same whichever program
// answers: this app's bundled server or the Go `zn mcp` (ZenNotes/tui). The
// words live here, in instructions.ts. The contract fixture is a copy of them
// that the Go repository vendors and holds its own text to, in
// internal/mcp/instructions_contract_test.go, so that changing them here
// without bringing zn along fails a test there.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MCP_SERVER_INSTRUCTIONS } from './instructions'

const fixture = fileURLToPath(
  new URL('../../../../packages/bridge-contract/fixtures/mcp-instructions.md', import.meta.url)
)

describe('the MCP instructions shared with zn', () => {
  it('are the ones in the contract fixture, byte for byte', () => {
    // A text file ends with a newline; the instructions themselves do not.
    const expected = `${MCP_SERVER_INSTRUCTIONS}\n`
    if (process.env['UPDATE_CONTRACT_FIXTURES'] === '1') {
      writeFileSync(fixture, expected)
      return
    }
    // Changed the instructions? Run this test once with
    // UPDATE_CONTRACT_FIXTURES=1, then `npm run sync:contract-fixtures -- --tui
    // <tui checkout>` and bring zn's text along in that repository.
    expect(readFileSync(fixture, 'utf8')).toBe(expected)
  })

  it('do not end in blank space, which the copy could not show', () => {
    expect(MCP_SERVER_INSTRUCTIONS).toBe(MCP_SERVER_INSTRUCTIONS.trimEnd())
    expect(MCP_SERVER_INSTRUCTIONS).not.toContain('\r')
  })
})
