import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cloudSyncStagedHandle, type CloudSyncDownloadSource } from '@zennotes/shared-domain/cloud-sync-content'
import { fetchDownload } from './cloud-download-fetch'
import { stageDesktopCloudContent, type DesktopCloudStagedHandle } from './cloud-sync-download'

const closing: Array<() => Promise<void>> = []
afterEach(async () => {
  await Promise.all(closing.splice(0).map((close) => close()))
})

/**
 * A server that answers every request the way PHP's built-in server answers
 * a download: a status line, no length, no chunking, the bytes, and then it
 * closes the connection. Where the body ends is where the connection does.
 */
async function closeDelimited(body: Buffer): Promise<{ url: string; asked: string[] }> {
  const asked: string[] = []
  const server = net.createServer((socket) => {
    socket.once('data', (request) => {
      asked.push(request.toString('latin1'))
      socket.write('HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nConnection: close\r\n\r\n')
      socket.end(body)
    })
    socket.on('error', () => undefined)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  closing.push(() => new Promise((resolve) => server.close(() => resolve())))
  return { url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/file`, asked }
}

async function answering(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  closing.push(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
  )
  return `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/file`
}

/**
 * Reads a body the way something that writes each piece to disk does: after
 * every piece it is busy elsewhere for a moment, so the next piece arrives
 * with nobody waiting for it. Read this way, the built-in fetch dies on a
 * body that ends where the connection closes.
 */
async function readSlowly(response: Response): Promise<Buffer> {
  const reader = response.body!.getReader()
  const parts: Uint8Array[] = []
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    parts.push(chunk.value)
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  return Buffer.concat(parts)
}

describe('fetching a download over Node’s own http', () => {
  it('reads a body that ends where the connection closes, while the reader holds it back', async () => {
    // This is the response, and the reader, that take the process down
    // with the built-in fetch: an assertion in its HTTP client, raised when
    // the connection closes while the stream is held back.
    const body = randomBytes(2 * 1024 * 1024)
    const server = await closeDelimited(body)

    const response = await fetchDownload(server.url, { headers: { Authorization: 'Bearer token-1' } })
    const received = await readSlowly(response)

    expect(response.ok).toBe(true)
    expect(response.redirected).toBe(false)
    expect(response.headers.get('content-length')).toBeNull()
    expect(received.byteLength).toBe(body.byteLength)
    expect(createHash('sha256').update(received).digest('hex')).toBe(createHash('sha256').update(body).digest('hex'))
    expect(server.asked[0]).toMatch(/^GET \/file HTTP\/1\.1\r\n/)
    expect(server.asked[0]!.toLowerCase()).toContain('authorization: bearer token-1')
  })

  it('stages such a download whole, checked against what it was said to be', async () => {
    const body = randomBytes(6 * 1024 * 1024)
    const server = await closeDelimited(body)
    const staging = await mkdtemp(path.join(os.tmpdir(), 'zen-download-fetch-'))
    closing.push(() => rm(staging, { recursive: true, force: true }))
    const reference = {
      item_id: 'large',
      revision: 1,
      encoding: 'base64' as const,
      sha256: createHash('sha256').update(body).digest('hex'),
      byte_length: body.byteLength,
      media_type: 'application/octet-stream'
    }
    const source: CloudSyncDownloadSource = {
      reference,
      getInstruction: async () => ({
        item_id: reference.item_id,
        revision: reference.revision,
        content: {
          encoding: reference.encoding,
          sha256: reference.sha256,
          byte_length: reference.byte_length,
          media_type: reference.media_type
        },
        download: {
          method: 'GET',
          url: server.url,
          headers: {},
          expires_at: new Date(Date.now() + 60_000).toISOString()
        }
      }),
      allowInsecureLoopback: true,
      previewLimitBytes: 0
    }

    const staged = await stageDesktopCloudContent(source, {}, { fetchImplementation: fetchDownload, stagingDirectory: staging })

    const handle = cloudSyncStagedHandle<DesktopCloudStagedHandle>(staged, reference)
    expect((await readFile(handle.path)).equals(body)).toBe(true)
  })

  it('reads a body with a length, and one sent in chunks', async () => {
    const body = randomBytes(300_000)
    const withLength = await answering((_request, response) => {
      response.writeHead(200, { 'Content-Length': String(body.byteLength) })
      response.end(body)
    })
    const inChunks = await answering((_request, response) => {
      response.writeHead(200)
      response.write(body.subarray(0, 100_000))
      response.end(body.subarray(100_000))
    })

    const first = await fetchDownload(withLength)
    const second = await fetchDownload(inChunks)

    expect(first.headers.get('content-length')).toBe(String(body.byteLength))
    expect((await readSlowly(first)).equals(body)).toBe(true)
    expect((await readSlowly(second)).equals(body)).toBe(true)
  })

  it('hands back a refusal as a response, for the caller to judge', async () => {
    const url = await answering((_request, response) => {
      response.writeHead(403, { 'Content-Type': 'application/json' })
      response.end('{"error":"expired"}')
    })

    const response = await fetchDownload(url)

    expect(response.ok).toBe(false)
    expect(response.status).toBe(403)
    expect(await response.text()).toBe('{"error":"expired"}')
  })

  it('does not follow a redirect', async () => {
    let reached = false
    const elsewhere = await answering((_request, response) => {
      reached = true
      response.end('not this')
    })
    const url = await answering((_request, response) => {
      response.writeHead(302, { Location: elsewhere })
      response.end()
    })

    await expect(fetchDownload(url, { headers: { Authorization: 'Bearer token-1' } })).rejects.toThrow(/redirect/)
    expect(reached).toBe(false)
  })

  it('stops when it is told to, before the answer and in the middle of the body', async () => {
    const never = await answering(() => undefined)
    const early = new AbortController()
    const waiting = fetchDownload(never, { signal: early.signal })
    early.abort()
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' })

    const slow = await answering((_request, response) => {
      response.writeHead(200)
      response.write(randomBytes(64_000))
      // The rest never comes.
    })
    const midway = new AbortController()
    const response = await fetchDownload(slow, { signal: midway.signal })
    const reader = response.body!.getReader()
    await reader.read()
    midway.abort()
    await expect(
      (async () => {
        for (;;) if ((await reader.read()).done) return
      })()
    ).rejects.toBeDefined()

    const already = new AbortController()
    already.abort()
    await expect(fetchDownload(never, { signal: already.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('fails when a body with a length is cut short, and only downloads', async () => {
    const url = await answering((_request, response) => {
      response.writeHead(200, { 'Content-Length': '1000000' })
      // Some of it arrives, and then the connection is gone.
      response.write(randomBytes(1000), () => setTimeout(() => response.socket!.destroy(), 30))
    })
    const response = await fetchDownload(url)

    await expect(readSlowly(response)).rejects.toBeDefined()
    await expect(fetchDownload(url, { method: 'POST', body: 'x' })).rejects.toThrow(/only downloads/)
    await expect(fetchDownload('ftp://example.test/file')).rejects.toThrow(/cannot be fetched over ftp:/)
  })
})

// The real service is reached over TLS. A certificate is made for the test
// with openssl, which every system these tests run on has, except a Windows
// without it on the path, where this is skipped.
const openssl = spawnSync('openssl', ['version']).status === 0

describe.skipIf(!openssl)('fetching a download over TLS', () => {
  async function secureServer(body: Buffer): Promise<{ url: string; certificate: Buffer }> {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'zen-download-tls-'))
    closing.push(() => rm(directory, { recursive: true, force: true }))
    const key = path.join(directory, 'key.pem')
    const cert = path.join(directory, 'cert.pem')
    execFileSync(
      'openssl',
      [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1',
        '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'
      ],
      { stdio: 'ignore' }
    )
    const certificate = await readFile(cert)
    const server = https.createServer({ key: await readFile(key), cert: certificate }, (_request, response) => {
      response.writeHead(200, { 'Content-Length': String(body.byteLength) })
      response.end(body)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    closing.push(
      () =>
        new Promise((resolve) => {
          server.closeAllConnections()
          server.close(() => resolve())
        })
    )
    return { url: `https://localhost:${(server.address() as net.AddressInfo).port}/file`, certificate }
  }

  it('refuses a certificate nobody vouches for, and reads the body once somebody does', async () => {
    const body = randomBytes(1024 * 1024)
    const server = await secureServer(body)

    // As the certificate stands, it is its own only witness.
    await expect(fetchDownload(server.url)).rejects.toThrow(/self.signed|certificate/i)

    // Trusted the way a machine trusts an authority, for the length of this test.
    const before = https.globalAgent.options.ca
    https.globalAgent.options.ca = server.certificate
    closing.push(async () => {
      https.globalAgent.options.ca = before
      https.globalAgent.destroy()
    })
    const response = await fetchDownload(server.url)

    expect(response.ok).toBe(true)
    expect((await readSlowly(response)).equals(body)).toBe(true)
  })
})
