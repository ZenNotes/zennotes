import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBackend, servedTarget } from '../backend'
import { VaultSession } from '../../mcp/server'
import type { VaultTarget } from '../vault-target'

// A server behind a proxy that sends http on to https, given to zn or to an
// assistant by its http address. Every call sent the token, the gateway's
// headers and the note over http first.
const HTTP = 'http://notes.example.test'
const HTTPS = 'https://notes.example.test'
const TOKEN = 'made-up-token'

interface Sent {
  method: string
  url: string
  token: string | null
  gateway: boolean
  body: boolean
}
let sent: Sent[]
let configDir: string

/** `http` answers the http side; the https side is a server that needs TOKEN. */
function answering(http: (url: string) => Response | Promise<Response>): void {
  sent = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers)
      const token = headers.get('authorization')?.replace('Bearer ', '') ?? null
      sent.push({ method: init.method ?? 'GET', url, token, gateway: headers.has('x-gateway'), body: init.body != null })
      if (url.startsWith('http:')) return await http(url)
      if (token !== TOKEN) return new Response('unauthorized', { status: 401 })
      if (url.endsWith('/api/vault')) return Response.json({ root: '/srv/notes', name: 'notes' })
      return Response.json(url.endsWith('/settings') ? { primaryNotesLocation: 'inbox' } : [])
    })
  )
}
const toHttps = (url: string): Response =>
  new Response(null, { status: 308, headers: { location: url.replace('http:', 'https:') } })
const overHttp = (): Sent[] => sent.filter((request) => request.url.startsWith('http:'))
const PROBE: Sent = { method: 'GET', url: `${HTTP}/api/capabilities`, token: null, gateway: false, body: false }

const server = (authToken: string | null = TOKEN, baseUrl = HTTP, name = ''): VaultTarget => ({
  kind: 'remote',
  name,
  baseUrl,
  authToken
})
const saveToken = (url: string): Promise<void> =>
  fsp.writeFile(path.join(configDir, 'credentials.toml'), `[tokens]\n"${url}" = "${TOKEN}"\n`)

beforeEach(async () => {
  configDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zn-https-'))
  vi.stubEnv('ZENNOTES_CONFIG_DIR', configDir)
  vi.stubEnv('ZENNOTES_REMOTE_HEADERS', 'X-Gateway: made-up-secret')
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await fsp.rm(configDir, { recursive: true, force: true })
})

describe('a server given by an http address that sends requests on to https', () => {
  it('is asked once without credentials, and every request then goes to https', async () => {
    answering(toHttps)
    const backend = createBackend(server())
    await Promise.all([backend.listNotes(), backend.listFolders()])
    await backend.writeNote('inbox/A.md', 'private')
    await backend.readAsset('a.png')
    await backend.importAsset('a.png', new Uint8Array([1]))
    expect(overHttp()).toEqual([PROBE])
    const rest = sent.slice(1)
    expect(rest).toHaveLength(5)
    for (const request of rest) {
      expect(request).toMatchObject({ token: TOKEN, gateway: true })
      expect(request.url).toContain(`${HTTPS}/api/`)
    }
  })

  it('is described by the address that answered and the name it was saved under', async () => {
    answering(toHttps)
    expect(await createBackend(server()).describe()).toMatchObject({ baseUrl: HTTPS, name: '' })
    expect(await createBackend(server(TOKEN, HTTP, 'home')).describe()).toMatchObject({ baseUrl: HTTPS, name: 'home' })
  })

  it('gets the token saved for its https address, where the app moves it', async () => {
    await saveToken(HTTPS)
    answering(toHttps)
    expect(await createBackend(server(null)).listNotes()).toEqual([])
    expect(overHttp()).toEqual([PROBE])
  })

  it('a token saved for https stays home when the server answers over http', async () => {
    await saveToken(HTTPS)
    answering(() => Response.json([]))
    await createBackend(server(null)).listNotes()
    expect(sent).toMatchObject([PROBE, { url: `${HTTP}/api/notes`, token: null }])
  })

  it('a server that was away is asked again, still before anything secret', async () => {
    answering(() => Promise.reject(new TypeError('fetch failed')))
    const backend = createBackend(server())
    await expect(backend.writeNote('inbox/A.md', 'private')).rejects.toThrow('Could not connect')
    expect(sent).toEqual([PROBE])
    answering(toHttps)
    await backend.writeNote('inbox/A.md', 'private')
    expect(overHttp()).toEqual([PROBE])
  })

  it("an assistant's session asks for the address once a call and never switches vaults over it", async () => {
    await saveToken(HTTPS)
    answering(toHttps)
    const session = new VaultSession(async () => server(null), createBackend, false, servedTarget)
    const first = await session.backendFor(false)
    await first.backend.listNotes()
    const second = await session.backendFor(false)
    await second.backend.writeNote('inbox/A.md', 'private')
    expect(second.backend).toBe(first.backend)
    expect(second.target).toMatchObject({ baseUrl: HTTPS, authToken: TOKEN, vaultPath: '/srv/notes' })
    expect(overHttp()).toEqual([PROBE, PROBE])
  })
})

it('a server with a port of its own, or on https, is not asked anything extra', async () => {
  answering(() => Response.json([]))
  await createBackend(server(TOKEN, 'http://192.168.1.5:7878')).listNotes()
  await createBackend(server(TOKEN, HTTPS)).listNotes()
  expect(sent.map((request) => request.url)).toEqual(['http://192.168.1.5:7878/api/notes', `${HTTPS}/api/notes`])
})
