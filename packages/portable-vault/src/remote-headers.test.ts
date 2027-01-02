import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'
import type { HttpTransportRequest, HttpTransportResponse } from './host'
import { RemoteClient, RemoteRequestError, normalizeBaseUrl } from './remote-client'
import { RemoteVault } from './remote-vault'
import { createPortableBridge } from './portable-bridge'
import {
  REMOTE_POLL_MS,
  activeRemote,
  connectRemote,
  connectRemoteProfile,
  deleteProfile,
  disconnectRemote,
  listProfiles,
  saveProfile
} from './remote-workspace'
import { MemorySecrets, RecordingHttp, installTestHost as installHost, type TestHost } from '../test/test-host'

// A phone that offers the headers, as the iPhone does.
const installTestHost: typeof installHost = (overrides = {}) =>
  installHost({ ...overrides, shell: { ...overrides.shell, capabilities: { supportsRemoteHeaders: true } } })

// zennotesios#131, the phones' half of #1091: a self-hosted server behind an
// access gateway is only reachable with extra headers on every request.
const BASE = 'https://notes.example.test'
const SECRET = 'made-up-secret'
const HEADERS = [
  { name: 'CF-Access-Client-Id', value: 'made-up-id.access' },
  { name: 'CF-Access-Client-Secret', value: SECRET }
]

const passes = (request: HttpTransportRequest): boolean =>
  request.headers?.['CF-Access-Client-Id'] === HEADERS[0]!.value &&
  request.headers?.['CF-Access-Client-Secret'] === SECRET

const html = (status: number, more: Partial<HttpTransportResponse> = {}): HttpTransportResponse => ({
  status, headers: { 'content-type': 'text/html; charset=utf-8' }, data: '<html><body>Sign in</body></html>', ...more
})
const json = (data: unknown): HttpTransportResponse => ({ status: 200, headers: { 'content-type': 'application/json' }, data })

/** The server, as it answers once the gateway lets a request through. */
function server(request: HttpTransportRequest): HttpTransportResponse {
  const path = new URL(request.url).pathname
  if (path === '/api/capabilities') return json({ supportsAssetOps: true, supportsVaultSelection: true, reportsMissingAsNotFound: true })
  if (path === '/api/vault') return json({ root: '/srv/notes', name: 'Server' })
  if (path === '/api/notes') return json([])
  if (path === '/api/assets/raw') return { status: 200, headers: { 'Content-Type': 'image/png' }, data: 'AQID' }
  return json({})
}

function gated(refuse: (request: HttpTransportRequest) => HttpTransportResponse = () => html(403)): RecordingHttp {
  return new RecordingHttp((request) => (passes(request) ? server(request) : refuse(request)))
}

const message = async (run: Promise<unknown>): Promise<string> => {
  const error = await run.then(() => null, (reason: unknown) => reason)
  assert.ok(error instanceof Error, 'expected it to fail')
  return error.message
}

afterEach(async () => {
  await disconnectRemote().catch(() => {})
  vi.useRealTimers()
})

describe('every request to the server carries the extra headers', () => {
  // The client is the only thing that talks to the server, so calling all of
  // it is calling every path. A method added later is covered by being here.
  it('whatever the client is asked to do, and the token stays beside them', async () => {
    const host = installTestHost({ http: gated() })
    const client = new RemoteClient({ baseUrl: BASE, authToken: 'made-up-token', headers: HEADERS })
    const internal = new Set(['constructor', 'authToken', 'setCredentials', 'headers', 'send', 'request', 'requestFollowingHere', 'jsonRequest'])
    const methods = Object.getOwnPropertyNames(RemoteClient.prototype).filter((name) => !internal.has(name))
    assert.ok(methods.length > 40)
    for (const name of methods) {
      const before = host.http.requests.length
      await (client as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>)[name]!('a', 'b', 'c')
      assert.ok(host.http.requests.length > before, `${name} sent nothing`)
    }
    for (const request of host.http.requests) {
      assert.ok(passes(request), request.url)
      assert.equal(request.headers?.Authorization, 'Bearer made-up-token', request.url)
      // Never in the address, where a proxy would log it.
      assert.ok(!request.url.includes(SECRET))
      // iOS would write the answer to its cache on disk, this request's
      // headers beside it.
      assert.equal(request.headers?.['Cache-Control'], 'no-store', request.url)
    }
  })

  it('a Cache-Control of the user\'s own does not put them back on disk', async () => {
    const http = new RecordingHttp(server)
    installTestHost({ http })
    await new RemoteClient({ baseUrl: BASE, headers: [...HEADERS, { name: 'cache-control', value: 'max-age=60' }] }).listNotes()
    const sent = Object.entries(http.requests[0]!.headers ?? {}).filter(([name]) => /^cache-control$/i.test(name))
    assert.deepEqual(sent, [['Cache-Control', 'no-store']])
  })

  it('the connect handshake and the live-change poll too', async () => {
    vi.useFakeTimers()
    const host = installTestHost({ http: gated() })
    const bridge = createPortableBridge(host)
    await bridge.connectRemoteWorkspace(BASE, null, HEADERS)
    await vi.advanceTimersByTimeAsync(REMOTE_POLL_MS * 2)
    const paths = host.http.requests.map((request) => new URL(request.url).pathname)
    assert.deepEqual(paths.slice(0, 2), ['/api/capabilities', '/api/vault'])
    assert.ok(paths.filter((path) => path === '/api/notes').length >= 2)
    assert.ok(host.http.requests.every(passes))
  })

  it('a list that breaks the rules is refused before anything is sent', async () => {
    const host = installTestHost({ http: gated() })
    assert.match(
      await message(connectRemote(BASE, null, { headers: [...HEADERS, { name: 'Host', value: 'elsewhere' }] })),
      /Line 3: Host is set by the connection itself/
    )
    assert.equal(host.http.requests.length, 0)
  })
})

describe('the extra headers only go to their server', () => {
  const redirect = (location: string, status = 302) => () => ({ status, headers: { location }, data: '' })

  it('a redirect to another host is not followed', async () => {
    const http = new RecordingHttp(redirect('https://team.cloudflareaccess.test/login'))
    installTestHost({ http })
    const text = await message(new RemoteClient({ baseUrl: BASE, headers: HEADERS }).getCapabilities())
    assert.match(text, /sign-in page at team\.cloudflareaccess\.test/)
    assert.equal(http.requests.length, 1)
    assert.equal(http.requests[0]!.disableRedirects, true)
  })

  it('nor one to another port, or down to http', async () => {
    for (const location of ['https://notes.example.test:9443/', 'http://notes.example.test/']) {
      const http = new RecordingHttp(redirect(location))
      installTestHost({ http })
      const text = await message(new RemoteClient({ baseUrl: BASE, headers: HEADERS }).listNotes())
      assert.match(text, /nothing was sent there/)
      assert.ok(!text.includes(SECRET))
      assert.equal(http.requests.length, 1)
    }
  })

  it('moving up to https on the same host keeps the whole request', async () => {
    const http = new RecordingHttp((request) =>
      request.url.startsWith('http:')
        ? { status: 301, headers: { Location: request.url.replace('http:', 'https:') }, data: '' }
        : json({ path: 'a.md' })
    )
    installTestHost({ http })
    await new RemoteClient({ baseUrl: 'http://notes.example.test', headers: HEADERS }).writeNote('a.md', 'body')
    const last = http.requests.at(-1)!
    assert.equal(last.url, 'https://notes.example.test/api/notes/write')
    assert.equal(last.method, 'POST')
    assert.deepEqual(last.data, { path: 'a.md', body: 'body' })
    assert.ok(passes(last))
  })

  it('a redirect loop ends', async () => {
    const http = new RecordingHttp(redirect('/api/capabilities'))
    installTestHost({ http })
    assert.match(await message(new RemoteClient({ baseUrl: BASE, headers: HEADERS }).getCapabilities()), /keeps redirecting/)
    assert.ok(http.requests.length < 10)
  })

  it('without extra headers the native layer follows redirects as it did', async () => {
    const http = new RecordingHttp(() => json({}))
    installTestHost({ http })
    await new RemoteClient({ baseUrl: BASE, authToken: 'made-up-token' }).getCapabilities()
    assert.equal(http.requests[0]!.disableRedirects, undefined)
    assert.deepEqual(http.requests[0]!.headers, { Authorization: 'Bearer made-up-token' })
  })
})

describe('a gateway in the way is named', () => {
  const without = (response: HttpTransportResponse) => {
    installTestHost({ http: new RecordingHttp(() => response) })
    return new RemoteClient({ baseUrl: BASE })
  }

  it('an HTML refusal', async () => {
    for (const status of [401, 403]) {
      const text = await message(without(html(status)).getCapabilities())
      assert.match(text, /refused the request.*check the extra headers/)
      assert.ok(!text.includes('<'))
    }
  })

  it('a sign-in page the native layer was redirected to', async () => {
    const text = await message(without(html(200, { url: 'https://team.cloudflareaccess.test/login' })).getCapabilities())
    assert.match(text, /sign-in page at team\.cloudflareaccess\.test/)
  })

  it('a sign-in page on the server\'s own address, for notes, images and uploads', async () => {
    const page = html(200, { url: `${BASE}/login` })
    assert.match(await message(without(page).listNotes()), /answered with a web page instead of ZenNotes data/)
    assert.match(await message(without(page).fetchAssetBase64('assets/a.png')), /web page/)
    assert.match(await message(without(page).uploadAsset('a.png', 'AQID')), /web page/)
  })

  it('an attachment that is a web page is still an attachment', async () => {
    const asset = await without(html(200)).fetchAssetBase64('assets/saved page.html')
    assert.equal(asset.mimeType, 'text/html')
  })

  // The server guesses the type of a file it does not know from how it starts.
  it('so is one that only starts like a web page', async () => {
    for (const path of ['assets/App.vue', 'assets/page.shtml', 'assets/README', 'assets/notes.hbs']) {
      assert.equal((await without(html(200)).fetchAssetBase64(path)).mimeType, 'text/html', path)
    }
  })

  it('an app with no place for extra headers does not ask for them', async () => {
    for (const [response, says] of [
      [html(403), /refused the request/],
      [html(200), /web page instead of ZenNotes data/],
      [html(200, { url: 'https://team.cloudflareaccess.test/login' }), /sign-in page at team/]
    ] as const) {
      installHost({ http: new RecordingHttp(() => response) })
      const text = await message(new RemoteClient({ baseUrl: BASE }).getCapabilities())
      assert.match(text, says)
      assert.match(text, /headers this app cannot send yet/)
      assert.doesNotMatch(text, /this remote/)
    }
  })

  it('the server\'s own answers read as before', async () => {
    const plain = (status: number, data: string) => without({ status, headers: { 'content-type': 'text/plain' }, data })
    assert.match(await message(plain(401, 'unauthorized').getCapabilities()), /Check the auth token/)
    assert.match(await message(plain(403, 'path is outside the allowed browse roots').getCapabilities()), /outside the allowed browse roots/)
  })

  // openDatabase writes a fresh schema over a file it believes is absent.
  it('a gateway page never reads as a missing file', async () => {
    for (const status of [200, 401, 403]) {
      const vault = new RemoteVault(without(html(status)), null, 'gateway-test', null)
      await assert.rejects(vault.fs.readTextOrNull('a.base/schema.json'), RemoteRequestError)
    }
  })
})

describe('the headers of a saved server', () => {
  let host: TestHost
  beforeEach(() => {
    host = installTestHost({ http: gated() })
  })
  const preferences = (): string => [...host.preferences.values.values()].join('\n')

  it('keeps the values in secure storage and only the names anywhere else', async () => {
    const saved = await saveProfile({ name: 'Home', baseUrl: BASE, headers: HEADERS })
    assert.deepEqual(saved.headerNames, ['CF-Access-Client-Id', 'CF-Access-Client-Secret'])
    assert.ok([...host.secrets.values.values()].some((value) => value.includes(SECRET)))
    assert.ok(host.secrets.prepared > 0)
    assert.ok(!preferences().includes(SECRET))
    assert.ok(!preferences().includes('made-up-id'))
    assert.ok(![...host.storage.values.values()].join('').includes(SECRET))
    assert.ok(!JSON.stringify(await listProfiles()).includes(SECRET))
  })

  it('connects with them again after a restart', async () => {
    const saved = await saveProfile({ baseUrl: BASE, headers: HEADERS })
    await connectRemoteProfile(saved.id)
    assert.ok(host.http.requests.length >= 2 && host.http.requests.every(passes))
  })

  it('keeps them on a save that gives none, replaces them, and removes them', async () => {
    const { id } = await saveProfile({ baseUrl: BASE, headers: HEADERS })
    const kept = await saveProfile({ id, baseUrl: BASE, name: 'Renamed' })
    assert.equal(kept.headerNames?.length, 2)
    const replaced = await saveProfile({ id, baseUrl: BASE, headers: [{ name: 'X-Api-Key', value: 'made-up' }] })
    assert.deepEqual(replaced.headerNames, ['X-Api-Key'])
    assert.ok(![...host.secrets.values.values()].join('').includes(SECRET))
    const removed = await saveProfile({ id, baseUrl: BASE, headers: [] })
    assert.deepEqual(removed.headerNames, [])
    assert.equal(host.secrets.values.size, 0)
  })

  it('removes them with the server', async () => {
    const { id } = await saveProfile({ baseUrl: BASE, headers: HEADERS })
    await deleteProfile(id)
    assert.equal(host.secrets.values.size, 0)
    assert.deepEqual(await listProfiles(), [])
  })

  it('an edit to the open server is used at once', async () => {
    const { id } = await saveProfile({ baseUrl: BASE, headers: HEADERS })
    await connectRemoteProfile(id)
    await saveProfile({ id, baseUrl: BASE, headers: [{ name: 'X-Api-Key', value: 'made-up' }] })
    await activeRemote()!.client.listNotes().catch(() => {})
    assert.equal(host.http.requests.at(-1)!.headers?.['X-Api-Key'], 'made-up')
  })

  it('a new address never sends its headers to the old one', async () => {
    const { id } = await saveProfile({ baseUrl: BASE, headers: HEADERS })
    await connectRemoteProfile(id)
    await saveProfile({ id, baseUrl: 'https://moved.example.test', headers: [{ name: 'X-Api-Key', value: 'made-up' }] })
    await activeRemote()!.client.listNotes()
    assert.equal(host.http.requests.at(-1)!.headers?.['X-Api-Key'], undefined)
    assert.equal(activeRemote()!.profileId, null)
  })

  const MOVED = 'https://moved.example.test'
  const NEW = [{ name: 'X-Api-Key', value: 'made-up-new' }]
  const sentTo = (origin: string): string =>
    JSON.stringify(host.http.requests.filter((request) => request.url.startsWith(origin)).map((request) => request.headers))

  it('a save that fails half way leaves the server and its headers as they were', async () => {
    const { id } = await saveProfile({ baseUrl: BASE, headers: HEADERS })
    const write = host.preferences.write.bind(host.preferences)
    host.preferences.write = async () => { throw new Error('the disk is full') }
    assert.match(await message(saveProfile({ id, baseUrl: MOVED, headers: NEW })), /disk is full/)
    assert.match(await message(saveProfile({ baseUrl: MOVED, headers: NEW })), /disk is full/)
    host.preferences.write = write
    assert.equal(host.secrets.values.size, 1)
    await connectRemoteProfile(id)
    assert.ok(host.http.requests.every(passes))
  })

  it('a connect in the middle of a save never takes the new headers to the old address', async () => {
    const { id } = await saveProfile({ baseUrl: BASE, headers: HEADERS })
    const write = host.preferences.write.bind(host.preferences)
    let text = ''
    host.preferences.write = async (key, value) => {
      host.preferences.write = write
      text = await message(connectRemoteProfile(id))
      await write(key, value)
    }
    await saveProfile({ id, baseUrl: MOVED, headers: NEW })
    assert.match(text, /enter them again/)
    assert.equal(sentTo(BASE), '[]')
    await connectRemoteProfile(id).catch(() => {})
    assert.match(sentTo(MOVED), /made-up-new/)
    assert.ok(!sentTo(MOVED).includes(SECRET))
  })

  it('kept headers go along to a new address', async () => {
    const { id } = await saveProfile({ baseUrl: BASE, headers: HEADERS })
    await saveProfile({ id, baseUrl: MOVED })
    await connectRemoteProfile(id)
    assert.ok(host.http.requests.length >= 2 && host.http.requests.every(passes))
    assert.ok(host.http.requests.every((request) => new URL(request.url).origin === MOVED))
  })

  it('an address changed and changed back uses what was saved last', async () => {
    for (const headers of [NEW, []]) {
      const { id } = await saveProfile({ baseUrl: BASE, headers: HEADERS })
      await connectRemoteProfile(id)
      await saveProfile({ id, baseUrl: MOVED })
      await saveProfile({ id, baseUrl: BASE, headers })
      assert.equal(activeRemote()!.profileId, id)
      await activeRemote()!.client.listNotes().catch(() => {})
      const sent = host.http.requests.at(-1)!.headers ?? {}
      assert.equal(sent['CF-Access-Client-Secret'], undefined)
      assert.equal(sent['X-Api-Key'], headers[0]?.value)
      await disconnectRemote()
    }
  })

  it('a connection that works is saved even when its old headers are gone', async () => {
    const { id } = await saveProfile({ baseUrl: BASE, headers: HEADERS })
    host.secrets.values.clear()
    await connectRemote(BASE, null, { headers: HEADERS })
    await saveProfile({ id, baseUrl: BASE })
    assert.equal(activeRemote()!.profileId, id)
    await activeRemote()!.client.listNotes()
    assert.ok(host.http.requests.every(passes))
  })

  it('a blank label names the server, and none at all keeps the one it has', async () => {
    const { id } = await saveProfile({ name: 'Home', baseUrl: BASE, vaultPath: '/srv/notes/' })
    assert.equal((await saveProfile({ id, baseUrl: BASE })).name, 'Home')
    assert.equal((await saveProfile({ id, name: '', baseUrl: BASE })).name, 'notes (notes.example.test)')
  })

  it('says so when this device no longer has them, instead of connecting without', async () => {
    const { id } = await saveProfile({ name: 'Home', baseUrl: BASE, headers: HEADERS })
    host.secrets.values.clear()
    assert.match(await message(connectRemoteProfile(id)), /extra headers saved for “Home” are not on this device/)
    assert.equal(host.http.requests.length, 0)
  })

  it('saves nothing when no secure storage can take them', async () => {
    host = installTestHost({ http: gated(), secrets: new MemorySecrets(false) })
    assert.match(await message(saveProfile({ baseUrl: BASE, headers: HEADERS })), /no secure storage is available/)
    assert.deepEqual(await listProfiles(), [])
    assert.ok(!preferences().includes(SECRET))
  })
})

describe('a server saved without headers', () => {
  // As 2.105 stored it: no headerNames key at all.
  it('connects, saves and goes without secure storage being asked', async () => {
    const secrets = new MemorySecrets()
    secrets.get = secrets.set = secrets.remove = async () => { throw new Error('the Keychain is locked') }
    const host = installTestHost({ http: new RecordingHttp(server), secrets })
    const stored = { id: 'old', name: 'Old', baseUrl: BASE, authToken: 'made-up-token', vaultPath: null, lastConnectedAt: null }
    await host.preferences.write('zn-remote-profiles', JSON.stringify([stored]))
    await connectRemoteProfile('old')
    assert.deepEqual(host.http.requests[0]!.headers, { Authorization: 'Bearer made-up-token' })
    await saveProfile({ id: 'old', baseUrl: BASE, vaultPath: '/srv/notes' })
    const [after] = host.preferences.json('zn-remote-profiles') as Array<Record<string, unknown>>
    assert.ok(!('headerNames' in after!))
    assert.equal(after!.authToken, 'made-up-token')
    await deleteProfile('old')
    assert.deepEqual(await listProfiles(), [])
  })
})

describe('the address of a server', () => {
  it('loses its trailing slashes, however many there are', () => {
    assert.equal(normalizeBaseUrl(' notes.example.test/zen// '), 'https://notes.example.test/zen')
    assert.equal(normalizeBaseUrl(BASE), BASE)
    const long = `${BASE}/${'/'.repeat(200_000)}x`
    const started = performance.now()
    assert.equal(normalizeBaseUrl(long), long)
    assert.ok(performance.now() - started < 1000, 'a long run of slashes is slow')
  })
})
