import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newMcpScope, type McpScope } from '@shared/mcp-scope'
import { runMcpServer } from './server'

// A limit that leaves results out says so, in a text of its own after the list, and one
// that leaves nothing out says nothing (#1208). Mirrors internal/mcp/search_limits_test.go
// in ZenNotes/tui.

let root: string

beforeAll(async () => {
  root = await fsp.mkdtemp(path.join(os.tmpdir(), 'zennotes-mcp-limits-'))
  await fsp.mkdir(path.join(root, '.zennotes'))
  await fsp.writeFile(path.join(root, '.zennotes/vault.json'), '{"primaryNotesLocation":"root"}')
  for (let i = 0; i < 30; i++) {
    const name = `Meeting ${String(i).padStart(2, '0')}.md`
    await fsp.writeFile(path.join(root, name), `${'agenda item\n'.repeat(4)}#work\n`)
  }
})
afterAll(() => fsp.rm(root, { recursive: true, force: true }))

async function connect(scope: McpScope | null): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await runMcpServer({
    resolveTarget: async () => ({ kind: 'local', root }),
    scope,
    transport: serverTransport
  })
  const client = new Client({ name: 'claude-code', version: '0' })
  await client.connect(clientTransport)
  return client
}

const clients: [name: string, visible: number, scope: McpScope | null][] = [
  ['full access', 30, null],
  ['scoped', 29, newMcpScope({ deny: ['Meeting 00.md'] })]
]
describe.each(clients)('a list that was cut short says so (%s)', (_name, visible, scope) => {
  const notes = (shown: number): string =>
    `Only ${shown} of ${visible} matching notes are listed. Pass a higher limit for the rest.`
  const lines = (shown: number): string =>
    `Only the first ${shown} matching lines are listed, and there are more. Pass a higher limit for the rest.`

  it.each([
    ['search_by_title', { query: 'Meeting' }, 20, notes(20)],
    ['search_by_title', { query: 'Meeting', limit: visible }, visible, null],
    ['search_text', { query: 'agenda item' }, 80, lines(80)],
    ['search_text', { query: 'agenda item', limit: 0 }, 80, lines(80)],
    ['search_text', { query: 'agenda item', limit: visible * 4 - 1 }, visible * 4 - 1, lines(visible * 4 - 1)],
    ['search_text', { query: 'agenda item', limit: visible * 4 }, visible * 4, null],
    ['search_by_tag', { tag: 'work', limit: 7 }, 7, notes(7)],
    ['search_by_tag', { tag: 'work' }, visible, null],
    ['list_notes', { limit: 3 }, 3, notes(3)],
    ['list_notes', {}, visible, null]
  ])('%s %j', async (name, args, count, note) => {
    const client = await connect(scope)
    const content = (await client.callTool({ name, arguments: args })).content as { text: string }[]
    await client.close()
    expect(JSON.parse(content[0].text)).toHaveLength(count)
    expect(content.slice(1).map((part) => part.text)).toEqual(note ? [note] : [])
  })
})
