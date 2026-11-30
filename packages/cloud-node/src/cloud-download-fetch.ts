import http from 'node:http'
import https from 'node:https'
import { Readable } from 'node:stream'

/**
 * `fetch`, for the one request a download makes: a GET whose body is read as
 * it arrives and written to disk, on Node's own `http` and `https` modules.
 *
 * Why not the built-in `fetch`: it dies, taking the process with it, when a
 * response's body is ended by the server closing the connection (no
 * Content-Length, not chunked) and nobody was waiting for the last piece
 * when it arrived, which is how a reader that writes each piece to disk
 * reads. The failure is an assertion inside Node's HTTP client
 * (`assert(!this.paused)`), raised where no caller can catch it; seen on
 * Node 22.23 and Node 24.22. PHP's built-in server answers downloads that
 * way, and a proxy can. Node's older client reads such a body correctly.
 *
 * It does only what a download needs. It never follows a redirect: a
 * download URL is used as given, and the caller asks for that. It sends no
 * body and keeps no cookies.
 */
export const fetchDownload: typeof fetch = (input, init = {}) =>
  new Promise<Response>((resolve, reject) => {
    let url: URL
    try {
      url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    } catch (error) {
      reject(error)
      return
    }
    const transport = url.protocol === 'https:' ? https : url.protocol === 'http:' ? http : null
    if (!transport) {
      reject(new TypeError(`A download cannot be fetched over ${url.protocol}`))
      return
    }
    if ((init.method ?? 'GET').toUpperCase() !== 'GET' || (init.body !== undefined && init.body !== null)) {
      reject(new TypeError('This transport only downloads: a GET with no body.'))
      return
    }
    const signal = init.signal ?? null
    if (signal?.aborted) {
      reject(reasonOf(signal))
      return
    }

    const headers: Record<string, string> = {}
    new Headers(init.headers).forEach((value, name) => {
      headers[name] = value
    })
    const request = transport.request(url, { method: 'GET', headers })
    const stop = (): void => {
      request.destroy(reasonOf(signal!))
    }
    signal?.addEventListener('abort', stop, { once: true })
    const done = (): void => signal?.removeEventListener('abort', stop)

    request.once('error', (error) => {
      done()
      reject(error)
    })
    request.once('response', (incoming) => {
      incoming.once('close', done)
      const status = incoming.statusCode ?? 0
      if (status >= 300 && status < 400 && incoming.headers.location !== undefined) {
        incoming.destroy()
        reject(new TypeError('The download answered with a redirect, which is not followed.'))
        return
      }
      const answered = new Headers()
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (Array.isArray(value)) for (const one of value) answered.append(name, one)
        else if (value !== undefined) answered.set(name, value)
      }
      try {
        // A status that carries no body may not be given one.
        const empty = status === 204 || status === 205 || status === 304
        if (empty) incoming.resume()
        resolve(
          new Response(empty ? null : (Readable.toWeb(incoming) as ReadableStream<Uint8Array>), {
            status,
            statusText: incoming.statusMessage ?? '',
            headers: answered
          })
        )
      } catch (error) {
        incoming.destroy()
        reject(error)
      }
    })
    request.end()
  })

function reasonOf(signal: AbortSignal): Error {
  const reason: unknown = signal.reason
  return reason instanceof Error ? reason : new DOMException('The download was stopped.', 'AbortError')
}
