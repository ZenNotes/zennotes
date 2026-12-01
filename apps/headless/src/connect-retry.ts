/**
 * Try once more when a connection never opened.
 *
 * Against the real service, two requests in about a hundred and fifty ended
 * with `UND_ERR_CONNECT_TIMEOUT`: the connection to zennotes.org was not made
 * within ten seconds, on a network that answered the next request in under
 * one. The sync engine waits and tries again by itself, but the commands that
 * make one request and stop (`link`, `vaults`, starting a sign-in) gave up,
 * and the person had to run them again.
 *
 * Nothing was sent when the connection was never made, so the same request
 * can be made again whatever it does, a request that creates a vault
 * included. That is the only case tried again here. A connection that opened
 * and then broke may have carried the request, and making it twice is for
 * the caller to decide.
 */

/** The request never left: no connection was made to send it over. */
const NEVER_CONNECTED = new Set(['UND_ERR_CONNECT_TIMEOUT'])

export interface ConnectRetryOptions {
  /** The pause before the second try. */
  pauseMs?: number
  sleep?: (ms: number) => Promise<void>
}

export function retryUnopenedConnection(
  fetchImplementation: typeof fetch,
  options: ConnectRetryOptions = {}
): typeof fetch {
  const pauseMs = options.pauseMs ?? 300
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))

  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    try {
      return await fetchImplementation(input, init)
    } catch (error) {
      if (!neverConnected(error) || !canBeSentAgain(input, init) || init?.signal?.aborted) throw error
      await sleep(pauseMs)
      if (init?.signal?.aborted) throw error
      // Its own failure, if it fails, is the one to report: it is the later.
      return await fetchImplementation(input, init)
    }
  }) as typeof fetch
}

/**
 * Whether `error` says the connection was never made. Node's fetch reports
 * every network failure as "fetch failed" and keeps what happened in `cause`.
 */
export function neverConnected(error: unknown): boolean {
  const cause = (error as { cause?: unknown } | null)?.cause
  const code = (cause as { code?: unknown } | null)?.code ?? (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && NEVER_CONNECTED.has(code)
}

/**
 * A body that is text or bytes is still there to send. A stream may have been
 * taken hold of already, and a `Request` carries its own.
 */
function canBeSentAgain(input: Parameters<typeof fetch>[0], init: RequestInit | undefined): boolean {
  if (typeof input !== 'string' && !(input instanceof URL)) return false
  const body = init?.body
  return (
    body === undefined ||
    body === null ||
    typeof body === 'string' ||
    body instanceof URLSearchParams ||
    body instanceof ArrayBuffer ||
    ArrayBuffer.isView(body)
  )
}
