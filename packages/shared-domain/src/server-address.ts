/**
 * How the address of a self-hosted server is read, in every app. The auth token
 * and the extra headers for an access gateway go out with every request, so
 * plain http is only for an address that asks for it or that sits at home.
 */
import { mayFollowWithHeaders } from './remote-gateway'

/** Endings that only resolve on a network of one's own. */
const HOME_SUFFIXES = ['.localhost', '.local', '.lan', '.home', '.internal', '.intranet', '.localdomain', '.home.arpa']

/** A name or number that no public certificate is likely to cover, where a
 *  ZenNotes server answers plain http. */
function isHomeHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  return (
    !host.includes('.') || // localhost, a machine's own name, an IPv6 address
    /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
    HOME_SUFFIXES.some((suffix) => host.endsWith(suffix))
  )
}

/** The scheme meant by an address typed without one. A port of its own (7878)
 *  is the server itself, which speaks plain http. */
function schemeFor(address: string): 'http' | 'https' {
  const port = /^[^/?#]*:(\d+)(?:[/?#]|$)/.exec(address)?.[1]
  if (port) return Number(port) === 443 ? 'https' : 'http'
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
 *  `localhost:7878` is http, `notes.example.com` is https, and a scheme that
 *  was typed is kept. */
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
  url.protocol = 'https:'
  return normalizeServerAddress(url.href)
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
