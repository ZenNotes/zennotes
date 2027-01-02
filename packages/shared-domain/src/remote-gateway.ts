/**
 * What to say when something in front of a self-hosted server answered instead
 * of ZenNotes (#1091): an access gateway such as Cloudflare Access turning away
 * a request without its headers. Shared by the desktop app, its CLI and MCP
 * server, and the phones' remote client, so the same gateway reads the same way
 * everywhere. No message ever carries a header's value.
 */

/** The ZenNotes server answers its API in JSON and plain text, never HTML. */
export function isHtmlContentType(contentType: string | null | undefined): boolean {
  return /text\/html|application\/xhtml/i.test(contentType ?? '')
}

/** In place of the advice, in an app with nowhere to enter extra headers. */
const CANNOT_SEND = 'An access gateway such as Cloudflare Access asks for headers this app cannot send yet.'

/** An access gateway in front of the server turned the request away.
 *  `takesHeaders` (here and below): whether this app can be given the headers. */
export function gatewayRefusedMessage(baseUrl: string, takesHeaders = true): string {
  return `Something in front of the ZenNotes server at ${baseUrl} refused the request. ${
    takesHeaders
      ? 'If it sits behind an access gateway such as Cloudflare Access, check the extra headers for this remote.'
      : CANNOT_SEND
  }`
}

/**
 * A gateway such as Cloudflare Access answers a request without its headers by
 * redirecting it to a sign-in page on another host. fetch follows that, lands
 * on HTML, and the caller would report a JSON parse error, so name the gateway
 * instead. A redirect that stays on the server's host (http to https) is fine.
 */
export function gatewayRedirectMessage(
  baseUrl: string,
  response: { redirected: boolean; url: string },
  takesHeaders = true
): string | null {
  if (!response.redirected || !response.url) return null
  let from: string
  let to: string
  try {
    from = new URL(baseUrl).hostname.toLowerCase()
    to = new URL(response.url).hostname.toLowerCase()
  } catch {
    return null
  }
  if (from === to) return null
  return `The ZenNotes server at ${baseUrl} sent the request to a sign-in page at ${to}. ${
    takesHeaders
      ? "If the server sits behind an access gateway such as Cloudflare Access, add the gateway's headers to this remote."
      : CANNOT_SEND
  }`
}

/** A page where data belongs, with a status that says all is well: a gateway's
 *  sign-in page on the server's own host, or an address that is not ZenNotes. */
export function gatewayPageMessage(baseUrl: string, takesHeaders = true): string {
  return `The address ${baseUrl} answered with a web page instead of ZenNotes data. Check the server URL. ${
    takesHeaders
      ? 'If the server sits behind an access gateway such as Cloudflare Access, check the extra headers for this remote.'
      : CANNOT_SEND
  }`
}

/**
 * Whether a request carrying the extra headers may follow a redirect from
 * `from` to `to`. The headers are secrets for one server, so only the same
 * origin qualifies, or the same host moving up from http to https on their own
 * ports (80 to 443). Another host, a port of its own and a step down to http do
 * not: another port can be another program.
 */
export function mayFollowWithHeaders(from: string, to: string): boolean {
  let a: URL
  let b: URL
  try {
    a = new URL(from)
    b = new URL(to)
  } catch {
    return false
  }
  if (a.origin === b.origin) return true
  // URL leaves `port` empty when it is the scheme's own.
  return (
    a.hostname === b.hostname && a.protocol === 'http:' && b.protocol === 'https:' && !a.port && !b.port
  )
}

/** What to say when `mayFollowWithHeaders` stopped a redirect to `to`. */
export function redirectRefusedMessage(baseUrl: string, to: string): string {
  return (
    gatewayRedirectMessage(baseUrl, { redirected: true, url: to }) ??
    `The ZenNotes server at ${baseUrl} sent the request on to ${new URL(to).origin}. The extra headers only go to the server they were saved for, so nothing was sent there. If the server moved, change the server URL of this remote.`
  )
}

/** The server answered every hop with one more redirect. */
export function redirectLoopMessage(baseUrl: string): string {
  return `The ZenNotes server at ${baseUrl} keeps redirecting the request.`
}
