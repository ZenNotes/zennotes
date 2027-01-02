/**
 * The parts of talking to a ZenNotes server that don't need a WebSocket.
 *
 * Split out of server-client.ts so the `zn` CLI can reuse them (#493). The
 * CLI is bundled as a standalone `cli.js` that ships *outside* the asar, where
 * no `node_modules` is resolvable — every import has to end up in the bundle.
 * server-client.ts imports `ws` for its vault watcher, so importing it from
 * the CLI would drag a package the CLI can never use into a bundle that can't
 * resolve it. A one-shot command has nothing to watch, so the CLI takes this
 * module instead and stays fetch-only.
 */

import { applyRemoteHeaders, type RemoteHeader } from '@shared/remote-headers'
import {
  gatewayRedirectMessage,
  gatewayRefusedMessage,
  mayFollowWithHeaders,
  redirectLoopMessage,
  redirectRefusedMessage
} from '@shared/remote-gateway'
import { httpsAddressFor, movedToHttps, normalizeServerAddress } from '@shared/server-address'
import { trustSystemCertificates } from '../system-trust'

// The phones' remote client says the same things (#1091).
export { gatewayRedirectMessage, gatewayRefusedMessage }

export interface RemoteRequestOptions {
  baseUrl: string
  authToken?: string | null
  /** Extra headers for an access gateway in front of the server (#1091). */
  headers?: readonly RemoteHeader[] | null
  method?: string
  /** Serialised as JSON; sets Content-Type when present. */
  body?: unknown
}

/** `localhost:7878` → `http://localhost:7878`, and no trailing slash. */
export const normalizeBaseUrl = normalizeServerAddress

/**
 * Message for a transport-level failure — the request never got a response.
 *
 * On macOS 15+ a connection to anything on the local network needs the Local
 * Network privacy permission. Without it the OS drops the attempt before a
 * single packet leaves the machine, which surfaces here as a bare "fetch
 * failed" and looks exactly like a server that is down. The app now declares
 * `NSLocalNetworkUsageDescription` so macOS prompts on first use, but a user
 * who dismissed that prompt lands back here — so say where to turn it on. (#481)
 */
export function connectionErrorMessage(
  baseUrl: string,
  error: unknown,
  platform: NodeJS.Platform = process.platform
): string {
  const detail =
    error instanceof Error && error.message ? ` Could not reach the server: ${error.message}.` : ''
  const localNetworkHint =
    platform === 'darwin'
      ? ' If the server is on your local network, check that ZenNotes is allowed under System Settings → Privacy & Security → Local Network.'
      : ''
  // What TLS says about an answer in plain http.
  const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code
  if (code === 'ERR_SSL_WRONG_VERSION_NUMBER' || code === 'ERR_SSL_PACKET_LENGTH_TOO_LONG') {
    return (
      `Could not connect to the ZenNotes server at ${baseUrl}: it does not speak https there. ` +
      `If it only has http, enter the address with http:// in front.`
    )
  }
  return (
    `Could not connect to the ZenNotes server at ${baseUrl}. ` +
    `Make sure the server is running and the URL is correct.${detail}${localNetworkHint}`
  )
}

/** The server never answered: DNS/refused/timeout. The workspace may be
 *  fine; the network is not. Callers must never read this as "absent". */
export class RemoteConnectionError extends Error {}

/**
 * The address to connect to for a saved or typed one. A server behind a proxy
 * that sends http on to https would be asked over http every time, token and
 * extra headers in the clear, so it is asked once without them, and answers
 * with where it lives.
 */
export async function secureServerAddress(value: string): Promise<string> {
  const baseUrl = normalizeBaseUrl(value)
  if (!httpsAddressFor(baseUrl)) return baseUrl
  trustSystemCertificates()
  const asked = `${baseUrl}/api/capabilities`
  let response: Response
  try {
    response = await fetch(asked, { redirect: 'manual' })
  } catch (error) {
    throw new RemoteConnectionError(connectionErrorMessage(baseUrl, error))
  }
  void response.body?.cancel().catch(() => {})
  const location = response.status >= 300 && response.status < 400 && response.headers.get('location')
  return (location && movedToHttps(baseUrl, asked, location)) || baseUrl
}

/** What the server said went wrong, phrased for whoever is reading. */
export function requestErrorMessage(
  baseUrl: string,
  path: string,
  response: {
    status: number
    statusText: string
    headers?: { get(name: string): string | null }
  },
  text: string
): string {
  if (response.status === 401) {
    return `The ZenNotes server rejected the connection. Check the auth token for ${baseUrl} and try again.`
  }
  // The ZenNotes server answers in plain text. An HTML 403 came from
  // something in front of it, most often an access gateway turning away a
  // request without its headers (#1091); its page would only be noise here.
  if (
    response.status === 403 &&
    /text\/html/i.test(response.headers?.get('content-type') ?? '')
  ) {
    return gatewayRefusedMessage(baseUrl)
  }
  return `Remote server request failed (${response.status} ${response.statusText}) for ${path}${text ? `: ${text}` : ''}`
}

/** A non-2xx server answer, with the HTTP status attached so callers can
 *  tell a 404 (absent file) from a real failure (#556 absence handling). */
export class RemoteRequestError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
    this.name = 'RemoteRequestError'
  }
}

/** A redirect that was not followed, or that ended on a gateway's sign-in page.
 *  A 403 to callers, though no server refused the token. */
export class RefusedRedirectError extends RemoteRequestError {
  constructor(message: string) {
    super(message, 403)
    this.name = 'RefusedRedirectError'
  }
}

// What fetch allows is 20; a server that needs more than a few is looping.
const MAX_REDIRECTS = 5

/**
 * fetch for every request to a ZenNotes server. Left to itself, fetch follows a
 * redirect to any host and drops only Authorization on the way, so the extra
 * headers, a gateway's secrets, went along to whoever the redirect named. With
 * extra headers set the redirects are followed here, where the next address is
 * checked first (the phones do the same, remote-client.ts). Without them fetch
 * follows as it always did.
 *
 * `refused` says why the answer is not the server's: a redirect that was not
 * followed, or one that ended on a gateway's sign-in page. Throws only what
 * fetch throws, when no answer came back.
 */
export async function fetchFromServer(
  baseUrl: string,
  path: string,
  init: RequestInit & { headers: Headers },
  extraHeaders: readonly RemoteHeader[] | null | undefined,
  fetchImplementation: typeof fetch = fetch
): Promise<{ response: Response; refused: string | null }> {
  let url = `${baseUrl}${path}`
  if (!extraHeaders?.length) {
    const response = await fetchImplementation(url, init)
    return { response, refused: gatewayRedirectMessage(baseUrl, response) }
  }
  let next = init
  for (let hop = 0; ; hop += 1) {
    const response = await fetchImplementation(url, { ...next, redirect: 'manual' })
    const location = response.headers.get('location')
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) {
      return { response, refused: null }
    }
    let target: string
    try {
      // A header arrives as bytes. fetch reads them as UTF-8, so an address the
      // server did not percent-encode has to be read that way here too.
      target = new URL(Buffer.from(location, 'latin1').toString('utf8'), url).toString()
    } catch {
      return { response, refused: null }
    }
    void response.body?.cancel().catch(() => {})
    if (!mayFollowWithHeaders(url, target)) {
      return { response, refused: redirectRefusedMessage(baseUrl, target) }
    }
    if (hop === MAX_REDIRECTS) return { response, refused: redirectLoopMessage(baseUrl) }
    // 303 means "read the answer over there". The others keep the request
    // whole: a server moving http to https still has to get the saved note.
    if (response.status === 303) {
      const headers = new Headers(next.headers)
      headers.delete('Content-Type')
      next = { ...next, method: 'GET', headers, body: undefined }
    }
    url = target
  }
}

/** A request with auth and both error shapes: a server that cannot be reached
 *  and a non-2xx answer. `body` goes as given. */
async function remoteFetch(
  path: string,
  options: RemoteRequestOptions,
  headers: Headers,
  body?: RequestInit['body']
): Promise<Response> {
  if (options.authToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${options.authToken}`)
  }
  applyRemoteHeaders(headers, options.headers)
  trustSystemCertificates()
  const { response, refused } = await fetchFromServer(
    options.baseUrl,
    path,
    { method: options.method, headers, body },
    options.headers
  ).catch((error: unknown) => {
    throw new Error(connectionErrorMessage(options.baseUrl, error))
  })
  if (refused) throw new RefusedRedirectError(refused)
  if (!response.ok) {
    const text = (await response.text().catch(() => '')).trim()
    throw new RemoteRequestError(
      requestErrorMessage(options.baseUrl, path, response, text),
      response.status
    )
  }
  return response
}

/** One JSON request against a server. */
export async function remoteJsonRequest<T>(
  path: string,
  options: RemoteRequestOptions
): Promise<T> {
  const headers = new Headers()
  const hasBody = options.body !== undefined
  if (hasBody) headers.set('Content-Type', 'application/json')
  const response = await remoteFetch(
    path,
    options,
    headers,
    hasBody ? JSON.stringify(options.body) : undefined
  )
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

/** A file's bytes from a server. */
export async function remoteBytesRequest(
  path: string,
  options: RemoteRequestOptions
): Promise<Uint8Array> {
  const response = await remoteFetch(path, options, new Headers())
  return new Uint8Array(await response.arrayBuffer())
}

/** A multipart POST, answered in JSON. fetch sets the form's Content-Type. */
export async function remoteFormRequest<T>(
  path: string,
  form: FormData,
  options: RemoteRequestOptions
): Promise<T> {
  const response = await remoteFetch(path, { ...options, method: 'POST' }, new Headers(), form)
  return (await response.json()) as T
}
