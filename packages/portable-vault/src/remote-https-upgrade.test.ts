import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'
import type { HttpTransportRequest, HttpTransportResponse } from './host'
import {
  activeRemote,
  connectRemote,
  connectRemoteProfile,
  deleteProfile,
  disconnectRemote,
  listProfiles,
  remoteWorkspaceInfo,
  saveProfile
} from './remote-workspace'
import { MemorySecrets, RecordingHttp, installTestHost as installHost, type TestHost } from '../test/test-host'

// A server behind a proxy that sends http on to https. The saved address stayed
// http, so every request sent the token and the extra headers in the clear
// before it was redirected.
const HTTP = 'http://notes.example.test'
const HTTPS = 'https://notes.example.test'
const TOKEN = 'made-up-token'
const HEADERS = [{ name: 'CF-Access-Client-Secret', value: 'made-up-secret' }]

const json = (data: unknown): HttpTransportResponse => ({ status: 200, headers: { 'content-type': 'application/json' }, data })

function server(request: HttpTransportRequest): HttpTransportResponse {
  const path = new URL(request.url).pathname
  if (path.endsWith('/api/capabilities')) return json({ supportsVaultSelection: false })
  if (path.endsWith('/api/vault')) return json({ root: '/srv/notes', name: 'Server' })
  return json([])
}

/** Port 80 of every host sends the request on to https. */
const redirecting = (request: HttpTransportRequest): HttpTransportResponse => {
  const url = new URL(request.url)
  if (url.protocol !== 'http:' || url.port) return server(request)
  return { status: 301, headers: { Location: `https://${url.host}${url.pathname}` }, data: '' }
}

const carriesSecrets = (request: HttpTransportRequest): boolean =>
  /made-up-/.test(JSON.stringify(request.headers ?? {}))

let host: TestHost
const install = (responder: (request: HttpTransportRequest) => HttpTransportResponse, secrets = new MemorySecrets()): RecordingHttp => {
  const http = new RecordingHttp(responder)
  host = installHost({ http, secrets, shell: { capabilities: { supportsRemoteHeaders: true } } })
  return http
}
const inTheClear = (http: RecordingHttp): HttpTransportRequest[] => http.requests.filter((request) => request.url.startsWith('http:'))

beforeEach(() => { vi.useFakeTimers() })
afterEach(async () => {
  await disconnectRemote().catch(() => {})
  vi.useRealTimers()
})

describe('a server that sends http on to https', () => {
  it('is connected to over https, with nothing secret sent before', async () => {
    const http = install(redirecting)
    await connectRemote(HTTP, TOKEN, { headers: HEADERS })
    assert.equal(remoteWorkspaceInfo()?.baseUrl, HTTPS)
    assert.deepEqual(inTheClear(http).map((request) => request.url), [`${HTTP}/api/capabilities`])
    // The native layer would follow it, and the move would go unseen.
    assert.equal(http.requests[0]!.disableRedirects, true)
    assert.ok(!inTheClear(http).some(carriesSecrets))
    assert.ok(http.requests.slice(1).every(carriesSecrets))
  })

  it('has its saved address moved, and its token and extra headers stay', async () => {
    const http = install(redirecting)
    const saved = await saveProfile({ name: 'Home', baseUrl: HTTP, authToken: TOKEN, headers: HEADERS, vaultPath: '/srv/notes' })
    await connectRemoteProfile(saved.id)
    const [after, ...others] = await listProfiles()
    assert.equal(others.length, 0)
    assert.deepEqual(
      { ...after, lastConnectedAt: null },
      { ...saved, baseUrl: HTTPS, lastConnectedAt: null }
    )
    assert.ok(after!.lastConnectedAt)
    assert.equal(activeRemote()?.profileId, saved.id)

    await disconnectRemote()
    http.requests.length = 0
    await connectRemoteProfile(saved.id)
    assert.deepEqual(inTheClear(http), [])
    assert.ok(http.requests.length >= 2 && http.requests.every(carriesSecrets))
  })

  it('moves without the Keychain: an app closed half way, or a locked one, costs no headers', async () => {
    const secrets = new MemorySecrets()
    const http = install(redirecting, secrets)
    const saved = await saveProfile({ baseUrl: HTTP, authToken: TOKEN, headers: HEADERS })
    secrets.set = async () => { throw new Error('the Keychain is locked') }
    await connectRemoteProfile(saved.id)
    await disconnectRemote()
    http.requests.length = 0
    await connectRemoteProfile(saved.id)
    assert.equal((await listProfiles())[0]!.baseUrl, HTTPS)
    assert.ok(http.requests.length > 0 && http.requests.every(carriesSecrets))
  })

  it('leaves alone a remote that was deleted, or given another address, while it connected', async () => {
    const other = 'https://other.example.test'
    const during = async (change: (id: string) => Promise<unknown>): Promise<string[]> => {
      let id = ''
      const http = install(redirecting)
      const respond = http.responder
      http.responder = async (request) => {
        if (request.url === `${HTTPS}/api/vault`) await change(id)
        return respond(request)
      }
      id = (await saveProfile({ baseUrl: HTTP, authToken: TOKEN, headers: HEADERS })).id
      await connectRemoteProfile(id)
      const after = (await listProfiles()).map((profile) => profile.baseUrl)
      await disconnectRemote()
      return after
    }
    assert.deepEqual(await during((id) => deleteProfile(id)), [])
    assert.deepEqual(await during((id) => saveProfile({ id, baseUrl: other })), [other])
  })

  it('keeps its http address until the https one has answered', async () => {
    const http = install((request) => {
      if (request.url.startsWith('https:')) throw new Error('certificate refused')
      return redirecting(request)
    })
    const saved = await saveProfile({ baseUrl: HTTP, authToken: TOKEN, headers: HEADERS })
    await assert.rejects(connectRemoteProfile(saved.id), /Could not connect to the ZenNotes server at https:\/\/notes/)
    assert.equal((await listProfiles())[0]!.baseUrl, HTTP)
    assert.ok(!inTheClear(http).some(carriesSecrets))
  })

  it('keeps the open tabs saved at the http address', async () => {
    const values = new Map([[`zn-remote-workspace-state:${HTTP}::/srv/notes`, '{"tabs":1}']])
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value)
    })
    install(redirecting)
    await connectRemote(HTTP, TOKEN)
    const { vault } = activeRemote()!
    assert.equal(await vault.readWorkspaceState(), '{"tabs":1}')
    await vault.writeWorkspaceState('{"tabs":2}')
    assert.equal(await vault.readWorkspaceState(), '{"tabs":2}')
    vi.unstubAllGlobals()
  })
})

describe('a server that only has http', () => {
  it.each([
    ['http://notes.example.test', 'http://notes.example.test'],
    ['localhost', 'http://localhost'],
    ['nas.local', 'http://nas.local']
  ])('%s connects as before', async (typed, address) => {
    install(server)
    const saved = await saveProfile({ baseUrl: typed, authToken: TOKEN, headers: HEADERS })
    await connectRemoteProfile(saved.id)
    assert.equal(remoteWorkspaceInfo()?.baseUrl, address)
    assert.equal((await listProfiles())[0]!.baseUrl, address)
  })

  it.each(['localhost:7878', '192.168.1.5:7878', 'nas.local:7878', 'http://notes.example.test:7878'])(
    '%s is not asked first: a port of its own never moves to https',
    async (typed) => {
      const http = install(redirecting)
      await connectRemote(typed, TOKEN, { headers: HEADERS })
      assert.equal(remoteWorkspaceInfo()?.baseUrl, `http://${typed.replace('http://', '')}`)
      assert.deepEqual(http.requests.slice(0, 2).map((request) => new URL(request.url).pathname), ['/api/capabilities', '/api/vault'])
      assert.ok(http.requests.every(carriesSecrets))
    }
  )
})

describe('a public name typed without a scheme', () => {
  it('goes to https at once, and never falls back to http', async () => {
    const http = install(() => { throw new Error('connection refused') })
    await assert.rejects(connectRemote('notes.example.test', TOKEN, { headers: HEADERS }), /Could not connect/)
    assert.deepEqual(http.requests.map((request) => request.url), [`${HTTPS}/api/capabilities`])
  })
})
