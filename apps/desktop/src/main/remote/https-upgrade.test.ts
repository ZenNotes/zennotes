import { afterEach, describe, expect, it, vi } from 'vitest'
import { RemoteConnectionError, RemoteServerClient, secureServerAddress, syncServerAddress } from './server-client'
import { connectionErrorMessage } from './connection'

// A server behind a proxy that sends http on to https. With the http address
// saved, every request sent the extra headers in the clear first, and fetch
// drops the token on the way to https, so the server refused it.
const HTTP = 'http://notes.example.test'
const HTTPS = 'https://notes.example.test'

function answering(respond: (url: string) => Response | Promise<Response>) {
  const sent: Array<{ url: string; redirect: string | undefined; headers: string[] }> = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      sent.push({ url, redirect: init.redirect, headers: [...new Headers(init.headers).keys()] })
      return await respond(url)
    })
  )
  return sent
}
const redirect = (location: string) => new Response('<html>', { status: 301, headers: { location } })

afterEach(() => vi.unstubAllGlobals())

describe('the address a saved server is connected at', () => {
  it('is https when its http side sends requests there, asked with nothing secret', async () => {
    const sent = answering((url) =>
      url.startsWith('http:') ? redirect(url.replace('http:', 'https:')) : Response.json({ version: '1' })
    )
    const baseUrl = await secureServerAddress(`${HTTP}/zen/`)
    expect(baseUrl).toBe(`${HTTPS}/zen`)
    expect(sent).toEqual([{ url: `${HTTP}/zen/api/capabilities`, redirect: 'manual', headers: [] }])

    await new RemoteServerClient({
      baseUrl,
      authToken: 'made-up-token',
      headers: [{ name: 'X-Gateway', value: 'made-up-secret' }]
    }).getCapabilities()
    expect(sent[1]).toMatchObject({ url: `${HTTPS}/zen/api/capabilities`, headers: ['authorization', 'x-gateway'] })
  })

  it('stays http for a server that answers there, or sends it to another host', async () => {
    answering(() => new Response('unauthorized', { status: 401 }))
    expect(await secureServerAddress(HTTP)).toBe(HTTP)
    expect(await secureServerAddress('nas.local')).toBe('http://nas.local')
    answering(() => redirect('https://team.cloudflareaccess.test/login'))
    expect(await secureServerAddress(HTTP)).toBe(HTTP)
  })

  it('asks nothing when there is nothing to move: https, or a port of its own', async () => {
    const sent = answering(() => redirect(HTTPS))
    for (const address of [HTTPS, 'http://192.168.1.5:7878', 'http://localhost:7878']) {
      expect(await secureServerAddress(address)).toBe(address)
    }
    expect(await secureServerAddress('notes.example.test')).toBe(HTTPS)
    expect(sent).toEqual([])
  })

  it('a server that is away is reported as such, before any credentials go out', async () => {
    answering(() => Promise.reject(new TypeError('fetch failed')))
    await expect(secureServerAddress(HTTP)).rejects.toThrow(RemoteConnectionError)
  })
})

describe('an offline copy, which syncs whether or not the server was just reached', () => {
  it('goes to the https address while the server cannot be asked, never to the http one', async () => {
    answering(() => Promise.reject(new TypeError('fetch failed')))
    expect(await syncServerAddress(HTTP)).toBe(HTTPS)
    expect(await syncServerAddress('http://192.168.1.5:7878')).toBe('http://192.168.1.5:7878')
  })

  it('keeps to http for a server that has only that', async () => {
    answering(() => new Response('unauthorized', { status: 401 }))
    expect(await syncServerAddress(HTTP)).toBe(HTTP)
  })
})

it('says how to ask for http when that is all a server speaks', () => {
  const failed = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ERR_SSL_WRONG_VERSION_NUMBER' } })
  expect(connectionErrorMessage(`${HTTPS}:7878`, failed)).toContain('enter the address with http:// in front')
  expect(connectionErrorMessage(HTTPS, new TypeError('fetch failed'))).not.toContain('http://')
})
