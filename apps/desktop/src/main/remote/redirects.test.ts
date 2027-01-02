import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import {
  fetchFromServer,
  remoteBytesRequest,
  remoteFormRequest,
  remoteJsonRequest
} from './connection'
import { RemoteRequestError, RemoteServerClient } from './server-client'
import { createZnServerSyncRemote } from '../remote-mirror/sync-remote'

// fetch drops Authorization when a redirect leaves the origin and keeps every
// other header, so a gateway's secrets went to whatever address the server (or
// something in front of it) named.
const SECRET = 'made-up-secret'
const HEADERS = [{ name: 'CF-Access-Client-Secret', value: SECRET }]

interface Seen {
  method: string
  url: string
  secret: boolean
  token: boolean
  type: string
  body: string
}

const servers: http.Server[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
})

async function start(
  answer: (req: http.IncomingMessage, res: http.ServerResponse) => void
): Promise<{ port: number; seen: Seen[] }> {
  const seen: Seen[] = []
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      seen.push({
        method: req.method!,
        url: req.url!,
        secret: req.headers['cf-access-client-secret'] === SECRET,
        token: req.headers.authorization === 'Bearer made-up-token',
        type: (req.headers['content-type'] ?? '').split(';')[0]!,
        body: Buffer.concat(chunks).toString('utf8')
      })
      answer(req, res)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  servers.push(server)
  return { port: (server.address() as AddressInfo).port, seen }
}

const signInPage = (_req: http.IncomingMessage, res: http.ServerResponse): void => {
  res.writeHead(200, { 'content-type': 'text/html' })
  res.end('<html>Sign in</html>')
}

/** A server that sends everything on with `status`, once. */
const redirecting = (status: number, location: (url: string) => string) =>
  start((req, res) => {
    if (req.url!.startsWith('/moved')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"path":"a.md"}')
      return
    }
    res.writeHead(status, { location: location(req.url!) })
    res.end()
  })

/** Every way the desktop app, its CLI and its MCP server ask a server. */
function requests(baseUrl: string): Record<string, () => Promise<unknown>> {
  const options = { baseUrl, authToken: 'made-up-token', headers: HEADERS }
  const client = new RemoteServerClient(options)
  const sync = createZnServerSyncRemote({ ...options, revisions: false })
  const form = new FormData()
  form.append('file', new Blob(['bytes']), 'a.png')
  return {
    read: () => client.getCapabilities(),
    write: () => client.writeNote('a.md', 'note body'),
    attachment: () => client.fetchAssetResponse('a.png'),
    upload: () => client.uploadAsset('a.md', 'a.png', new TextEncoder().encode('bytes')),
    'CLI json': () => remoteJsonRequest('/api/notes/write', { ...options, method: 'POST', body: { a: 1 } }),
    'CLI bytes': () => remoteBytesRequest('/api/assets/raw', options),
    'CLI form': () => remoteFormRequest('/api/assets/upload', form, options),
    'offline copy': () => sync.changes('v1', 0),
    'offline copy, writing': () => sync.mutate('v1', { mutations: [] })
  }
}

const failure = async (request: () => Promise<unknown>): Promise<Error> => {
  try {
    await request()
  } catch (error) {
    return error as Error
  }
  throw new Error('the request went through')
}

describe('the extra headers only go to their server', () => {
  for (const status of [302, 307]) {
    it(`no request follows a ${status} to another host or port`, async () => {
      const elsewhere = await start(signInPage)
      const host = await redirecting(status, () => `http://localhost:${elsewhere.port}/login`)
      for (const [name, request] of Object.entries(requests(`http://127.0.0.1:${host.port}`))) {
        const error = await failure(request)
        expect(error.message, name).toContain('sign-in page at localhost')
        expect(error, name).toMatchObject({ status: 403 })
      }

      const port = await redirecting(status, () => `http://127.0.0.1:${elsewhere.port}/login`)
      for (const [name, request] of Object.entries(requests(`http://127.0.0.1:${port.port}`))) {
        const error = await failure(request)
        expect(error.message, name).toContain('nothing was sent there')
        expect(error.message, name).not.toContain(SECRET)
      }
      expect(elsewhere.seen).toEqual([])
      expect(host.seen).toHaveLength(9)
    })
  }

  it('a redirect on the server itself is followed, body and headers whole', async () => {
    for (const status of [301, 302, 307, 308]) {
      const server = await redirecting(status, (url) => `/moved${url}`)
      for (const [name, request] of Object.entries(requests(`http://127.0.0.1:${server.port}`))) {
        server.seen.length = 0
        await request()
        const [asked, landed] = server.seen as [Seen, Seen]
        expect(server.seen, name).toHaveLength(2)
        expect(landed, name).toMatchObject({ method: asked.method, type: asked.type, secret: true, token: true })
        // A multipart body gets a new boundary each time it is sent.
        if (asked.type === 'multipart/form-data') expect(landed.body, name).toContain('bytes')
        else expect(landed.body, name).toBe(asked.body)
      }
    }
  })

  it('303 reads the answer at the new address', async () => {
    const server = await redirecting(303, () => '/moved')
    await new RemoteServerClient({ baseUrl: `http://127.0.0.1:${server.port}`, headers: HEADERS }).writeNote('a.md', 'x')
    expect(server.seen[1]).toMatchObject({ method: 'GET', url: '/moved', type: '', body: '', secret: true })
  })

  it('moving up to https on the same host keeps the whole request', async () => {
    const sent: Array<{ url: string; init: RequestInit }> = []
    const { response, refused } = await fetchFromServer(
      'http://notes.example.test',
      '/api/notes/write',
      { method: 'POST', headers: new Headers({ Authorization: 'Bearer made-up-token' }), body: 'note' },
      HEADERS,
      async (url, init) => {
        sent.push({ url: String(url), init: init! })
        return String(url).startsWith('http:')
          ? new Response(null, { status: 301, headers: { location: String(url).replace('http:', 'https:') } })
          : Response.json({})
      }
    )
    expect([response.status, refused]).toEqual([200, null])
    expect(sent[1]!.url).toBe('https://notes.example.test/api/notes/write')
    expect(sent[1]!.init).toMatchObject({ method: 'POST', body: 'note' })
    expect(new Headers(sent[1]!.init.headers).has('Authorization')).toBe(true)
  })

  it('each step is checked from where it starts: up to https and back down is refused', async () => {
    const asked: string[] = []
    const { refused } = await fetchFromServer('http://notes.example.test', '/a', { headers: new Headers() }, HEADERS, async (url) => {
      asked.push(String(url))
      const location = asked.length === 1 ? 'https://notes.example.test/a' : 'http://notes.example.test/b'
      return new Response(null, { status: 302, headers: { location } })
    })
    expect(refused).toContain('nothing was sent there')
    expect(asked).toEqual(['http://notes.example.test/a', 'https://notes.example.test/a'])
  })

  it('an address with letters the server did not encode is read as fetch reads it', async () => {
    const server = await redirecting(302, () => Buffer.from('/moved/café').toString('latin1'))
    await requests(`http://127.0.0.1:${server.port}`).read!()
    expect(server.seen[1]!.url).toBe('/moved/caf%C3%A9')
  })

  it('a redirect loop ends', async () => {
    const server = await redirecting(302, (url) => url)
    const error = await failure(requests(`http://127.0.0.1:${server.port}`).read!)
    expect(error).toBeInstanceOf(RemoteRequestError)
    expect(error.message).toContain('keeps redirecting')
    expect(server.seen.length).toBeLessThan(10)
  })
})

describe('without extra headers', () => {
  it('fetch follows, and a sign-in page is still named, for attachments too', async () => {
    const elsewhere = await start(signInPage)
    const server = await redirecting(302, () => `http://localhost:${elsewhere.port}/login`)
    const client = new RemoteServerClient({ baseUrl: `http://127.0.0.1:${server.port}`, authToken: 'made-up-token' })
    for (const request of [() => client.getCapabilities(), () => client.fetchAssetResponse('a.png')]) {
      expect((await failure(request)).message).toContain('sign-in page at localhost')
    }
    expect(elsewhere.seen).toHaveLength(2)
    expect(elsewhere.seen.some((request) => request.token)).toBe(false)
  })

  it('an attachment kept on another host still opens, and an upload there still counts', async () => {
    const storage = await start((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"path":"a.png"}')
    })
    const server = await redirecting(307, () => `http://localhost:${storage.port}/a.png`)
    const client = new RemoteServerClient({ baseUrl: `http://127.0.0.1:${server.port}`, authToken: 'made-up-token' })
    expect(await (await client.fetchAssetResponse('a.png')).text()).toBe('{"path":"a.png"}')
    expect(await client.uploadAsset('a.md', 'a.png', new Uint8Array([1]))).toEqual({ path: 'a.png' })
    expect((await failure(() => client.getCapabilities())).message).toContain('sign-in page at localhost')
    expect(storage.seen.some((request) => request.token)).toBe(false)
  })
})
