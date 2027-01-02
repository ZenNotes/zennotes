import { describe, expect, it } from 'vitest'
import {
  gatewayPageMessage,
  gatewayRedirectMessage,
  gatewayRefusedMessage,
  isHtmlContentType,
  mayFollowWithHeaders
} from './remote-gateway'

describe('where a request with extra headers may be redirected', () => {
  it('stays on the server it was saved for, or moves up to https there', () => {
    const from = 'http://notes.example.com/api/vault'
    expect(mayFollowWithHeaders(from, 'http://notes.example.com/other')).toBe(true)
    expect(mayFollowWithHeaders(from, 'https://notes.example.com/api/vault')).toBe(true)
  })

  it('does not change port on the way up to https', () => {
    expect(mayFollowWithHeaders('http://nas.test/', 'https://nas.test:5001/')).toBe(false)
    expect(mayFollowWithHeaders('http://nas.test:5000/', 'https://nas.test/')).toBe(false)
    expect(mayFollowWithHeaders('http://nas.test:80/', 'https://nas.test:443/')).toBe(true)
  })

  it('never goes to another host or port, or down to http', () => {
    const from = 'https://notes.example.com/api/vault'
    for (const to of [
      'https://team.cloudflareaccess.com/login',
      'https://example.com/api/vault',
      'https://notes.example.com.evil.test/api/vault',
      'https://notes.example.com:8443/api/vault',
      'http://notes.example.com/api/vault',
      'not a url'
    ]) {
      expect(mayFollowWithHeaders(from, to), to).toBe(false)
    }
  })
})

describe('gateway messages', () => {
  it('tells a page from data', () => {
    expect(isHtmlContentType('text/html; charset=utf-8')).toBe(true)
    expect(isHtmlContentType('application/json')).toBe(false)
    expect(isHtmlContentType('text/plain')).toBe(false)
    expect(isHtmlContentType(null)).toBe(false)
  })

  it('names the server and points at the extra headers', () => {
    for (const message of [
      gatewayRefusedMessage('https://n.test'),
      gatewayPageMessage('https://n.test'),
      gatewayRedirectMessage('https://n.test', { redirected: true, url: 'https://login.test/x' })!
    ]) {
      expect(message).toContain('https://n.test')
      expect(message).toMatch(/headers (for|to) this remote/)
    }
  })
})
