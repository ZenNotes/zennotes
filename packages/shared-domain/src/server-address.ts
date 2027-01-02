/**
 * How the address of a self-hosted server is read, in every app. The auth token
 * and the extra headers for an access gateway go out with every request, so
 * plain http is only for an address that asks for it or that sits at home.
 */
import { mayFollowWithHeaders } from './remote-gateway'

/** Endings that only resolve on a network of one's own. */
const HOME_SUFFIXES = ['.localhost', '.local', '.lan', '.home', '.internal', '.intranet', '.localdomain', '.home.arpa']

/** An address only its own network can reach, where a ZenNotes server answers
 *  plain http. `hostname` is as URL gives it: lowercase, numbers spelled out. */
function isHomeHost(hostname: string): boolean {
  if (hostname.startsWith('[')) {
    // Loopback, unique local (fc00::/7) and link local (fe80::/10).
    return hostname === '[::1]' || /^\[(?:f[cd]|fe[89ab])[0-9a-f]{0,2}:/.test(hostname)
  }
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(hostname)
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])]
    return (
      a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 169 && b === 254) || // link local
      (a === 100 && b >= 64 && b <= 127) // a VPN such as Tailscale
    )
  }
  const host = hostname.replace(/\.$/, '')
  return !host.includes('.') || HOME_SUFFIXES.some((suffix) => host.endsWith(suffix))
}

/** The scheme meant by an address typed without one. Ports 80 and 443 say it
 *  themselves. Any other port says nothing: a public server on :7878 may well
 *  have only http, and asking for it is then the user's to do. */
function schemeFor(address: string): 'http' | 'https' {
  const port = Number(/^[^/?#]*:(\d+)(?:[/?#]|$)/.exec(address)?.[1])
  if (port === 443) return 'https'
  if (port === 80) return 'http'
  try {
    return isHomeHost(new URL(`http://${address}`).hostname) ? 'http' : 'https'
  } catch {
    return 'http'
  }
}

export function hasScheme(value: string): boolean {
  return /^https?:\/\//i.test(value.trim())
}

/** A typed server address with its scheme and without trailing slashes:
 *  `localhost:7878` is http, `notes.example.com` is https on any port, and a
 *  scheme that was typed is kept. */
export function normalizeServerAddress(value: string): string {
  const trimmed = value.trim()
  const address = hasScheme(trimmed) ? trimmed : `${schemeFor(trimmed)}://${trimmed}`
  // A loop and not /\/+$/, which is slow on a long run of slashes.
  let end = address.length
  while (address[end - 1] === '/') end -= 1
  return address.slice(0, end)
}

/** The https address a plain http one may move up to, or null when it may not:
 *  it is https already, or has a port of its own (see mayFollowWithHeaders). */
export function httpsAddressFor(baseUrl: string): string | null {
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' || url.port) return null
  // The rest as it was written: what is kept by address is looked up with it.
  return normalizeServerAddress(baseUrl.replace(/^\s*http:/i, 'https:').replace(/^(https:\/\/[^/?#]*):80(?=[/?#]|$)/, '$1'))
}

/** One address, however its host is capitalized and its own port spelled out. */
export function sameServerAddress(a: string, b: string): boolean {
  try {
    return new URL(normalizeServerAddress(a)).href === new URL(normalizeServerAddress(b)).href
  } catch {
    return false
  }
}

/** Where a server answers from now on, when `asked` (a request to `baseUrl`)
 *  was redirected to `location`: its https address, or null for a redirect that
 *  is not the same host moving up to https. */
export function movedToHttps(baseUrl: string, asked: string, location: string): string | null {
  let target: URL
  try {
    target = new URL(location, asked)
  } catch {
    return null
  }
  return target.protocol === 'https:' && mayFollowWithHeaders(asked, target.href) ? httpsAddressFor(baseUrl) : null
}
